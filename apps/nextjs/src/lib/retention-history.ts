/**
 * Retention history, worked out from records that are already kept: GymMaster bookings (the
 * archive plus the live account, reliable from Aug 1, 2026), the finalized KPI months (who was
 * a member, who was lost) and retention_event (flags, outreach, returns). Nothing new is
 * stored, so a change to a rule re-applies to the whole history. Read-only.
 * Used by /api/agent/retention-history (the Chief's gym__retention_history tool).
 *
 *   atRiskHistory()     the at-risk list as it stood each week: size, tiers, revenue, who came on and off
 *   memberLifecycle(id) one member week by week: visits, usual classes, when the habit broke, flags, outreach
 *   lostLifecycles()    every lost member's last months side by side, and what they have in common
 *   classHistory()      each class slot month by month, and the gym's weekly totals
 *   trialHistory()      trial visits by people who were not members yet, by class slot, and who then joined
 *
 * Attendance follows the Retention rule everywhere: Booking, Showed and Showed late count.
 * No coach is recorded in bookings: a class slot (class, weekday, time) is as close as the data gets.
 */

import { desc, inArray } from "@acme/db";
import { db } from "@acme/db/client";
import { KpiMemberOverride, KpiMonthlySnapshot, RetentionEvent } from "@acme/db/schema";

import { paymentKind } from "~/app/kpi/lib/plan-categories";
import { AT_RISK_DAYS, getStatusTier, LOOKBACK_DAYS, ptMembersFromPayments, VALID_ATTENDANCE } from "./at-risk";
import { addDays, DATA_START } from "./class-attendance";
import { fetchGymMasterReport, GYMMASTER_REPORTS, gymMasterAmount } from "./gymmaster-report";
import { getKpiRoster, type KpiRosterMember } from "./kpi-roster";

const DAY = 864e5;
const CACHE_MS = 10 * 60 * 1000;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const HEALTHY_PER_WEEK = 1.5; // the Low frequency rule's line
const round1 = (n: number) => Math.round(n * 10) / 10;
const todayPacific = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles" }).format(new Date());
const monthKey = (y: number, m: number) => `${y}-${String(m).padStart(2, "0")}`;
const endOfMonth = (key: string) => new Date(Date.UTC(Number(key.slice(0, 4)), Number(key.slice(5)), 0)).toISOString().slice(0, 10);
const dayDiff = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / DAY);
/** Monday of the week a day falls in */
const weekOf = (date: string) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));

export interface Visit {
  memberId: string;
  name: string;
  date: string; // YYYY-MM-DD
  time: string; // "5 pm"
  timeSort: number;
  weekday: number;
  /** "Strength Training", "METCON", or "Open Gym" */
  classType: string;
  isClass: boolean;
  result: string;
  attended: boolean;
  /** Booked while not yet a member (GymMaster's "Prospect Booking") */
  trial: boolean;
}

function isoDate(raw: unknown): string {
  const d = new Date(String(raw ?? ""));
  return isNaN(d.getTime()) ? "" : new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate())).toISOString().slice(0, 10);
}
function timeLabel(raw: string): string {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*(am|pm)$/i.exec(raw);
  return m ? `${Number(m[1])}${m[2] === "00" ? "" : `:${m[2]}`} ${m[3]!.toLowerCase()}` : raw;
}

interface Base {
  today: string;
  visits: Visit[];
  byMember: Map<string, Visit[]>; // oldest first
  /** Who was on the KPI member list at the end of each finalized month */
  rosters: { key: string; members: Map<string, KpiRosterMember> }[];
  /** First finalized month each member was on the list */
  firstMonth: Map<string, string>;
  /** The day each member first joined (GymMaster's members report, the old account's date when they were there) */
  joined: Map<string, string>;
  lost: { memberId: string; name: string; month: string; type: "loss" | "hold"; revenue: number }[];
  payments: Record<string, unknown>[];
  excludedFromAtRisk: Set<string>;
}

/** The day each member first joined, from the rows of GymMaster's members report */
export function joinedDays(rows: Record<string, unknown>[]): Map<string, string> {
  const joined = new Map<string, string>();
  for (const m of rows) {
    const id = String(m["Member ID"] ?? "");
    const since = isoDate(m._memberSince || m["Membership Start Date"]);
    if (id && since && (!joined.has(id) || since < joined.get(id)!)) joined.set(id, since);
  }
  return joined;
}

let cache: { at: number; value: Promise<Base> } | null = null;

async function load(): Promise<Base> {
  const today = todayPacific();
  const [bookings, memberRows, payments, overrides, snapshots] = await Promise.all([
    fetchGymMasterReport(9, DATA_START, today),
    fetchGymMasterReport(1, DATA_START, today),
    fetchGymMasterReport(103, addDays(DATA_START, -181), today),
    db.select().from(KpiMemberOverride),
    db.select().from(KpiMonthlySnapshot),
  ]);
  const rosters: Base["rosters"] = [];
  const firstMonth = new Map<string, string>();
  await getKpiRoster((month, year, members) => {
    const key = monthKey(year, month);
    rosters.push({ key, members: new Map(members.map((m) => [m.memberId, m])) });
    for (const m of members) if (!firstMonth.has(m.memberId)) firstMonth.set(m.memberId, key);
  });

  const joined = joinedDays(memberRows);

  // The new account's bookings name no class, only "Group Classes". The class is taken from the
  // old account's booking at the same day and time, else the latest earlier one at that weekday and time.
  const named = bookings.filter((b) => b["Class Name"] != null && String(b["Class Name"]).trim() && !String(b["Class Name"]).includes("(Historic)"));
  const classAt = new Map<string, string>();
  const classOnSlot = new Map<string, { date: string; name: string }[]>();
  for (const b of named) {
    const date = isoDate(b["Booking Date"]);
    const time = String(b["Booking Start Time"] ?? "");
    const name = String(b["Class Name"]).trim();
    classAt.set(`${date}|${time}`, name);
    const key = `${new Date(`${date}T12:00:00Z`).getUTCDay()}|${time}`;
    (classOnSlot.get(key) ?? classOnSlot.set(key, []).get(key)!).push({ date, name });
  }
  for (const list of classOnSlot.values()) list.sort((x, y) => x.date.localeCompare(y.date));
  const inferClass = (date: string, time: string): string | null => {
    const same = classAt.get(`${date}|${time}`);
    if (same) return same;
    const list = classOnSlot.get(`${new Date(`${date}T12:00:00Z`).getUTCDay()}|${time}`) ?? [];
    return [...list].reverse().find((x) => x.date <= date)?.name ?? list[0]?.name ?? null;
  };

  const visits: Visit[] = [];
  for (const b of bookings) {
    const date = isoDate(b["Booking Date"]);
    const memberId = b["Member ID"] == null ? "" : String(b["Member ID"]);
    if (!date || !memberId || date > today) continue;
    let className = String(b["Class Name"] ?? "").trim();
    if (className.includes("(Historic)")) continue;
    if (!className && b["Service"] === "Class Attendant") className = inferClass(date, String(b["Booking Start Time"] ?? "")) ?? String(b["Resource Name"] ?? "Class").trim();
    const result = String(b["Booking Result"] ?? "");
    visits.push({
      memberId,
      name: String(b["Name"] ?? "").trim(),
      date,
      time: timeLabel(String(b["Booking Start Time"] ?? "")),
      timeSort: Number(b["sorted_Booking Start Time"] ?? 0),
      weekday: new Date(`${date}T12:00:00Z`).getUTCDay(),
      classType: className || String(b["Service"] ?? "Other").trim() || "Other",
      isClass: !!className,
      result,
      attended: VALID_ATTENDANCE.includes(result),
      trial: b["Prospect Booking"] === true || String(b["Prospect Booking"]) === "true",
    });
  }
  visits.sort((a, b) => a.date.localeCompare(b.date) || a.timeSort - b.timeSort);
  const byMember = new Map<string, Visit[]>();
  for (const v of visits) (byMember.get(v.memberId) ?? byMember.set(v.memberId, []).get(v.memberId)!).push(v);

  // Lost as the Overview counts it: each finalized month's lost list minus "exclude from lost", plus marked lost by hand
  const lost: Base["lost"] = [];
  const has = (type: string, month: number, year: number, memberId: string) => overrides.some((o) => o.overrideType === type && o.month === month && o.year === year && o.memberId === memberId);
  const finalized = snapshots.filter((s) => s.status === "finalized").sort((a, b) => a.year - b.year || a.month - b.month);
  finalized.forEach((s, i) => {
    if (i === 0) return; // the first month is the starting list
    for (const m of s.data.lostMembers ?? []) if (!has("exclude_from_lost", s.month, s.year, m.memberId)) lost.push({ memberId: m.memberId, name: m.name, month: monthKey(s.year, s.month), type: m.type, revenue: m.revenue });
  });
  for (const o of overrides) {
    if ((o.overrideType as string) !== "mark_lost" || lost.some((l) => l.memberId === o.memberId && l.month === monthKey(o.year, o.month))) continue;
    const before = [...rosters].reverse().find((r) => r.key < monthKey(o.year, o.month))?.members.get(o.memberId);
    lost.push({ memberId: o.memberId, name: before?.name ?? byMember.get(o.memberId)?.[0]?.name ?? `#${o.memberId}`, month: monthKey(o.year, o.month), type: "loss", revenue: before?.revenue ?? 0 });
  }
  lost.sort((a, b) => a.month.localeCompare(b.month) || a.name.localeCompare(b.name));

  return { today, visits, byMember, rosters, firstMonth, joined, lost, payments, excludedFromAtRisk: new Set(overrides.filter((o) => o.overrideType === "exclude_from_at_risk").map((o) => o.memberId)) };
}

function base(): Promise<Base> {
  if (!cache || Date.now() - cache.at > CACHE_MS) {
    cache = { at: Date.now(), value: load() };
    cache.value.catch(() => (cache = null));
  }
  return cache.value;
}

/** Everyone the Overview counted lost (finalized months, after the founders' exclusions), oldest first */
export async function lostMembers() {
  return (await base()).lost;
}

// ---------------------------------------------------------------------------
// The at-risk list as it stood on past days

interface Standing {
  memberId: string;
  name: string;
  daysGone: number;
  tier: string;
  revenue: number;
}

/** The at-risk list as of a day, by the same rule as lib/at-risk.ts (roster = the months finalized before that day's month) */
function atRiskAsOf(b: Base, day: string): { roster: number; list: Standing[] } | null {
  const month = day.slice(0, 7);
  const roster = [...b.rosters].reverse().find((r) => r.key < month) ?? (day >= b.today ? b.rosters[b.rosters.length - 1] : null);
  if (!roster) return null;
  const live = day >= b.today ? b.rosters[b.rosters.length - 1]! : roster; // today matches the live list: the latest finalized month
  const pt = ptMembersFromPayments(b.payments, day);
  const list: Standing[] = [];
  for (const m of live.members.values()) {
    if (b.excludedFromAtRisk.has(m.memberId) || pt.has(m.memberId)) continue;
    const from = addDays(day, -LOOKBACK_DAYS);
    const last = (b.byMember.get(m.memberId) ?? []).filter((v) => v.attended && v.date <= day && v.date >= from).pop();
    // Counted as the live list counts: the day itself is day 1
    // No class in 60 days: gone since they joined, if that is sooner (the live rule)
    const joined = b.joined.get(m.memberId);
    const daysGone = last ? dayDiff(last.date, day) + 1 : joined ? Math.max(0, Math.min(LOOKBACK_DAYS, dayDiff(joined, day) + 1)) : LOOKBACK_DAYS;
    if (daysGone >= AT_RISK_DAYS) list.push({ memberId: m.memberId, name: m.name, daysGone, tier: getStatusTier(daysGone).label, revenue: m.revenue });
  }
  list.sort((x, y) => y.daysGone - x.daysGone);
  return { roster: live.members.size, list };
}

/** Why someone left the at-risk list between two days */
function whyOff(b: Base, memberId: string, after: string, day: string): string {
  const back = (b.byMember.get(memberId) ?? []).find((v) => v.attended && v.date > after && v.date <= day);
  if (back) return `came back ${back.date}`;
  const lostIn = b.lost.find((l) => l.memberId === memberId && l.month >= addDays(after, -38).slice(0, 7) && l.month <= day.slice(0, 7));
  return lostIn ? `left the member list (${lostIn.type === "hold" ? "hold" : "lost"} in ${lostIn.month})` : "no longer on the list (member list, PT or exclusion changed)";
}

/** The first day the at-risk list can be worked out for: bookings before DATA_START are unreliable, so sooner than this everyone would read as gone */
export const AT_RISK_FROM = addDays(DATA_START, 30);

export async function atRiskHistory(weeks = 16) {
  const b = await base();
  const earliest = AT_RISK_FROM;
  const days: string[] = [];
  for (let d = b.today; d >= earliest && days.length < weeks; d = addDays(d, -7)) days.unshift(d);

  const points = [];
  let before: Map<string, Standing> | null = null;
  for (const day of days) {
    const at = atRiskAsOf(b, day);
    if (!at) continue;
    const now = new Map(at.list.map((s) => [s.memberId, s]));
    const tiers: Record<string, number> = { "Best odds": 0, Fading: 0, "Long shot": 0, Critical: 0 };
    for (const s of at.list) tiers[s.tier] = (tiers[s.tier] ?? 0) + 1;
    const cameOn = before ? at.list.filter((s) => !before!.has(s.memberId)) : [];
    const wentOff = before
      ? [...before.values()]
          .filter((s) => !now.has(s.memberId))
          .map((s) => ({ memberId: s.memberId, name: s.name, why: whyOff(b, s.memberId, addDays(day, -7), day) }))
      : [];
    points.push({
      day,
      members: at.roster,
      atRisk: at.list.length,
      share: at.roster ? round1((at.list.length / at.roster) * 100) : 0,
      tiers,
      revenueAtRisk: Math.round(at.list.reduce((s, m) => s + m.revenue, 0) * 100) / 100,
      cameOn: cameOn.map((s) => ({ memberId: s.memberId, name: s.name, daysGone: s.daysGone })),
      wentOff,
    });
    before = now;
  }
  const first = points[0];
  const last = points[points.length - 1];
  return {
    view: "at-risk" as const,
    rule: `On the list from ${AT_RISK_DAYS} days since the last class; PT clients and hand-excluded members left off. Each week uses the member list as it stood in the months finalized before that week, and today's exclusions.`,
    reliableFrom: earliest,
    points,
    change: first && last ? { from: first.day, to: last.day, atRisk: last.atRisk - first.atRisk, share: round1(last.share - first.share), revenueAtRisk: Math.round((last.revenueAtRisk - first.revenueAtRisk) * 100) / 100 } : null,
    now: last ? atRiskAsOf(b, last.day)!.list : [],
  };
}

/**
 * What changed after one day and up to another, from records that carry a date: first membership
 * payments, the at-risk list at both ends, and what each finalized month that ended in between says
 * without a day: who it counted lost, and who is new on it without ever having paid (another member
 * pays for them). For the time before the daily record began (lib/daily-record).
 */
export async function datedChanges(after: string, to: string) {
  const b = await base();
  const paid = new Map<string, { day: string; amount: number; name: string; plan: string }[]>();
  let count = 0;
  let total = 0;
  for (const p of b.payments) {
    const kind = paymentKind(p);
    const amount = gymMasterAmount(p["Payment Amount"]);
    if (kind.kind !== "membership" || !kind.member || amount <= 0) continue;
    const counted = isoDate(p["Payment Date"]);
    if (counted > after && counted <= to) [count, total] = [count + 1, total + amount];
    const id = String(p["Member ID"] ?? "");
    const day = isoDate(p._paidOn) || counted; // the day it was made, for the ones the KPIs count on Nov 1
    if (id && day) (paid.get(id) ?? paid.set(id, []).get(id)!).push({ day, amount, name: String(p.Name ?? p["Member Name"] ?? "").trim(), plan: String(p["Membership-Type Name"] ?? "").trim() });
  }
  const joined = [...paid].flatMap(([memberId, list]) => {
    const first = list.sort((x, y) => x.day.localeCompare(y.day))[0]!;
    const alreadyListed = (b.firstMonth.get(memberId) ?? first.day) < first.day.slice(0, 7); // on a finalized list before they paid here
    return first.day > after && first.day <= to && !alreadyListed ? [{ memberId, name: first.name || `#${memberId}`, day: first.day, plan: first.plan || null }] : [];
  });
  const monthsClosed = b.rosters.filter(({ key }) => endOfMonth(key) > after && endOfMonth(key) <= to);
  const closed = new Set(monthsClosed.map((r) => r.key));
  const [before, now] = after >= AT_RISK_FROM ? [atRiskAsOf(b, after), atRiskAsOf(b, to)] : [null, null];
  const ids = (list: Standing[]) => new Set(list.map((s) => s.memberId));
  return {
    joined: joined.sort((x, y) => x.day.localeCompare(y.day) || x.name.localeCompare(y.name)),
    listed: monthsClosed.flatMap((r) => [...r.members.values()].filter((m) => b.firstMonth.get(m.memberId) === r.key && !paid.has(m.memberId)).map((m) => ({ memberId: m.memberId, name: m.name, month: r.key }))),
    lost: b.lost.filter((l) => closed.has(l.month)).map(({ memberId, name, month, type }) => ({ memberId, name, month, type })),
    /** The finalized months that ended in these days: only they say who was lost */
    monthsClosed: [...closed],
    atRisk:
      before && now
        ? {
            before: before.list.length,
            now: now.list.length,
            on: now.list.filter((s) => !ids(before.list).has(s.memberId)).map(({ memberId, name, daysGone }) => ({ memberId, name, daysGone })),
            off: before.list.filter((s) => !ids(now.list).has(s.memberId)).map(({ memberId, name }) => ({ memberId, name, why: whyOff(b, memberId, after, to) })),
          }
        : null,
    payments: { count, total: Math.round(total * 100) / 100 },
  };
}

/** The holds that began or ended after one day and up to another, by their own dates */
export async function holdsBetween(after: string, to: string) {
  // The report leaves a hold out on its very first day, so it is asked for one day more
  const rows = await fetchGymMasterReport(GYMMASTER_REPORTS.ON_HOLD, after, addDays(to, 1));
  const holds = rows.map((r) => ({
    memberId: String(r["Member ID"] ?? ""),
    name: String(r["Member Name"] ?? "").trim(),
    from: isoDate(r["Date Hold Starts"]),
    until: isoDate(r["Date Hold Ends"]) || null,
    inNew: r._account === "new",
  }));
  type Hold = (typeof holds)[number];
  const within = (day: string | null) => !!day && day > after && day <= to;
  // One that ran across a month comes in twice. One that ran across the move was entered in both accounts: the new one's dates count.
  const same = (a: Hold, b: Hold) => a.memberId === b.memberId && (a.inNew === b.inNew ? a.from === b.from && a.until === b.until : a.from <= (b.until ?? "9") && b.from <= (a.until ?? "9"));
  const once: Hold[] = [];
  for (const h of [...holds].sort((a, b) => Number(b.inNew) - Number(a.inNew))) if (!once.some((o) => same(o, h))) once.push(h);
  return once
    .filter((h) => within(h.from) || within(h.until))
    .map(({ inNew: _, ...hold }) => hold)
    .sort((a, b) => a.from.localeCompare(b.from) || a.name.localeCompare(b.name));
}

// ---------------------------------------------------------------------------
// One member, week by week

interface Week {
  week: string; // the Monday
  attended: number;
  noShow: number;
  cancelled: number;
}

interface Habit {
  weeks: Week[];
  firstVisit: string | null;
  lastVisit: string | null;
  totalVisits: number;
  /** Best four weeks in a row, visits per week */
  peakPerWeek: number;
  peakWeeks: string | null; // "2026-08-10 to 2026-09-06"
  /** The last four weeks of the span, visits per week */
  lastFourPerWeek: number;
  /** The first week from which the four-week pace never got back above half the peak */
  brokeWeek: string | null;
  /** Never reached the healthy line (1.5 a week) over any four weeks */
  neverBuilt: boolean;
  longestGapDays: number;
  gaps: { from: string; to: string; days: number }[]; // 14+ days between visits
  usual: { classes: { name: string; share: number }[]; weekdays: { name: string; share: number }[]; times: { name: string; share: number }[] };
  missedBookings: { noShow: number; cancelled: number; inLastEightWeeks: number };
}

function habit(visits: Visit[], spanEnd: string): Habit {
  const mine = visits.filter((v) => !v.trial || v.attended).filter((v) => v.date <= spanEnd);
  const attended = mine.filter((v) => v.attended);
  const firstVisit = attended[0]?.date ?? null;
  const lastVisit = attended[attended.length - 1]?.date ?? null;
  const weeks: Week[] = [];
  if (mine.length) {
    const byWeek = new Map<string, Week>();
    for (let w = weekOf(mine[0]!.date); w <= weekOf(spanEnd); w = addDays(w, 7)) byWeek.set(w, { week: w, attended: 0, noShow: 0, cancelled: 0 });
    for (const v of mine) {
      const w = byWeek.get(weekOf(v.date))!;
      if (v.attended) w.attended++;
      else if (/no show/i.test(v.result)) w.noShow++;
      else w.cancelled++;
    }
    weeks.push(...byWeek.values());
  }
  const pace = weeks.map((_, i) => (i >= 3 ? (weeks[i]!.attended + weeks[i - 1]!.attended + weeks[i - 2]!.attended + weeks[i - 3]!.attended) / 4 : null));
  let peak = 0;
  let peakAt = -1;
  pace.forEach((p, i) => {
    if (p !== null && p > peak) [peak, peakAt] = [p, i];
  });
  if (peakAt < 0 && weeks.length) peak = weeks.reduce((s, w) => s + w.attended, 0) / weeks.length; // under four weeks of history
  let brokeWeek: string | null = null;
  if (peakAt >= 0 && peak > 0) {
    let i = weeks.length - 1;
    while (i > peakAt && pace[i]! <= peak / 2) i--;
    // i is the last week still above half the peak; the break is the week after, if any week followed
    if (i < weeks.length - 1) brokeWeek = weeks[Math.max(i + 1 - 3, peakAt + 1)]?.week ?? null;
  }
  const gaps: Habit["gaps"] = [];
  for (let i = 1; i < attended.length; i++) {
    const days = dayDiff(attended[i - 1]!.date, attended[i]!.date);
    if (days >= AT_RISK_DAYS) gaps.push({ from: attended[i - 1]!.date, to: attended[i]!.date, days });
  }
  const top = (key: (v: Visit) => string) => {
    const counts = new Map<string, number>();
    for (const v of attended) counts.set(key(v), (counts.get(key(v)) ?? 0) + 1);
    return [...counts].sort((x, y) => y[1] - x[1]).slice(0, 3).map(([name, n]) => ({ name, share: Math.round((n / attended.length) * 100) }));
  };
  const missed = mine.filter((v) => !v.attended);
  const lastFour = weeks.slice(-4);
  return {
    weeks,
    firstVisit,
    lastVisit,
    totalVisits: attended.length,
    peakPerWeek: round1(peak),
    peakWeeks: peakAt >= 0 ? `${weeks[peakAt - 3]!.week} to ${addDays(weeks[peakAt]!.week, 6)}` : null,
    lastFourPerWeek: lastFour.length ? round1(lastFour.reduce((s, w) => s + w.attended, 0) / lastFour.length) : 0,
    brokeWeek,
    neverBuilt: peak < HEALTHY_PER_WEEK,
    longestGapDays: gaps.reduce((m, g) => Math.max(m, g.days), 0),
    gaps,
    usual: { classes: top((v) => v.classType), weekdays: top((v) => WEEKDAYS[v.weekday]!), times: top((v) => v.time) },
    missedBookings: { noShow: missed.filter((v) => /no show/i.test(v.result)).length, cancelled: missed.filter((v) => !/no show/i.test(v.result)).length, inLastEightWeeks: missed.filter((v) => v.date > addDays(spanEnd, -56)).length },
  };
}

const lastDayOfMonth = (key: string) => {
  const [y, m] = key.split("-").map(Number) as [number, number];
  return `${key}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

/** `isHere`: they still have a plan, so their classes count up to today, also when a month was closed without them (during a hold) */
export async function memberLifecycle(memberId: string, isHere = false) {
  const b = await base();
  const visits = b.byMember.get(memberId) ?? [];
  const onList = b.rosters.filter((r) => r.members.has(memberId)).map((r) => r.key);
  const losses = b.lost.filter((l) => l.memberId === memberId);
  const name = visits[0]?.name || losses[0]?.name || b.rosters.map((r) => r.members.get(memberId)?.name).find(Boolean) || null;
  if (!visits.length && !onList.length && !losses.length) return { view: "member" as const, status: "not_found" as const, message: `No bookings since ${DATA_START} and no place on the member list for #${memberId}.` };

  const lastLoss = losses[losses.length - 1];
  const stillOn = b.rosters[b.rosters.length - 1]?.members.has(memberId) ?? false;
  const spanEnd = lastLoss && !stillOn && !isHere ? lastDayOfMonth(lastLoss.month) : b.today;
  const h = habit(visits, spanEnd);
  const events = await db
    .select({ type: RetentionEvent.eventType, date: RetentionEvent.eventDate, tier: RetentionEvent.atRiskTier, daysGone: RetentionEvent.daysGone, method: RetentionEvent.outreachMethod, outcome: RetentionEvent.outcome, by: RetentionEvent.createdBy })
    .from(RetentionEvent)
    .where(inArray(RetentionEvent.memberId, [memberId]))
    .orderBy(desc(RetentionEvent.eventDate));
  const trial = visits.filter((v) => v.trial);
  return {
    view: "member" as const,
    status: "ok" as const,
    memberId,
    name,
    standing: stillOn ? "on the member list" : lastLoss ? `${lastLoss.type === "hold" ? "went on hold" : "lost"} in ${lastLoss.month}` : onList.length ? "off the member list" : "never on the member list (trial or not counted)",
    onMemberList: { first: onList[0] ?? null, last: onList[onList.length - 1] ?? null, months: onList.length },
    losses: losses.map((l) => ({ month: l.month, type: l.type, monthlyRevenue: l.revenue })),
    daysFromLastClassToLoss: lastLoss && h.lastVisit ? dayDiff(h.lastVisit, lastDayOfMonth(lastLoss.month)) : null,
    weeksFromBreakToLoss: lastLoss && h.brokeWeek ? Math.round(dayDiff(h.brokeWeek, lastDayOfMonth(lastLoss.month)) / 7) : null,
    trialVisits: trial.map((v) => ({ date: v.date, classType: v.classType, time: v.time, result: v.result })),
    ...h,
    events: events.reverse().map((e) => ({ ...e, type: e.type.replace(/_/g, " ") })),
    note: `Bookings are reliable from ${DATA_START}: anything earlier is not shown, so a long-time member's history starts there. Flags and outreach are recorded from Nov 6, 2026.`,
  };
}

// ---------------------------------------------------------------------------
// Everyone lost, side by side

export async function lostLifecycles() {
  const b = await base();
  const flagged = await db.select({ memberId: RetentionEvent.memberId, type: RetentionEvent.eventType }).from(RetentionEvent).where(inArray(RetentionEvent.eventType, ["flagged_at_risk", "outreach_sent"]));
  const rows = b.lost
    .filter((l) => lastDayOfMonth(l.month) >= addDays(DATA_START, 30))
    .map((l) => {
      const end = lastDayOfMonth(l.month);
      const h = habit(b.byMember.get(l.memberId) ?? [], end);
      const back = b.rosters.find((r) => r.key > l.month && r.members.has(l.memberId))?.key ?? null;
      return {
        memberId: l.memberId,
        name: l.name,
        month: l.month,
        type: l.type,
        monthlyRevenue: l.revenue,
        visits: h.totalVisits,
        peakPerWeek: h.peakPerWeek,
        lastFourPerWeek: h.lastFourPerWeek,
        neverBuilt: h.neverBuilt,
        brokeWeek: h.brokeWeek,
        weeksFromBreakToLoss: h.brokeWeek ? Math.round(dayDiff(h.brokeWeek, end) / 7) : null,
        lastVisit: h.lastVisit,
        daysFromLastClassToLoss: h.lastVisit ? dayDiff(h.lastVisit, end) : null,
        usualClass: h.usual.classes[0]?.name ?? null,
        usualTime: h.usual.times[0]?.name ?? null,
        flagged: flagged.some((f) => f.memberId === l.memberId && f.type === "flagged_at_risk"),
        outreach: flagged.some((f) => f.memberId === l.memberId && f.type === "outreach_sent"),
        backOnListIn: back,
      };
    });
  const median = (list: number[]) => (list.length ? [...list].sort((x, y) => x - y)[Math.floor(list.length / 2)]! : null);
  const withVisits = rows.filter((r) => r.visits > 0);
  return {
    view: "lost" as const,
    reliableFrom: DATA_START,
    total: rows.length,
    patterns: {
      noBookingsAtAll: rows.length - withVisits.length,
      neverBuiltAHabit: withVisits.filter((r) => r.neverBuilt).length,
      hadAHabitThenBroke: withVisits.filter((r) => !r.neverBuilt && r.brokeWeek).length,
      stillComingWhenTheyLeft: withVisits.filter((r) => !r.neverBuilt && !r.brokeWeek).length,
      medianWeeksFromBreakToLoss: median(withVisits.filter((r) => r.weeksFromBreakToLoss !== null).map((r) => r.weeksFromBreakToLoss!)),
      medianDaysFromLastClassToLoss: median(withVisits.filter((r) => r.daysFromLastClassToLoss !== null).map((r) => r.daysFromLastClassToLoss!)),
      flaggedBeforeLeaving: rows.filter((r) => r.flagged).length,
      reachedOutTo: rows.filter((r) => r.outreach).length,
    },
    members: rows,
    note: `"Never built a habit" = never reached ${HEALTHY_PER_WEEK} classes a week over any four weeks. "Broke" = the four-week pace fell to half its peak or less and never came back. A member lost soon after ${DATA_START} has little history to judge. Flags and outreach are recorded from Nov 6, 2026 only.`,
  };
}

// ---------------------------------------------------------------------------
// Classes over time

export async function classHistory() {
  const b = await base();
  const classVisits = b.visits.filter((v) => v.isClass);
  type Cell = { sessions: Set<string>; attended: number; noShow: number; cancelled: number; trial: number; members: Set<string> };
  const cell = (): Cell => ({ sessions: new Set(), attended: 0, noShow: 0, cancelled: 0, trial: 0, members: new Set() });
  const add = (c: Cell, v: Visit) => {
    c.sessions.add(`${v.classType}|${v.date}|${v.time}`);
    if (v.attended) {
      c.attended++;
      c.members.add(v.memberId);
      if (v.trial) c.trial++;
    } else if (/no show/i.test(v.result)) c.noShow++;
    else c.cancelled++;
  };
  const out = (c: Cell) => ({
    sessions: c.sessions.size,
    visits: c.attended,
    avgPerSession: c.sessions.size ? round1(c.attended / c.sessions.size) : 0,
    people: c.members.size,
    noShowRate: c.attended + c.noShow ? Math.round((c.noShow / (c.attended + c.noShow)) * 100) : 0,
    cancelled: c.cancelled,
    trialVisits: c.trial,
  });

  const slots = new Map<string, { classType: string; weekday: number; time: string; timeSort: number; months: Map<string, Cell> }>();
  const months = new Map<string, Cell>();
  const weeks = new Map<string, Cell>();
  for (const v of classVisits) {
    const key = `${v.classType}|${v.weekday}|${v.time}`;
    const slot = slots.get(key) ?? slots.set(key, { classType: v.classType, weekday: v.weekday, time: v.time, timeSort: v.timeSort, months: new Map() }).get(key)!;
    const m = v.date.slice(0, 7);
    add(slot.months.get(m) ?? slot.months.set(m, cell()).get(m)!, v);
    add(months.get(m) ?? months.set(m, cell()).get(m)!, v);
    const w = weekOf(v.date);
    add(weeks.get(w) ?? weeks.set(w, cell()).get(w)!, v);
  }
  const monthKeys = [...months.keys()].sort();
  const slotRows = [...slots.values()]
    .map((s) => {
      const byMonth = monthKeys.map((m) => ({ month: m, ...(s.months.has(m) ? out(s.months.get(m)!) : { sessions: 0, visits: 0, avgPerSession: 0, people: 0, noShowRate: 0, cancelled: 0, trialVisits: 0 }) }));
      // Whole months only for the trend: the current month is partial
      const whole = byMonth.filter((x) => x.month < b.today.slice(0, 7) && x.sessions > 0);
      const firstAvg = whole[0]?.avgPerSession ?? null;
      const lastAvg = whole[whole.length - 1]?.avgPerSession ?? null;
      return { classType: s.classType, weekday: WEEKDAYS[s.weekday]!, time: s.time, timeSort: s.timeSort, weekdaySort: s.weekday, byMonth, trend: whole.length >= 2 && firstAvg !== null && lastAvg !== null ? round1(lastAvg - firstAvg) : null };
    })
    .filter((s) => s.byMonth.reduce((n, x) => n + x.sessions, 0) >= 3) // one-off sessions are noise
    .sort((x, y) => x.timeSort - y.timeSort || x.weekdaySort - y.weekdaySort || x.classType.localeCompare(y.classType))
    .map(({ timeSort: _t, weekdaySort: _w, ...rest }) => rest);
  return {
    view: "classes" as const,
    reliableFrom: DATA_START,
    currentMonthIsPartial: b.today.slice(0, 7),
    byMonth: monthKeys.map((m) => ({ month: m, ...out(months.get(m)!) })),
    byWeek: [...weeks.keys()].sort().map((w) => ({ week: w, ...out(weeks.get(w)!), visitsPerPerson: weeks.get(w)!.members.size ? round1(weeks.get(w)!.attended / weeks.get(w)!.members.size) : 0 })),
    slots: slotRows,
    note: "Classes only (Open Gym left out). A session is a class time with at least one booking. No-show rate = no-shows out of attended plus no-shows. Trend = average per session in the latest whole month minus the first. Bookings name no coach: a slot is class, weekday and time. The new GymMaster account does not name the class on a booking: it is taken from the old account's class at that day and time.",
  };
}

// ---------------------------------------------------------------------------
// Trial visits and who then joined

export async function trialHistory() {
  const b = await base();
  const people = new Map<string, Visit[]>();
  for (const v of b.visits) if (v.trial) (people.get(v.memberId) ?? people.set(v.memberId, []).get(v.memberId)!).push(v);
  const current = b.rosters[b.rosters.length - 1]?.members ?? new Map<string, KpiRosterMember>();
  const rows = [...people].map(([memberId, list]) => {
    const showed = list.filter((v) => v.attended);
    const first = (showed[0] ?? list[0])!;
    const joined = b.firstMonth.get(memberId) ?? null;
    const later = (b.byMember.get(memberId) ?? []).filter((v) => !v.trial && v.attended);
    return {
      memberId,
      name: first.name,
      firstTrial: first.date,
      classType: first.classType,
      weekday: WEEKDAYS[first.weekday]!,
      time: first.time,
      trialsBooked: list.length,
      trialsShowed: showed.length,
      joinedMonth: joined, // first finalized month on the member list
      onMemberListNow: current.has(memberId),
      visitsSinceAsMember: later.length,
      // Joined in a month not finalized yet: bookings as a member say so before the member list does
      bookingAsMemberSince: !joined && later.length ? later[0]!.date : null,
    };
  });
  rows.sort((x, y) => y.firstTrial.localeCompare(x.firstTrial));
  const slots = new Map<string, { classType: string; weekday: string; time: string; trials: number; showed: number; joined: number; stillMembers: number }>();
  for (const r of rows) {
    const key = `${r.classType}|${r.weekday}|${r.time}`;
    const s = slots.get(key) ?? slots.set(key, { classType: r.classType, weekday: r.weekday, time: r.time, trials: 0, showed: 0, joined: 0, stillMembers: 0 }).get(key)!;
    s.trials++;
    if (r.trialsShowed) s.showed++;
    if (r.joinedMonth || r.bookingAsMemberSince) s.joined++;
    if (r.onMemberListNow) s.stillMembers++;
  }
  const joined = rows.filter((r) => r.joinedMonth || r.bookingAsMemberSince);
  return {
    view: "trials" as const,
    reliableFrom: DATA_START,
    total: rows.length,
    showed: rows.filter((r) => r.trialsShowed).length,
    joined: joined.length,
    stillMembers: rows.filter((r) => r.onMemberListNow).length,
    bySlot: [...slots.values()].sort((x, y) => y.joined - x.joined || y.showed - x.showed),
    people: rows,
    note: "A trial visit is a booking GymMaster marks as made by someone who was not a member yet. Each person is counted under the slot of their first trial they showed for (or first booked). \"Joined\" = later on the KPI member list, or booking as a member in a month not finalized yet. Bookings name no coach, and the Kilo lead record (source, salesperson) is not joined in here yet.",
  };
}
