/**
 * The live member list: who Retention, the payments and the sales list watch today.
 *
 * The KPI roster (lib/kpi-roster.ts) only moves when a month is finalized, so a member who joins
 * on the 1st was not watched until that month closed. This starts from the same roster and brings
 * it to today from the new GymMaster account (Tony's rules, Dec 10 2026; who joins: Jan 1 2027):
 *   - joins: anyone new with a member plan there who has signed up or has paid for it, either one,
 *     also when the plan starts later. A class paid one at a time is no membership, and staff plans,
 *     trials and add-ons never count.
 *   - comes back: somebody a finalized month counted as lost, once they pay again or take a new plan.
 *     Whoever a founder took off by hand (marked lost, left out of the new ones) only with a new plan.
 *   - taken off: whoever a founder marks lost or leaves out by hand in a month that isn't finalized yet is off at once.
 *   - leaves: a roster member with no live plan there any more (cancelled), without waiting for
 *     the month to be finalized. A sign-up that was never completed is still a live plan: they stay.
 *   - holds: a member a finalized month took off as a hold is back when the hold ends, while the plan is live.
 * The Overview's Total Members is not touched: it stays with the finalized months.
 * If the new account cannot be read, this is the finalized roster without whoever was taken off by hand since. Whoever must
 * not act on that asks for `getWholeRoster`.
 */

import { classifyPlan, paymentKind } from "~/app/kpi/lib/plan-categories";
import { getPlanTypes, readMemberships } from "./gymmaster-member";
import { readGymMasterRows } from "./gymmaster-sources";
import { getKpiRoster, type KpiRoster, type KpiRosterMember, type OffRoster } from "./kpi-roster";
import { NO_MEMBER_PLAN } from "./payments/rules";

export interface LiveRoster extends KpiRoster {
  /** false when the new account could not be read and this is the finalized roster as it is */
  live: boolean;
  finalized: KpiRosterMember[]; // the list as the last month was finalized
  joined: KpiRosterMember[]; // on the list since then; revenue 0: signed up and hasn't paid yet
  left: KpiRosterMember[]; // on the finalized roster, plan since cancelled
  onHold: KpiRosterMember[]; // taken off as a hold, and back since it ended
  /** On the list with a plan that only starts later: nobody can have come to a class yet */
  notStarted: Set<string>;
}

const iso = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const money = (v: unknown) => parseFloat(String(v ?? "").replace(/[^0-9.-]/g, "")) || 0;
const LIVE_PLANS = 115;
const startedBy = (date: unknown, today: string) => {
  const t = Date.parse(String(date ?? ""));
  return Number.isNaN(t) || iso(new Date(t + 12 * 3600e3)) <= today;
};

/** The plans GymMaster still runs for a member: not ended, not cancelled. Null when it couldn't be read: no sign that they left. */
const livePlans = async (memberId: string) => (await readMemberships(memberId))?.filter((m) => !m.history && !m.cancelled) ?? null;
const endOf = ({ year, month }: { year: number; month: number }) => new Date(Date.UTC(year, month, 0)).toISOString().slice(0, 10);

const inNew = (r: Record<string, unknown>) => r._account === "new";

/** What each member paid in the new account for a plan that makes somebody a member, net of what was given back (rows of report 103) */
export function paidForPlans(payments: Record<string, unknown>[]): Map<string, number> {
  const paid = new Map<string, number>();
  for (const p of payments.filter(inNew)) {
    const kind = paymentKind(p);
    if (kind.kind !== "membership" || !kind.member) continue;
    if (NO_MEMBER_PLAN.test(String(p["Membership-Type Name"] ?? ""))) continue;
    const id = String(p["Member ID"]);
    paid.set(id, Math.round(((paid.get(id) ?? 0) + money(p["Payment Amount"])) * 100) / 100);
  }
  return paid;
}

/** Their live plans as the rule for joining sees them. Null when GymMaster couldn't be read. */
export async function plansToJoin(memberId: string): Promise<Plan[] | null> {
  const [plans, types] = await Promise.all([livePlans(memberId).catch(() => null), getPlanTypes().catch(() => null)]);
  if (!plans || !types) return null;
  return plans.map((p) => {
    const type = types.get(String(p.membershiptypeid));
    return {
      isMember: !!type && !NO_MEMBER_PLAN.test(type.name) && !!classifyPlan(type.name, type.category)?.member,
      signed: p.completed !== false,
      price: money(p.paymentdue),
      start: p.startdate ?? "",
    };
  });
}

/** Whether somebody off the list joins or comes back, from their live plans and what they paid since the last finalized month */
export function joins(plans: Plan[], paid: number, off?: OffRoster): boolean {
  const own = plans.filter((p) => p.isMember);
  const activates = (list: Plan[]) => list.length > 0 && (paid > 0 || list.some((p) => p.signed && p.price > 0));
  if (!off) return activates(own);
  return activates(own.filter((p) => p.start > endOf(off))) || (off.how === "lost" && paid > 0 && own.length > 0);
}
export interface Plan {
  /** Its kind makes somebody a member (plan-categories.ts) */
  isMember: boolean;
  signed: boolean;
  price: number;
  start: string; // YYYY-MM-DD
}

/** The live list, or an error when it couldn't be brought to today: whoever joined since the last finalized month would be missing from it */
export async function getWholeRoster(now = new Date()): Promise<LiveRoster | null> {
  const roster = await getLiveRoster(now);
  if (roster && !roster.live) throw new Error("GymMaster couldn't be read for who joined or left since the last finalized month");
  return roster;
}

export async function getLiveRoster(now = new Date()): Promise<LiveRoster | null> {
  const base = await getKpiRoster();
  if (!base) return null;
  const off = new Map([...base.off, ...base.correctedSince]);
  const finalized = base.members;
  const stillOn = finalized.filter((m) => !off.has(m.memberId));
  const asIs: LiveRoster = { ...base, off, members: stillOn, live: false, finalized, joined: [], left: [], onHold: [], notStarted: new Set() };

  const today = iso(now);
  const next = base.month === 12 ? { y: base.year + 1, m: 1 } : { y: base.year, m: base.month + 1 };
  const from = `${next.y}-${String(next.m).padStart(2, "0")}-01`;
  if (from > today) return { ...asIs, live: true }; // the current month is already finalized

  let current: Record<string, unknown>[];
  let payments: Record<string, unknown>[];
  let withPlan: Record<string, unknown>[]; // also who is on hold, and who only starts later
  try {
    [current, payments, withPlan] = await Promise.all([readGymMasterRows(1, from, today), readGymMasterRows(103, from, today), readGymMasterRows(LIVE_PLANS, today, today)]);
  } catch (err) {
    console.warn("[live-roster] new account not readable, using the finalized roster:", err);
    return asIs;
  }
  const active = new Map<string, Record<string, unknown>>(); // member number -> their active plan row
  for (const r of current.filter(inNew)) {
    if (Number(r["Active Memberships"]) >= 1 && startedBy(r["Membership Start Date"], today)) active.set(String(r["Member ID"]), r);
  }
  if (!active.size) return asIs; // an empty read is a failed read, not an empty gym

  const paid = paidForPlans(payments); // since the last finalized month

  const members = new Map(stillOn.map((m) => [m.memberId, m]));

  // Leaves: no active plan on the report, and nothing live on their record either
  const left: KpiRosterMember[] = [];
  const notStarted = new Set<string>();
  for (const m of stillOn) {
    if (active.has(m.memberId)) continue;
    const plans = await livePlans(m.memberId).catch(() => null);
    if (plans && !plans.length) {
      left.push(m);
      members.delete(m.memberId);
    } else if (plans?.every((p) => !startedBy(p.startdate, today))) notStarted.add(m.memberId);
  }
  // Someone paid for by a member who left goes with them, and is no new member then: back once they pay for themselves
  const wentAlong = new Map<string, OffRoster>();
  for (const m of [...members.values()]) {
    if (!m.paidBy || members.has(m.paidBy.memberId)) continue;
    members.delete(m.memberId);
    wentAlong.set(m.memberId, { how: "lost", month: base.month, year: base.year, name: m.name });
  }

  // Holds: back on the list once the hold is over (during it GymMaster counts no active membership)
  const onHold = base.holds.filter((m) => active.has(m.memberId) && !off.has(m.memberId));
  for (const m of onHold) members.set(m.memberId, m);

  // Joins: signed up or paid, either one
  const joined: KpiRosterMember[] = [];
  for (const row of withPlan.filter(inNew)) {
    const id = String(row["Member ID"]);
    if (members.has(id) || left.some((m) => m.memberId === id) || base.holds.some((m) => m.memberId === id) || joined.some((m) => m.memberId === id)) continue;
    if (NO_MEMBER_PLAN.test(String(row["Membership Type Name"] ?? "")) && !paid.has(id)) continue; // spares reading every add-on's record
    const amount = paid.get(id) ?? 0;
    const plans = await plansToJoin(id);
    const was = off.get(id) ?? wentAlong.get(id);
    // Couldn't be read: an active plan that was paid for says enough, unless a founder or a month took them off
    if (plans ? !joins(plans, amount, was) : !(active.has(id) && amount > 0 && !was)) continue;
    const member = { memberId: id, name: String(row["Member Name"] ?? "").trim() || `Member ${id}`, revenue: amount };
    joined.push(member);
    members.set(id, member);
    if (plans?.length && plans.every((p) => p.start > today)) notStarted.add(id);
  }

  return { ...base, off, members: [...members.values()], live: true, finalized, joined, left, onHold, notStarted };
}
