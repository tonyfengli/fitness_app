/**
 * Where GymMaster report rows come from across the Nov 2026 account move (used by
 * fetchGymMasterReport, the one entry point). Every row is in the new account's format
 * (see gymmaster-standard.ts). By date:
 *   - through Oct 31: the archive of the old account, converted once
 *   - November: the archive too for members, bookings, payments, new members and
 *     cancellations (archived 2026-12-03 once the month was finalized; checked row for row
 *     against the live account over nine date ranges). The other reports answer for the whole
 *     range asked, so a range cut at Dec 1 reads differently: they stay live for November.
 *   - November on: the new account as well
 *   - December: the old account, from the archive since Jan 1, 2027, when
 *     GYMMASTER_OLD_ACCOUNT_CLOSED was set on Vercel (live where it isn't set). What it
 *     charged then is December revenue.
 *   - January 2027 on: the new account only, passed through, plus the money the old account
 *     still moved (a refund of a December charge, dated Jan 1), from the archive
 * New-account rows are kept to Anaheim (company 5). Old-account rows read live (December)
 * are converted on the way in. Live reads are remembered for a minute and archive reads for
 * ten, so the views of one page load share them. Every row carries `_account`; rows with a
 * "Membership Start Date" also carry `_memberSince` (see getOldAccountStarts).
 */

import { and, eq, gte, lte, ne } from "@acme/db";
import { db } from "@acme/db/client";
import { GymMasterArchivePull, GymMasterArchiveRow, GymMasterMemberMatch } from "@acme/db/schema";

import { standardizeNewRow, standardizeOldRow } from "./gymmaster-standard";
import type { GymMasterRow } from "./gymmaster-report";

const BEFORE_MOVE = "2026-10-31"; // the last day only the old account counted
/** Reports whose November is read from the archive (see the note above) */
const NOVEMBER_ARCHIVED = new Set([1, 9, 103, 116, 327]);
/** The old account is read from the archive through this day, and live from the day after */
const archiveThrough = (reportId: number) => (NOVEMBER_ARCHIVED.has(reportId) ? "2026-11-30" : BEFORE_MOVE);
const oldLiveFrom = (reportId: number) => (NOVEMBER_ARCHIVED.has(reportId) ? "2026-12-01" : "2026-11-01");
/** The months both accounts are read: from the move until the old account is deleted (by Jan 1, 2027) */
export const SWITCH_WINDOW = { start: "2026-11-01", end: "2026-12-31" };
/** From here the old account counts only for money it still moved, like a refund */
const AFTER_SWITCH = "2027-01-01";
const NEW_ACCOUNT_OPENED = "2026-10-01"; // Anaheim's first records in the new account
/** Set GYMMASTER_OLD_ACCOUNT_CLOSED=true once the old account is closed and November and December are archived */
const OLD_ACCOUNT_CLOSED = process.env.GYMMASTER_OLD_ACCOUNT_CLOSED === "true";

const HISTORY_START = "2025-01-01"; // the archive's whole-history pulls; ranges are read from monthly pulls
export const ANAHEIM = "5";

/** Reports whose rows are dated, so a range is a filter on the archive */
const DATED: Record<number, true> = { 9: true, 103: true, 130: true, 311: true, 327: true };
/** One row per member, as of the range: keep the most recent row for each member */
const PER_MEMBER: Record<number, true> = { 1: true, 13: true, 104: true };
const ARCHIVED = new Set([1, 9, 13, 103, 104, 116, 130, 311, 314, 327]);

export type Account = "old" | "new";
const CACHE_MS = 10 * 60 * 1000;

const maxDate = (a: string, b: string) => (a > b ? a : b);

/**
 * Remember a read for a while, and share one that is still on its way, so views loading
 * together make the call once. A failed read is forgotten at once.
 */
const remembered = new Map<string, { at: number; value: Promise<unknown> }>();
export function remember<T>(key: string, ms: number, read: () => Promise<T>): Promise<T> {
  const hit = remembered.get(key);
  if (hit && Date.now() - hit.at < ms) return hit.value as Promise<T>;
  const value = read();
  remembered.set(key, { at: Date.now(), value });
  value.catch(() => remembered.get(key)?.value === value && remembered.delete(key));
  if (remembered.size > 500) for (const [k, v] of remembered) if (Date.now() - v.at > 10 * 60 * 1000) remembered.delete(k);
  return value;
}
const LIVE_MS = 60 * 1000;
const minDate = (a: string, b: string) => (a < b ? a : b);
/** A cell as text (report cells are strings, numbers or null) */
const cell = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v) : "");

// ---------------------------------------------------------------------------
// Old account

/** A report straight from the old account, in the old account's format (archiving only) */
export function fetchOldAccountReport(reportId: number, startDate: string, endDate: string): Promise<GymMasterRow[]> {
  return remember(`old|${reportId}|${startDate}|${endDate}`, LIVE_MS, () => fetchOldAccountReportNow(reportId, startDate, endDate));
}

async function fetchOldAccountReportNow(reportId: number, startDate: string, endDate: string): Promise<GymMasterRow[]> {
  const baseUrl = process.env.GYMMASTER_BASE_URL;
  const apiKey = process.env.GYMMASTER_REPORT_API_KEY;
  if (!baseUrl || !apiKey) throw new Error("Missing GymMaster configuration");

  const response = await fetch(`${baseUrl}/api/v2/report/standard_report`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json", "X-GM-API-KEY": apiKey },
    body: JSON.stringify({ report_id: reportId, start_date: startDate, end_date: endDate }),
  });
  if (!response.ok) throw new Error(`GymMaster API error: ${response.status}`);
  const data = (await response.json()) as { result?: GymMasterRow[] };
  return data.result ?? [];
}

/** Old-account rows read live (December, and November for some reports), brought to the standard on the way in */
async function readOldAccountLive(reportId: number, startDate: string, endDate: string): Promise<GymMasterRow[]> {
  const [rows, matches] = await Promise.all([fetchOldAccountReport(reportId, startDate, endDate), getMatches()]);
  // The member's plan this month, for the payment rows (how Open Gym is told from Classes)
  const plans = new Map<string, string>();
  if (reportId === 103) {
    for (const m of await fetchOldAccountReport(1, startDate, endDate)) {
      if (m["Member ID"] != null && typeof m["Membership Type Name"] === "string") plans.set(cell(m["Member ID"]), m["Membership Type Name"]);
    }
  }
  return rows.map((r) => standardizeOldRow(reportId, r, { newIdFor: (id) => matches.oldToNew.get(id), planFor: (id) => plans.get(id) }));
}

/** Old-account rows for a range, from the archive's monthly pulls (already converted) */
async function readArchive(reportId: number, startDate: string, endDate: string): Promise<GymMasterRow[]> {
  if (!ARCHIVED.has(reportId)) return readOldAccountLive(reportId, startDate, endDate);
  // The archive does not change between passes; each caller gets its own copy of the rows
  const rows = await remember(`archive|${reportId}|${startDate}|${endDate}`, CACHE_MS, () => readArchiveNow(reportId, startDate, endDate));
  return rows.map((r) => ({ ...r }));
}

async function readArchiveNow(reportId: number, startDate: string, endDate: string): Promise<GymMasterRow[]> {
  const pulls = await db
    .select()
    .from(GymMasterArchivePull)
    .where(
      and(
        eq(GymMasterArchivePull.account, "old"),
        eq(GymMasterArchivePull.reportId, reportId),
        ne(GymMasterArchivePull.startDate, HISTORY_START),
        lte(GymMasterArchivePull.startDate, endDate),
        gte(GymMasterArchivePull.endDate, startDate),
      ),
    );
  // A pull for exactly this range is GymMaster's own answer; use it when there is one
  const exact = pulls.filter((p) => p.startDate === startDate && p.endDate === endDate);
  const use = exact.length ? exact : pulls;
  if (!use.length) return [];

  const rows = await db
    .select({ pullStart: GymMasterArchivePull.startDate, rowDate: GymMasterArchiveRow.rowDate, data: GymMasterArchiveRow.data })
    .from(GymMasterArchiveRow)
    .innerJoin(GymMasterArchivePull, eq(GymMasterArchiveRow.pullId, GymMasterArchivePull.id))
    .where(
      and(
        eq(GymMasterArchiveRow.reportId, reportId),
        eq(GymMasterArchivePull.account, "old"),
        ne(GymMasterArchivePull.startDate, HISTORY_START),
        lte(GymMasterArchivePull.startDate, endDate),
        gte(GymMasterArchivePull.endDate, startDate),
      ),
    );
  const ids = new Set(use.map((p) => p.startDate));
  const inPulls = rows.filter((r) => ids.has(r.pullStart));

  if (DATED[reportId]) {
    return inPulls.filter((r) => !r.rowDate || (r.rowDate >= startDate && r.rowDate <= endDate)).map((r) => r.data);
  }
  if (PER_MEMBER[reportId]) {
    const latest = new Map<string, { start: string; data: GymMasterRow }>();
    for (const r of inPulls) {
      const key = cell(r.data["Member ID"]) || JSON.stringify(r.data);
      const seen = latest.get(key);
      if (!seen || r.pullStart > seen.start) latest.set(key, { start: r.pullStart, data: r.data });
    }
    return [...latest.values()].map((v) => v.data);
  }
  // Other range reports (new members, holds): the same row from two months counts once
  const unique = new Map<string, GymMasterRow>();
  for (const r of inPulls) unique.set(JSON.stringify(r.data), r.data);
  return [...unique.values()];
}

// ---------------------------------------------------------------------------
// New account (Anaheim)

let matchCache: { at: number; oldToNew: Map<string, string>; newToOld: Map<string, string> } | null = null;

export function newAccountConfig() {
  const baseUrl = process.env.GYMMASTER_NEW_BASE_URL?.replace(/\/+$/, "");
  const apiKey = process.env.GYMMASTER_NEW_STAFF_API_KEY;
  return baseUrl && apiKey ? { baseUrl, apiKey } : null;
}

/** A call to the new account's API (staff API v3 and reports), with retries on rate limits */
export async function newAccountApi<T>(path: string, init?: RequestInit): Promise<T> {
  const config = newAccountConfig();
  if (!config) throw new Error("Missing new GymMaster configuration");
  for (let attempt = 0; attempt < 4; attempt++) {
    const response = await fetch(`${config.baseUrl}${path}`, {
      ...init,
      headers: { Accept: "application/json", "Content-Type": "application/json", "X-GM-API-KEY": config.apiKey },
    });
    if (response.status === 429) {
      await new Promise((r) => setTimeout(r, 1000 * 2 ** attempt));
      continue;
    }
    if (!response.ok) throw new Error(`New GymMaster API error: ${response.status}`);
    return (await response.json()) as T;
  }
  throw new Error("New GymMaster API: rate limited");
}

export interface AnaheimPerson {
  id: string; // GymMaster member number
  name: string; // "First Last"
  phone: string | null;
  email: string | null;
}

/** Anaheim's records in the new account (it is shared with Costa Mesa): member numbers, the cell phone on each record, and who each one is */
function getAnaheimMembers(): Promise<{ ids: Set<string>; cells: Map<string, string>; people: AnaheimPerson[] }> {
  return remember("anaheim-members", CACHE_MS, async () => {
    const ids = new Set<string>();
    const cells = new Map<string, string>();
    const people: AnaheimPerson[] = [];
    for (let page = 1; page < 50; page++) {
      const raw = await newAccountApi<unknown>(`/api/v3/member?companyid=${ANAHEIM}&page=${page}`);
      const list = (Array.isArray(raw) ? raw : ((raw as { result?: unknown[] }).result ?? [])) as Record<string, unknown>[];
      const before = ids.size;
      for (const m of list) {
        if (String(m.companyid) !== ANAHEIM) continue;
        if (!ids.has(String(m.id))) people.push({ id: String(m.id), name: cell(m.fullname).trim(), phone: cell(m.phonecell).trim() || null, email: cell(m.email).trim() || null });
        ids.add(String(m.id));
        if (typeof m.phonecell === "string" && m.phonecell.trim()) cells.set(String(m.id), m.phonecell);
      }
      if (ids.size === before) break;
    }
    return { ids, cells, people };
  });
}

/** Member numbers of Anaheim's records in the new account */
export async function getAnaheimMemberIds(): Promise<Set<string>> {
  return (await getAnaheimMembers()).ids;
}

/** Cell phone by member number, for the new-account records that have one (from the member list, one call) */
export async function getAnaheimCells(): Promise<Map<string, string>> {
  return (await getAnaheimMembers()).cells;
}

/** Everyone with a record in the new account, members or not, for matching a lead to one */
export async function getAnaheimPeople(): Promise<AnaheimPerson[]> {
  return (await getAnaheimMembers()).people;
}

/** Old <-> new member numbers (gymmaster_member_match) */
export async function getMatches() {
  if (matchCache && Date.now() - matchCache.at < CACHE_MS) return matchCache;
  const matches = await db.select().from(GymMasterMemberMatch);
  matchCache = {
    at: Date.now(),
    oldToNew: new Map(matches.map((m) => [m.oldMemberId, m.newMemberId])),
    newToOld: new Map(matches.map((m) => [m.newMemberId, m.oldMemberId])),
  };
  return matchCache;
}

async function readNewAccount(reportId: number, startDate: string, endDate: string): Promise<GymMasterRow[]> {
  if (!newAccountConfig()) {
    console.warn("New GymMaster account not configured: November and later rows are old-account only");
    return [];
  }
  const [anaheim, data] = await Promise.all([
    getAnaheimMemberIds(),
    remember(`new|${reportId}|${startDate}|${endDate}`, LIVE_MS, () =>
      newAccountApi<{ result?: GymMasterRow[] }>("/api/v2/report/standard_report", {
        method: "POST",
        body: JSON.stringify({ report_id: reportId, start_date: startDate, end_date: endDate, company_id: Number(ANAHEIM) }),
      }),
    ),
  ]);
  return (data.result ?? []).filter((r) => anaheim.has(cell(r["Member ID"]))).map((r) => standardizeNewRow(reportId, r));
}

// ---------------------------------------------------------------------------
// The rule

export async function readGymMasterRows(reportId: number, startDate: string, endDate: string): Promise<GymMasterRow[]> {
  const parts: Promise<GymMasterRow[]>[] = [];

  if (startDate <= archiveThrough(reportId)) {
    parts.push(readArchive(reportId, startDate, minDate(endDate, archiveThrough(reportId))));
  }
  if (endDate >= oldLiveFrom(reportId) && startDate <= SWITCH_WINDOW.end) {
    const s = maxDate(startDate, oldLiveFrom(reportId));
    const e = minDate(endDate, SWITCH_WINDOW.end);
    parts.push(OLD_ACCOUNT_CLOSED ? readArchive(reportId, s, e) : readOldAccountLive(reportId, s, e));
  }
  // Payments only: the old account's members, visits and bills end with December
  if (reportId === 103 && endDate >= AFTER_SWITCH) {
    parts.push(readArchive(reportId, maxDate(startDate, AFTER_SWITCH), endDate));
  }
  if (endDate >= SWITCH_WINDOW.start) {
    parts.push(readNewAccount(reportId, maxDate(startDate, SWITCH_WINDOW.start), endDate));
  }
  // New-account membership payments before Nov 1 (the first charges; October is finalized
  // from the old account) count on Nov 1, decided with Tony 2026-11-05. Product sales
  // before then were staff testing the new account and are left out.
  if (reportId === 103 && startDate <= SWITCH_WINDOW.start && endDate >= SWITCH_WINDOW.start) {
    parts.push(
      readNewAccount(reportId, NEW_ACCOUNT_OPENED, BEFORE_MOVE).then((rows) =>
        rows
          .filter((r) => cell(r["Payment Details"]).startsWith("Membership Category:"))
          .map((r) => ({ ...r, "Payment Date": "Nov 1 2026", _paidOn: r["Payment Date"] })),
      ),
    );
  }

  const linked = await withLateLinks((await Promise.all(parts)).flat());
  const rows = await withMemberSince(reportId === 9 ? onePerClass(linked) : linked);
  if (!PER_MEMBER[reportId]) return rows;

  // One row per member: the new account's row wins over the old account's
  const byMember = new Map<string, GymMasterRow>();
  for (const r of rows) {
    const key = cell(r["Member ID"]) || JSON.stringify(r);
    const seen = byMember.get(key);
    if (!seen || seen._account === "old") byMember.set(key, r);
  }
  return [...byMember.values()];
}

/**
 * Archived rows were given their new member number once, when they were converted. A link
 * made after that (gymmaster_member_match) is applied here, on the way out, so the member's
 * whole history joins under the new number without converting the archive again.
 */
async function withLateLinks(rows: GymMasterRow[]): Promise<GymMasterRow[]> {
  const { oldToNew } = await getMatches();
  return rows.map((r) => {
    const oldId = cell(r._oldMemberId);
    const newId = r._account === "old" && oldId && cell(r["Member ID"]) === oldId ? oldToNew.get(oldId) : undefined;
    return newId ? { ...r, "Member ID": Number(newId) } : r;
  });
}

/**
 * During the move some members are booked into the same class in both accounts. When the
 * new account says they attended, the old account's booking for that member, day and time
 * is dropped, so the class counts once.
 */
const ATTENDED = ["Booking", "Showed", "Showed late"];
function onePerClass(rows: GymMasterRow[]): GymMasterRow[] {
  const key = (r: GymMasterRow) => `${cell(r["Member ID"])}|${cell(r["Booking Date"])}|${cell(r["Booking Start Time"])}`;
  const inNew = new Set(rows.filter((r) => r._account === "new" && ATTENDED.includes(cell(r["Booking Result"]))).map(key));
  return inNew.size ? rows.filter((r) => r._account !== "old" || !inNew.has(key(r))) : rows;
}

// ---------------------------------------------------------------------------
// Member since

let startsCache: { at: number; byMember: Map<string, string> } | null = null;

/**
 * Each member's first start date in the old account: the earliest "Membership Start Date"
 * in the archive, by member number (converted, so moved members are under their new
 * number). The new account has no join date: its start dates are when members were
 * re-entered (late Oct 2026). For anyone who was in the old account, the old account's
 * date wins (decided with Tony 2026-11-06).
 */
async function getOldAccountStarts(): Promise<Map<string, string>> {
  if (startsCache && Date.now() - startsCache.at < CACHE_MS) return startsCache.byMember;
  const rows = await db
    .select({ data: GymMasterArchiveRow.data })
    .from(GymMasterArchiveRow)
    .innerJoin(GymMasterArchivePull, eq(GymMasterArchiveRow.pullId, GymMasterArchivePull.id))
    .where(and(eq(GymMasterArchiveRow.reportId, 1), eq(GymMasterArchivePull.account, "old")));
  const byMember = new Map<string, string>();
  for (const { data } of rows) {
    const id = cell(data["Member ID"]);
    const start = cell(data["Membership Start Date"]);
    if (!id || isNaN(Date.parse(start))) continue;
    const seen = byMember.get(id);
    if (!seen || Date.parse(start) < Date.parse(seen)) byMember.set(id, start);
  }
  startsCache = { at: Date.now(), byMember };
  return byMember;
}

/**
 * `_memberSince`: the day the member first joined. "Membership Start Date" stays the start
 * of the plan on that row (billing and lost-member context need it).
 */
async function withMemberSince(rows: GymMasterRow[]): Promise<GymMasterRow[]> {
  if (!rows.some((r) => "Membership Start Date" in r)) return rows;
  const starts = await getOldAccountStarts();
  return rows.map((r) =>
    "Membership Start Date" in r
      ? { ...r, _memberSince: starts.get(cell(r["Member ID"])) ?? (cell(r["Membership Start Date"]) || null) }
      : r,
  );
}
