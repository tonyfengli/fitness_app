/**
 * Why a month's "Billed" (GymMaster) and "Charged" (Stripe) differ on the P&L table.
 * Pairs every counted GymMaster payment with a Stripe charge and names what is left:
 *   - a payment counted in one month that Stripe took in another (timing; the two months cancel)
 *   - a Stripe charge GymMaster recorded but the app leaves out of Billed (and why)
 *   - a payment with no Stripe charge, or a Stripe charge with no payment (unexplained)
 * Read-only. Used by /api/agent/reconciliation (the Chief's gym__reconciliation tool).
 *
 * Same counting as the table (lib/revenue-reconciliation.ts): report 103 rows whose method
 * is billing / Stripe / online payment, against succeeded Stripe charges by gym-local day.
 */

import Stripe from "stripe";

import { fetchGymMasterReport } from "./gymmaster-report";
import { ANAHEIM, getAnaheimMemberIds, newAccountApi, SWITCH_WINDOW } from "./gymmaster-sources";
import { countsAsBilled, gymDayRange } from "./revenue-reconciliation";

const GYM_TIMEZONE = "America/Los_Angeles";
const NEW_ACCOUNT_OPENED = "2026-10-01"; // Anaheim's first records in the new GymMaster account
const CACHE_MS = 5 * 60 * 1000;

type Row = Record<string, unknown>;

interface Bill {
  countedOn: string; // the day the app counts it (YYYY-MM-DD)
  paidOn: string; // the day GymMaster took it
  memberId: string;
  name: string;
  amount: number;
  what: string;
  note: string;
  account: string;
  chargeId?: string;
}

interface Charge {
  id: string;
  day: string; // gym-local
  amount: number;
  name: string | null;
  matched?: boolean;
}

export type GapKind =
  | "counted here, charged in another month"
  | "charged here, counted in another month"
  | "charged by Stripe, left out of Billed"
  | "billed, no Stripe charge found"
  | "Stripe charge with no GymMaster payment"
  | "refund in GymMaster, not in Stripe"
  | "refund in Stripe, not in GymMaster";

export interface GapItem {
  kind: GapKind;
  /** What it does to the table's gap (Charged minus Billed) */
  effect: number;
  amount: number;
  who: string | null;
  memberId: string | null;
  why: string;
  /** Cancels against a neighbouring month, so no money is missing */
  timingOnly: boolean;
  lines: { date: string; amount: number; what: string; otherDate?: string }[];
}

export interface MonthGap {
  month: string;
  inProgress: boolean;
  billed: { gross: number; refunds: number; net: number; payments: number };
  charged: { gross: number; refunds: number; net: number; charges: number };
  /** Charged minus Billed, net of refunds: the table's difference column */
  gap: number;
  tableStatus: string;
  items: GapItem[];
  /** The part of the gap no item accounts for; 0 when everything is explained */
  unexplained: number;
  /** Every refund of the month on either side */
  refunds: { side: string; date: string; amount: number; who: string | null; what: string }[];
  paired: { payments: number; amount: number };
}

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };

/** "Nov 3 2026" -> "2026-11-03", without going through a Date (no timezone shift) */
function isoDay(value: unknown): string | null {
  const m = /([A-Za-z]{3})\w*\s+(\d{1,2}),?\s+(\d{4})/.exec(String(value ?? ""));
  const month = m ? MONTHS[m[1]!.toLowerCase()] : undefined;
  return m && month ? `${m[3]}-${String(month).padStart(2, "0")}-${m[2]!.padStart(2, "0")}` : null;
}

const cents = (n: number) => Math.round(n * 100);
const round = (n: number) => Math.round(n * 100) / 100;
const money = (v: unknown) => parseFloat(String(v ?? "0").replace(/[$,]/g, "")) || 0;
const text = (v: unknown) => (v == null ? "" : String(v).trim());
const dayGap = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;
const gymDay = (unixSeconds: number) => new Date(unixSeconds * 1000).toLocaleDateString("sv-SE", { timeZone: GYM_TIMEZONE });
export const gymToday = () => new Date().toLocaleDateString("sv-SE", { timeZone: GYM_TIMEZONE });

function shiftMonth(month: string, by: number) {
  const [y, m] = month.split("-").map(Number) as [number, number];
  const d = new Date(Date.UTC(y, m - 1 + by, 1));
  return d.toISOString().slice(0, 7);
}
const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

function getStripe() {
  return new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: "2024-12-18.acacia" as Stripe.LatestApiVersion });
}

async function listCharges(startDate: string, endDate: string): Promise<Charge[]> {
  const { startTs, endTs } = gymDayRange(startDate, endDate);
  const out: Charge[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await getStripe().charges.list({ created: { gte: startTs, lte: endTs }, limit: 100, ...(after && { starting_after: after }) });
    for (const c of page.data) {
      if (c.status === "succeeded" && c.paid) out.push({ id: c.id, day: gymDay(c.created), amount: c.amount / 100, name: c.billing_details?.name ?? null });
    }
    if (!page.has_more || !page.data.length) break;
    after = page.data[page.data.length - 1]!.id;
  }
  return out;
}

async function listRefunds(startDate: string, endDate: string) {
  const { startTs, endTs } = gymDayRange(startDate, endDate);
  const out: { day: string; amount: number }[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await getStripe().refunds.list({ created: { gte: startTs, lte: endTs }, limit: 100, ...(after && { starting_after: after }) });
    for (const r of page.data) out.push({ day: gymDay(r.created), amount: r.amount / 100 });
    if (!page.has_more || !page.data.length) break;
    after = page.data[page.data.length - 1]!.id;
  }
  return out;
}

function toBill(r: Row): Bill | null {
  const countedOn = isoDay(r["Payment Date"]);
  if (!countedOn || !countsAsBilled(text(r["Payment Method"]).toLowerCase())) return null;
  return {
    countedOn,
    paidOn: isoDay(r._paidOn) ?? countedOn,
    memberId: text(r["Member ID"]),
    name: text(r["Name"] ?? r["Member Name"]),
    amount: money(r["Payment Amount"]),
    what: text(r["Payment Details"]) || text(r["Membership-Type Name"]),
    note: text(r["Payment Note"]),
    account: text(r._account),
  };
}

/**
 * Pair payments with charges: same amount, closest day first. A charge can also cover
 * several payment rows of one member on one day (GymMaster splits one charge across
 * membership lines), so what is left is tried as a per-member, per-day sum.
 */
function pair(bills: Bill[], charges: Charge[]) {
  const take = (amount: number, day: string, tolerance: number, name: string) => {
    const fits = charges.filter((c) => !c.matched && cents(c.amount) === cents(amount) && dayGap(c.day, day) <= tolerance);
    const last = name.replace(/\(.*?\)/g, "").trim().split(/\s+/).pop()?.toLowerCase() ?? "";
    return fits.find((c) => last && c.name?.toLowerCase().includes(last)) ?? fits[0];
  };
  for (const tolerance of [0, 1, 2]) {
    for (const b of bills) {
      if (b.chargeId) continue;
      const c = take(b.amount, b.paidOn, tolerance, b.name);
      if (c) { c.matched = true; b.chargeId = c.id; }
    }
    const groups = new Map<string, Bill[]>();
    for (const b of bills) {
      if (b.chargeId) continue;
      const key = `${b.memberId}|${b.paidOn}`;
      groups.set(key, [...(groups.get(key) ?? []), b]);
    }
    for (const group of groups.values()) {
      if (group.length < 2) continue;
      const c = take(group.reduce((s, b) => s + b.amount, 0), group[0]!.paidOn, tolerance, group[0]!.name);
      if (c) { c.matched = true; for (const b of group) b.chargeId = c.id; }
    }
    // One person paying for others: a charge that equals several members' payments of one day
    for (const c of charges) {
      if (c.matched) continue;
      const open = bills.filter((b) => !b.chargeId && dayGap(b.paidOn, c.day) <= tolerance).slice(0, 14);
      const found = subsetSumming(open, cents(c.amount));
      if (found) { c.matched = true; for (const b of found) b.chargeId = c.id; }
    }
  }
}

/** Two to four payments that add up to the target (in cents), or null */
function subsetSumming(bills: Bill[], target: number, from = 0, picked: Bill[] = [], sum = 0): Bill[] | null {
  if (picked.length >= 2 && sum === target) return picked;
  if (picked.length === 4 || sum >= target) return null;
  for (let i = from; i < bills.length; i++) {
    const found = subsetSumming(bills, target, i + 1, [...picked, bills[i]!], sum + cents(bills[i]!.amount));
    if (found) return found;
  }
  return null;
}

let clubNames: Map<string, string> | null = null;
async function homeClub(memberId: string): Promise<string | null> {
  try {
    if (!clubNames) {
      const list = await newAccountApi<{ id: number; name: string }[]>("/api/v3/company");
      clubNames = new Map((Array.isArray(list) ? list : []).map((c) => [String(c.id), c.name]));
    }
    const raw = await newAccountApi<unknown>(`/api/v3/member/${memberId}`);
    const record = (Array.isArray(raw) ? raw[0] : ((raw as { result?: unknown }).result ?? raw)) as Row | Row[] | undefined;
    const companyId = text((Array.isArray(record) ? record[0] : record)?.companyid);
    return clubNames.get(companyId) ?? (companyId ? `club ${companyId}` : null);
  } catch {
    return null;
  }
}

/**
 * Payments GymMaster files under Anaheim in the new account that the app does not count:
 * the payer's record belongs to another club, or it is a product sale from before the move.
 */
async function leftOutPayments(startDate: string, endDate: string): Promise<(Bill & { reason: "other club" | "before the move" })[]> {
  if (endDate < NEW_ACCOUNT_OPENED) return [];
  const [anaheim, data] = await Promise.all([
    getAnaheimMemberIds(),
    newAccountApi<{ result?: Row[] }>("/api/v2/report/standard_report", {
      method: "POST",
      body: JSON.stringify({ report_id: 103, start_date: startDate < NEW_ACCOUNT_OPENED ? NEW_ACCOUNT_OPENED : startDate, end_date: endDate, company_id: Number(ANAHEIM) }),
    }),
  ]);
  const out: (Bill & { reason: "other club" | "before the move" })[] = [];
  for (const r of data.result ?? []) {
    const bill = toBill({ ...r, _account: "new" });
    if (!bill || bill.amount <= 0) continue;
    if (!anaheim.has(bill.memberId)) out.push({ ...bill, reason: "other club" });
    else if (bill.paidOn < SWITCH_WINDOW.start && !bill.what.startsWith("Membership Category:")) out.push({ ...bill, reason: "before the move" });
  }
  return out;
}

const cache = new Map<string, { at: number; value: MonthGap }>();

export async function explainMonthGap(month: string): Promise<MonthGap> {
  const hit = cache.get(month);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;

  const today = gymToday();
  const start = `${month}-01`;
  const end = lastDay(month);
  // A month either side, so a payment counted in one month and charged in the next can be paired
  const windowStart = `${shiftMonth(month, -1)}-01`;
  const windowEnd = [lastDay(shiftMonth(month, 1)), today].sort()[0]!;

  const [rows, charges, refunds, leftOut] = await Promise.all([
    fetchGymMasterReport(103, windowStart, windowEnd),
    listCharges(windowStart, windowEnd),
    listRefunds(start, end),
    leftOutPayments(windowStart, windowEnd),
  ]);

  const all = rows.map(toBill).filter((b): b is Bill => b !== null);
  const payments = all.filter((b) => b.amount > 0); // a $0.00 row is a note, not a payment
  pair(payments, charges);
  // What Stripe took that no counted payment explains: is it one of the payments the app leaves out?
  pair(leftOut, charges);

  const inMonth = (day: string) => day >= start && day <= end;
  const chargeById = new Map(charges.map((c) => [c.id, c]));
  const billedHere = payments.filter((b) => inMonth(b.countedOn));
  const chargedHere = charges.filter((c) => inMonth(c.day));
  const gmRefunds = all.filter((b) => b.amount < 0 && inMonth(b.countedOn));

  const billed = { gross: round(billedHere.reduce((s, b) => s + b.amount, 0)), refunds: round(gmRefunds.reduce((s, b) => s - b.amount, 0)), net: 0, payments: billedHere.length };
  billed.net = round(billed.gross - billed.refunds);
  const charged = { gross: round(chargedHere.reduce((s, c) => s + c.amount, 0)), refunds: round(refunds.reduce((s, r) => s + r.amount, 0)), net: 0, charges: chargedHere.length };
  charged.net = round(charged.gross - charged.refunds);
  const gap = round(charged.net - billed.net);

  // Collect the leftovers, one item per kind and person
  const items = new Map<string, GapItem>();
  const add = (kind: GapKind, sign: 1 | -1, who: string | null, memberId: string | null, why: string, timingOnly: boolean, line: GapItem["lines"][number]) => {
    const key = `${kind}|${memberId ?? who ?? ""}|${why}`;
    const item = items.get(key) ?? { kind, effect: 0, amount: 0, who, memberId, why, timingOnly, lines: [] };
    item.amount = round(item.amount + line.amount);
    item.effect = round(item.effect + sign * line.amount);
    item.lines.push(line);
    items.set(key, item);
  };

  for (const b of billedHere) {
    const charge = b.chargeId ? chargeById.get(b.chargeId) : undefined;
    if (!charge) {
      add("billed, no Stripe charge found", -1, b.name, b.memberId, "GymMaster recorded this as collected by billing, but no Stripe charge of that amount exists within two days of it.", false, { date: b.paidOn, amount: b.amount, what: b.what || b.note });
    } else if (!inMonth(charge.day)) {
      const moved = b.paidOn !== b.countedOn;
      add(
        "counted here, charged in another month",
        -1,
        b.name,
        b.memberId,
        moved
          ? `A first charge in the new GymMaster account taken before ${SWITCH_WINDOW.start}. The app counts those on ${SWITCH_WINDOW.start} (decided Nov 5, 2026, because October was closed from the old account), so Stripe has it in the earlier month.`
          : "GymMaster and Stripe put it on different sides of the month boundary.",
        true,
        { date: b.countedOn, amount: b.amount, what: b.what || b.note, otherDate: charge.day },
      );
    }
  }
  const billByCharge = new Map<string, Bill>();
  for (const b of payments) if (b.chargeId && !billByCharge.has(b.chargeId)) billByCharge.set(b.chargeId, b);
  const leftOutByCharge = new Map<string, (typeof leftOut)[number][]>();
  for (const b of leftOut) if (b.chargeId) leftOutByCharge.set(b.chargeId, [...(leftOutByCharge.get(b.chargeId) ?? []), b]);
  const clubs = new Map<string, string | null>();

  for (const c of chargedHere) {
    const b = billByCharge.get(c.id);
    if (b) {
      if (!inMonth(b.countedOn)) {
        const moved = b.paidOn !== b.countedOn;
        add(
          "charged here, counted in another month",
          1,
          b.name,
          b.memberId,
          moved
            ? `A first charge in the new GymMaster account taken before ${SWITCH_WINDOW.start}. The app counts those on ${SWITCH_WINDOW.start} (decided Nov 5, 2026), so Billed has it in the later month.`
            : "GymMaster and Stripe put it on different sides of the month boundary.",
          true,
          { date: c.day, amount: c.amount, what: b.what || b.note, otherDate: b.countedOn },
        );
      }
      continue;
    }
    const outside = leftOutByCharge.get(c.id);
    if (outside?.length) {
      const first = outside[0]!;
      let why: string;
      if (first.reason === "other club") {
        if (!clubs.has(first.memberId)) clubs.set(first.memberId, await homeClub(first.memberId));
        const club = clubs.get(first.memberId);
        why =
          `GymMaster files these payments under Anaheim and Anaheim's Stripe collected them, but the payer's record belongs to ${club ?? "another club"}, so the app does not count them as Anaheim revenue. ` +
          "Money collected for another club: the fix is in GymMaster (which club the person's membership and billing sit under), and whether it is handed back is the partners' call.";
      } else {
        why = `A product sale in the new GymMaster account before ${SWITCH_WINDOW.start}. Those were treated as staff testing the new account and left out (decided Nov 5, 2026), but Stripe did collect the money.`;
      }
      for (const o of outside) add("charged by Stripe, left out of Billed", 1, first.name, first.memberId, why, false, { date: o.paidOn, amount: o.amount, what: o.what || o.note });
      continue;
    }
    add("Stripe charge with no GymMaster payment", 1, c.name, null, "Stripe took this, and no GymMaster payment of that amount exists within two days of it, counted or left out.", false, { date: c.day, amount: c.amount, what: "Stripe charge" });
  }
  // Refunds, paired the same way: same amount, within two days
  const stripeRefundUsed = new Set<number>();
  for (const b of gmRefunds) {
    const amount = round(-b.amount);
    const i = refunds.findIndex((r, n) => !stripeRefundUsed.has(n) && cents(r.amount) === cents(amount) && dayGap(r.day, b.countedOn) <= 2);
    if (i >= 0) stripeRefundUsed.add(i);
    else add("refund in GymMaster, not in Stripe", 1, b.name, b.memberId, "GymMaster recorded this refund, but Stripe sent no refund of that amount within two days. It was either given another way (in person, cash, a credit) or never sent.", false, { date: b.countedOn, amount, what: b.what || b.note });
  }
  refunds.forEach((r, n) => {
    if (!stripeRefundUsed.has(n)) add("refund in Stripe, not in GymMaster", -1, null, null, "Stripe sent this refund, and GymMaster has no refund of that amount within two days of it.", false, { date: r.day, amount: r.amount, what: "Stripe refund" });
  });
  const refundLines = [
    ...gmRefunds.map((b) => ({ side: "GymMaster", date: b.countedOn, amount: round(-b.amount), who: b.name as string | null, what: b.what || b.note })),
    ...refunds.map((r) => ({ side: "Stripe", date: r.day, amount: r.amount, who: null as string | null, what: "refund" })),
  ].sort((a, b) => a.date.localeCompare(b.date));

  const list = [...items.values()].sort((a, b) => Math.abs(b.effect) - Math.abs(a.effect));
  const explained = round(list.reduce((s, i) => s + i.effect, 0));
  const inProgress = end >= today;
  const pairedBills = billedHere.filter((b) => b.chargeId && inMonth(chargeById.get(b.chargeId)!.day));
  const value: MonthGap = {
    month,
    inProgress,
    billed,
    charged,
    gap,
    tableStatus: inProgress ? "Open: month in progress" : Math.abs(gap) < 5 ? "Billed and Charged agree (within $5)" : `Open: ${gap > 0 ? "charged more than billed" : "billed more than charged"}`,
    items: list,
    unexplained: round(gap - explained),
    refunds: refundLines,
    paired: { payments: pairedBills.length, amount: round(pairedBills.reduce((s, b) => s + b.amount, 0)) },
  };
  cache.set(month, { at: Date.now(), value });
  return value;
}
