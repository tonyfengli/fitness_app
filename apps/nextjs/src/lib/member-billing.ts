/**
 * Where each member stands in billing, read from the new GymMaster account (Anaheim only).
 * Used by GET /api/agent/billing, the Chief's billing tool.
 *
 * Sources (all read-only):
 *   report 115  members with a live plan
 *   report 318  charge lines: every charge GymMaster has posted, including adjustments
 *               (a negative line reverses a charge) and first charges not billed yet
 *   report 311  failed billing: one row per member with every failed date in the range
 *   report 130  billing attempts with GymMaster's reason. It returns only one attempt per
 *               member per request, so it is asked one day at a time, for the failed dates
 *   report 103  payments received
 *   report 13   what each member owes by GymMaster's own balance: $0 during a hold and for a sign-up that isn't
 *               finished, whatever is unpaid. Who owes is read from the charge lines (payments/rules.ts)
 *   report 314  holds
 *   staff API   each plan's price, cycle, start date and next payment date
 *
 * The next bill is the net of the charge lines already posted for the next payment date.
 * When none are posted yet (the normal case for a regular cycle) it is the plan's price.
 * GymMaster keeps today's date as the next payment date until the day's billing run has
 * settled, so a bill dated today is reported as billed (paid or unpaid), not as upcoming.
 * The "upfront" figure on a plan is GymMaster's calculation for a gap between start date
 * and first payment; it stays on the plan even after the charge is adjusted to $0, so it
 * is never used as the bill. The old GymMaster account is not read here.
 */

import { getPlanTypes, readMemberships } from "./gymmaster-member";
import { ANAHEIM, getAnaheimPeople, newAccountApi, remember } from "./gymmaster-sources";
import { dollars, owesOf } from "./payments/rules";

const TIME_ZONE = "America/Los_Angeles";
const HISTORY_START = "2026-10-01"; // the new account's first charges are from late Oct 2026
/** Charges, tries and payments go back this far, or to the first of the Payments tab's three months when that is further */
export const RECENT_DAYS = 60;
export const MONTHS_SHOWN = 3;
const CONCURRENCY = 6;
const CACHE_MS = 5 * 60 * 1000;
const PAST_DAY_MS = 60 * 60 * 1000;

const REPORT = { LIVE_PLANS: 115, CHARGES: 318, FAILED: 311, ATTEMPTS: 130, PAYMENTS: 103, OWING: 13, HOLDS: 314 } as const;

type Row = Record<string, unknown>;

export interface BillingPlan {
  name: string;
  price: number;
  priceText: string;
  cycle: string | null;
  startDate: string | null;
  firstPayment: string | null;
  nextPayment: string | null;
  started: boolean;
  /** False when the sign-up was started in GymMaster but never finished: no payment has been taken and its payment dates are not billed */
  signupCompleted: boolean;
}

export interface ChargeLine {
  date: string;
  what: string;
  charged: number;
  paid: number;
  journalId: string;
  future: boolean;
}

export interface UnpaidCharge {
  date: string;
  what: string;
  amount: number;
}

export interface BillingAttempt {
  date: string;
  status: string;
  amount: number;
  reason: string | null;
  note: string | null;
}

export interface PaymentLine {
  date: string;
  amount: number;
  /** GymMaster's name for it: the plan's category, a product, or that it was given back */
  what: string | null;
  method: string | null;
  note: string | null;
}

export interface NextBill {
  date: string;
  /** upcoming: not billed yet. billed today: GymMaster posted it today (see paid). */
  status: "upcoming" | "billed today, paid" | "billed today, not paid" | "due today, not billed yet";
  amount: number;
  paid: number;
  planPrice: number;
  basis: "posted charges" | "plan price";
  /** Only judged for an upcoming bill with posted charges (a fee or adjustment on top of the plan) */
  differsFromPlan: boolean;
  lines: ChargeLine[];
}

export interface MemberBilling {
  memberId: string;
  name: string;
  plans: BillingPlan[];
  canBookToday: boolean;
  /** Every live plan is an unfinished sign-up */
  signupIncomplete: boolean;
  /** GymMaster couldn't be read for their plans just now: none here doesn't mean they have none */
  plansUnread: boolean;
  /** GymMaster's own balance: not who owes (payments/rules.ts) */
  owes: number;
  hold: { from: string | null; to: string | null } | null;
  nextBills: NextBill[];
  /** Days whose charges are not fully paid, after that day's discounts and transfers */
  unpaidCharges: UnpaidCharge[];
  /** Refused, failed or unsent attempts since `from`, one per day */
  failedAttempts: BillingAttempt[];
  /** GymMaster's count of failed attempts since the account opened (can be several on one day) */
  failedCount: number;
  lastPayment: PaymentLine | null;
  flags: string[];
  // Detail since `from`, plus anything dated ahead
  charges: ChargeLine[];
  payments: PaymentLine[];
}

export const money = (v: unknown) => parseFloat(String(v ?? "").replace(/[^0-9.-]/g, "")) || 0;
const text = (v: unknown) => (v == null ? null : String(v).trim() || null);
const cents = (n: number) => Math.round(n * 100) / 100;

/** "Nov 5 2026" as YYYY-MM-DD */
export function isoDate(v: unknown): string | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const m = /([A-Za-z]{3})\w*\s+(\d{1,2}),?\s+(\d{4})/.exec(s);
  if (!m) return null;
  const month = "janfebmaraprmayjunjulaugsepoctnovdec".indexOf(m[1]!.toLowerCase()) / 3;
  if (month < 0 || !Number.isInteger(month)) return null;
  return `${m[3]}-${String(month + 1).padStart(2, "0")}-${String(Number(m[2])).padStart(2, "0")}`;
}

/** The first of the months the Payments tab shows, this one last: "2026-11-01" on any day of January 2027 */
export function shownSince(today: string, months = MONTHS_SHOWN): string {
  const [y, m] = today.split("-").map(Number) as [number, number];
  return new Date(Date.UTC(y, m - months, 1)).toISOString().slice(0, 10);
}

function addDays(date: string, days: number) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const pacificToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: TIME_ZONE }).format(new Date());

async function report(reportId: number, startDate: string, endDate: string): Promise<Row[]> {
  const data = await newAccountApi<{ result?: Row[] }>("/api/v2/report/standard_report", {
    method: "POST",
    body: JSON.stringify({ report_id: reportId, start_date: startDate, end_date: endDate, company_id: Number(ANAHEIM) }),
  });
  return data.result ?? [];
}

function byMember(rows: Row[]) {
  const map = new Map<string, Row[]>();
  for (const row of rows) {
    const id = String(row["Member ID"] ?? "");
    if (id) map.set(id, [...(map.get(id) ?? []), row]);
  }
  return map;
}

async function inBatches<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += CONCURRENCY) out.push(...(await Promise.all(items.slice(i, i + CONCURRENCY).map(run))));
  return out;
}

export interface Billing {
  today: string;
  /** The first day of what is told of charges, tries and payments */
  from: string;
  /** Every Anaheim member with a live plan */
  members: MemberBilling[];
  /** Whoever was billed there and has no live plan any more, or never had one: a class paid one at a time */
  others: MemberBilling[];
}
let cache: (Billing & { at: number }) | null = null;

/** Where everybody stands in billing in the new account */
export async function getBilling(): Promise<Billing> {
  const today = pacificToday();
  if (cache && cache.today === today && Date.now() - cache.at < CACHE_MS) return cache;

  const ahead = addDays(today, 120);
  const recentFrom = [addDays(today, -RECENT_DAYS), shownSince(today)].sort()[0]!;
  const [people, livePlans, charges, failed, payments, owing, holds, types] = await Promise.all([
    getAnaheimPeople(),
    report(REPORT.LIVE_PLANS, today, today),
    report(REPORT.CHARGES, HISTORY_START, ahead),
    report(REPORT.FAILED, HISTORY_START, today),
    report(REPORT.PAYMENTS, HISTORY_START, today),
    report(REPORT.OWING, `${today.slice(0, 8)}01`, today),
    report(REPORT.HOLDS, today, ahead),
    getPlanTypes().catch(() => null),
  ]);

  const anaheim = new Map(people.map((p) => [p.id, p.name]));

  // An empty answer is a failed read, not an empty gym: nobody may read as paid up over it
  if (!livePlans.length || !charges.length) throw new Error("GymMaster answered with nothing");

  // Each failed date since then, asked for one day at a time (see the header). A day that is over stays as it is.
  const failedDates = new Set<string>();
  for (const row of failed)
    for (const part of String(row["Billing Date"] ?? "").split(/,\s*(?=[A-Za-z])/)) {
      const date = isoDate(part);
      if (date && date >= recentFrom) failedDates.add(date);
    }
  const attemptRows = (
    await inBatches([...failedDates], (date) => remember(`attempts|${date}`, date < addDays(today, -1) ? PAST_DAY_MS : CACHE_MS, () => report(REPORT.ATTEMPTS, date, date)).catch(() => [] as Row[]))
  ).flat();

  const chargesBy = byMember(charges);
  const attemptsBy = byMember(attemptRows.filter((r) => String(r["Billing Status"] ?? "") !== "SUCCESS"));
  const failedBy = byMember(failed);
  const paymentsBy = byMember(payments);
  const owingBy = byMember(owing);
  const holdsBy = byMember(holds);
  const liveBy = byMember(livePlans.filter((r) => anaheim.has(String(r["Member ID"]))));

  const position = async (memberId: string): Promise<MemberBilling> => {
    const read = liveBy.has(memberId) ? await readMemberships(memberId) : [];
    const memberships = (read ?? [])
      .filter((m) => !m.history && !m.cancelled && (!m.enddate || m.enddate >= today))
      .sort((a, b) => String(a.startdate).localeCompare(String(b.startdate)));

    const reportNames = (liveBy.get(memberId) ?? []).map((r) => text(r["Membership Type Name"])).filter(Boolean) as string[];
    const plans: BillingPlan[] = memberships.map((m, i) => ({
      name: types?.get(String(m.membershiptypeid))?.name ?? reportNames[i] ?? reportNames[0] ?? "Unknown plan",
      price: money(m.paymentdue),
      priceText: text(m.pricedesc) ?? "",
      cycle: text(m.paymentfreq),
      startDate: m.startdate ?? null,
      firstPayment: m.firstpayment ?? null,
      nextPayment: m.nextpayment ?? null,
      started: !!m.startdate && m.startdate <= today,
      signupCompleted: m.completed !== false,
    }));

    const lines: ChargeLine[] = (chargesBy.get(memberId) ?? [])
      .map((r) => {
        const date = isoDate(r["Sale Date"]) ?? "";
        return {
          date,
          what: String(r["Charge Name"] ?? "").replace(/^Membership Type:\s*/, "").trim(),
          charged: money(r["Total Charged"]),
          paid: money(r["Total Paid"]),
          journalId: String(r["Journal ID"] ?? ""),
          future: date > today,
        };
      })
      .filter((l) => l.date && (l.charged !== 0 || l.paid !== 0))
      .sort((a, b) => a.date.localeCompare(b.date) || a.journalId.localeCompare(b.journalId));

    const failedAttempts: BillingAttempt[] = (attemptsBy.get(memberId) ?? [])
      .map((r) => ({
        date: isoDate(r["Billing Date"]) ?? "",
        status: String(r["Billing Status"] ?? ""),
        amount: money(r["Amount"]),
        reason: text(r["Fail Reason"]),
        note: text(r["Transaction Note"]),
      }))
      .filter((a) => a.date)
      .sort((a, b) => a.date.localeCompare(b.date));

    const allPayments: PaymentLine[] = (paymentsBy.get(memberId) ?? [])
      .map((r) => ({
        date: isoDate(r["Payment Date"]) ?? "",
        amount: money(r["Payment Amount"]),
        what: text(r["Payment Details"]),
        method: text(r["Payment Method"]),
        note: text(r["Payment Note"]),
      }))
      .filter((p) => p.date)
      .sort((a, b) => a.date.localeCompare(b.date));

    const owes = money(owingBy.get(memberId)?.[0]?.["Owe End"]);
    // The one they are on today, else the next to come
    const hold = (holdsBy.get(memberId) ?? [])
      .map((r) => ({ from: isoDate(r["Date Hold Starts"]), to: isoDate(r["Date Hold Ends"]) }))
      .filter((h) => !h.to || h.to >= today)
      .sort((a, b) => (a.from ?? "").localeCompare(b.from ?? ""))[0] ?? null;

    // One next bill per payment date; plans sharing a date are billed together
    const byDate = new Map<string, number>();
    // An unfinished sign-up carries a next payment date that GymMaster does not bill
    for (const p of plans) if (p.nextPayment && p.signupCompleted) byDate.set(p.nextPayment, cents((byDate.get(p.nextPayment) ?? 0) + p.price));
    const nextBills: NextBill[] = [...byDate.entries()].sort().map(([date, planPrice]) => {
      // Nothing is posted ahead for an ordinary cycle; a first charge or an adjustment is
      const posted = lines.filter((l) => l.date === date && l.date >= today);
      const upcoming = date > today;
      const amount = posted.length ? cents(posted.reduce((sum, l) => sum + l.charged, 0)) : planPrice;
      const paid = cents(posted.reduce((sum, l) => sum + l.paid, 0));
      return {
        date,
        status: upcoming ? "upcoming" : !posted.length ? "due today, not billed yet" : paid + 0.005 >= amount ? "billed today, paid" : "billed today, not paid",
        amount,
        paid,
        planPrice,
        basis: posted.length ? "posted charges" : "plan price",
        differsFromPlan: upcoming && posted.length > 0 && Math.abs(amount - planPrice) > 0.005,
        lines: posted,
      };
    });

    // Unpaid, day by day: a day's lines are netted first (a discount, or a charge moved to the
    // member who pays for them, is a negative line on the same day). A later credit clears
    // earlier unpaid days, oldest first, and is never carried forward.
    const days = new Map<string, { what: string; charged: number; paid: number }>();
    for (const l of lines.filter((x) => !x.future)) {
      const day = days.get(l.date) ?? { what: l.what, charged: 0, paid: 0 };
      days.set(l.date, { what: day.what, charged: day.charged + l.charged, paid: day.paid + l.paid });
    }
    const unpaidCharges: UnpaidCharge[] = [];
    for (const [date, day] of [...days.entries()].sort()) {
      let left = cents(day.charged - day.paid);
      if (day.charged < 0) {
        left = -day.charged;
        for (const u of unpaidCharges) {
          const used = Math.min(u.amount, left);
          u.amount = cents(u.amount - used);
          left = cents(left - used);
        }
      } else if (left > 0.005) unpaidCharges.push({ date, what: day.what, amount: left });
    }
    for (let i = unpaidCharges.length - 1; i >= 0; i--) if (unpaidCharges[i]!.amount <= 0.005) unpaidCharges.splice(i, 1);
    const failedCount = Number(failedBy.get(memberId)?.[0]?.["Record Count"] ?? 0) || 0;
    const canBookToday = plans.some((p) => p.started);
    const signupIncomplete = plans.length > 0 && plans.every((p) => !p.signupCompleted);

    const flags: string[] = [];
    const unpaid = owesOf({ unpaidCharges, failedAttempts }, today);
    if (unpaid) flags.push(`${dollars(unpaid.total)} unpaid`);
    for (const p of plans)
      if (!p.signupCompleted) flags.push(`sign-up not completed (${p.name}, plan dated ${p.startDate ?? "unknown"}): no payment has been taken, and GymMaster has not been billing unfinished sign-ups on their payment dates, so ${p.nextPayment ?? "the next payment date"} is not a dependable bill`);
    if (!canBookToday && plans.length) flags.push(`plan has not started (starts ${plans[0]?.startDate ?? "unknown"}): cannot book classes yet`);
    for (const b of nextBills)
      if (b.differsFromPlan) flags.push(`next bill $${b.amount.toFixed(2)} on ${b.date} is not the plan price $${b.planPrice.toFixed(2)}`);
    const lastFailed = failedAttempts[failedAttempts.length - 1];
    const paidSince = lastFailed && allPayments.some((p) => p.amount > 0 && p.date >= lastFailed.date);
    if (lastFailed && !paidSince) flags.push(`last billing attempt ${lastFailed.status.toLowerCase()} on ${lastFailed.date}${lastFailed.reason ? `: ${lastFailed.reason}` : ""}`);
    if (hold) flags.push(`on hold${hold.to ? ` until ${hold.to}` : ""}`);

    return {
      memberId,
      name: text(liveBy.get(memberId)?.[0]?.["Member Name"]) ?? anaheim.get(memberId) ?? "",
      plans,
      canBookToday,
      signupIncomplete,
      plansUnread: !read,
      owes,
      hold,
      nextBills,
      unpaidCharges,
      failedAttempts,
      failedCount,
      lastPayment: [...allPayments].reverse().find((p) => p.amount > 0) ?? null,
      flags,
      charges: lines.filter((l) => l.date >= recentFrom),
      payments: allPayments.filter((p) => p.date >= recentFrom),
    };
  };

  const byName = (a: MemberBilling, b: MemberBilling) => a.name.localeCompare(b.name);
  const members = (await inBatches([...liveBy.keys()], position)).sort(byName);
  const others = (await inBatches([...new Set([...chargesBy.keys(), ...attemptsBy.keys()])].filter((id) => anaheim.has(id) && !liveBy.has(id)), position)).sort(byName);
  cache = { at: Date.now(), today, from: recentFrom, members, others };
  return cache;
}
