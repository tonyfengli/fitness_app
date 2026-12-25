/**
 * The live member list: who Retention and the billing list watch today.
 *
 * The KPI roster (lib/kpi-roster.ts) only moves when a month is finalized, so a member who joins
 * on the 1st was not watched until that month closed. This starts from the same roster and brings
 * it to today from the new GymMaster account (Tony's rules, Dec 10 2026):
 *   - joins: a member plan there that is signed (sign-up completed), has started, and has a
 *     membership payment since the last finalized month. Staff plans, free trials and add-ons
 *     never count.
 *   - leaves: a roster member with no live plan there any more (cancelled), without waiting for
 *     the month to be finalized. A sign-up that was never completed is still a live plan: they stay.
 *   - holds: a member a finalized month took off as a hold stays on while their plan is live.
 * The Overview's Total Members is not touched: it stays with the finalized months.
 * If the new account cannot be read, this is the finalized roster unchanged.
 */

import { paymentKind } from "~/app/kpi/lib/plan-categories";
import { readMemberships } from "./gymmaster-member";
import { readGymMasterRows } from "./gymmaster-sources";
import { getKpiRoster, type KpiRoster, type KpiRosterMember } from "./kpi-roster";

export interface LiveRoster extends KpiRoster {
  /** false when the new account could not be read and this is the finalized roster as it is */
  live: boolean;
  joined: KpiRosterMember[]; // on the list since the last finalized month
  left: KpiRosterMember[]; // on the finalized roster, plan since cancelled
  onHold: KpiRosterMember[]; // kept on the list while on hold
}

const NOT_A_MEMBER_PLAN = /add-on|free trial|staff/i;
const iso = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const money = (v: unknown) => parseFloat(String(v ?? "").replace(/[^0-9.-]/g, "")) || 0;
const startedBy = (date: unknown, today: string) => {
  const t = Date.parse(String(date ?? ""));
  return Number.isNaN(t) || iso(new Date(t + 12 * 3600e3)) <= today;
};

/** The plans GymMaster still runs for a member: not ended, not cancelled. Null when it couldn't be read: no sign that they left. */
const livePlans = async (memberId: string) => (await readMemberships(memberId))?.filter((m) => !m.history && !m.cancelled) ?? null;

export async function getLiveRoster(now = new Date()): Promise<LiveRoster | null> {
  const base = await getKpiRoster();
  if (!base) return null;
  const asIs: LiveRoster = { ...base, live: false, joined: [], left: [], onHold: [] };

  const today = iso(now);
  const next = base.month === 12 ? { y: base.year + 1, m: 1 } : { y: base.year, m: base.month + 1 };
  const from = `${next.y}-${String(next.m).padStart(2, "0")}-01`;
  if (from > today) return { ...asIs, live: true }; // the current month is already finalized

  let current: Record<string, unknown>[];
  let payments: Record<string, unknown>[];
  try {
    [current, payments] = await Promise.all([readGymMasterRows(1, from, today), readGymMasterRows(103, from, today)]);
  } catch (err) {
    console.warn("[live-roster] new account not readable, using the finalized roster:", err);
    return asIs;
  }
  const inNew = (r: Record<string, unknown>) => r._account === "new";
  const active = new Map<string, Record<string, unknown>>(); // member number -> their active plan row
  for (const r of current.filter(inNew)) {
    if (Number(r["Active Memberships"]) >= 1 && startedBy(r["Membership Start Date"], today)) active.set(String(r["Member ID"]), r);
  }
  if (!active.size) return asIs; // an empty read is a failed read, not an empty gym

  const paid = new Map<string, number>(); // membership payments since the last finalized month
  for (const p of payments.filter(inNew)) {
    const kind = paymentKind(p);
    if (kind.kind !== "membership" || !kind.member) continue;
    if (NOT_A_MEMBER_PLAN.test(String(p["Membership-Type Name"] ?? ""))) continue;
    const id = String(p["Member ID"]);
    paid.set(id, Math.round(((paid.get(id) ?? 0) + money(p["Payment Amount"])) * 100) / 100);
  }

  const members = new Map(base.members.map((m) => [m.memberId, m]));

  // Leaves: no active plan on the report, and nothing live on their record either
  const left: KpiRosterMember[] = [];
  for (const m of base.members) {
    if (active.has(m.memberId)) continue;
    const plans = await livePlans(m.memberId).catch(() => null);
    if (plans && !plans.length) {
      left.push(m);
      members.delete(m.memberId);
    }
  }
  // Someone paid for by a member who left goes with them
  for (const m of [...members.values()]) {
    if (m.paidBy && !members.has(m.paidBy.memberId)) members.delete(m.memberId);
  }

  // Holds: still on the list while the plan is live
  const onHold = base.holds.filter((m) => active.has(m.memberId));
  for (const m of onHold) members.set(m.memberId, m);

  // Joins: signed, started and paid
  const joined: KpiRosterMember[] = [];
  for (const [id, row] of active) {
    if (members.has(id) || left.some((m) => m.memberId === id)) continue;
    const amount = paid.get(id) ?? 0;
    if (amount <= 0 || NOT_A_MEMBER_PLAN.test(String(row["Membership Type Name"] ?? ""))) continue;
    // Couldn't be read: an active plan that has started and was paid for says enough
    const plans = await livePlans(id).catch(() => null);
    if (plans && !plans.some((p) => p.completed !== false && startedBy(p.startdate, today))) continue;
    const member = { memberId: id, name: String(row["Member Name"] ?? "").trim() || `Member ${id}`, revenue: amount };
    joined.push(member);
    members.set(id, member);
  }

  return { ...base, members: [...members.values()], live: true, joined, left, onHold };
}
