/**
 * The payments of every member, one row each: what the Payments tab on /kpi shows (GET /api/agent/payments), and what Grok, the
 * morning brief, the text groups, the KPI page in Notion and the daily record go by. The rule is in rules.ts. The sales list
 * (lib/member-list) applies the same rule to the same numbers.
 *
 * Two sections: everybody on the last finalized list, and below it whoever isn't on it and has a plan that was signed for or
 * paid: anyone new, and whoever came off the list and is still charged, or is on hold.
 *
 * Read from the member list (live-roster.ts), the new GymMaster account (member-billing.ts), the payments of both accounts
 * (report 103), and Stripe for the card, for refusals GymMaster doesn't list and for what a card was really charged. Nothing
 * is written.
 */

import type { Person, Refusal } from "./rules";
import type { Membership } from "../gymmaster-member";
import type { LiveRoster } from "../live-roster";
import type { MemberBilling } from "../member-billing";
import type { PaymentRow } from "~/app/save-calls/types";
import { getEndedPlan, getMemberPhone, getPlanTypes, readMemberships } from "../gymmaster-member";
import { fetchGymMasterReport, GYMMASTER_REPORTS } from "../gymmaster-report";
import { getWholeRoster, joins, paidForPlans, plansToJoin } from "../live-roster";
import { getBilling, isoDate, money, MONTHS_SHOWN, shownSince } from "../member-billing";
import { offNow } from "../member-list/store";
import { monthlyPlanPrice } from "../plan-price";
import { chipOf, countsIn, flagOf, helperOf, isNotCharged, isOnHold, mergeRefusals, nextChargeOf, openRefusal, owesOf, paidByDay, refusedIn, runsOf, storyOf, whyRefused } from "./rules";
import { openStripe } from "./stripe";

const CONCURRENCY = 10;

export interface Payments {
  roster: LiveRoster;
  /** The months shown, "2026-11", the oldest first */
  months: string[];
  rows: PaymentRow[];
}

/** Everybody's row as it is now. Null as long as no month was ever finalized. */
export async function getPayments(): Promise<Payments | null> {
  const roster = await getWholeRoster();
  if (!roster) return null;
  const billing = await getBilling();
  const { today } = billing;
  const since = shownSince(today);
  const months = Array.from({ length: MONTHS_SHOWN }, (_, i) => shownSince(today, MONTHS_SHOWN - i).slice(0, 7));
  const [off, payments, stripeOf, types] = await Promise.all([offNow(), fetchGymMasterReport(GYMMASTER_REPORTS.PAYMENTS, since, today), openStripe(since), getPlanTypes().catch(() => null)]);

  const bills = new Map([...billing.members, ...billing.others].map((m) => [m.memberId, m]));
  const finalized = new Map(roster.finalized.map((m) => [m.memberId, m]));
  const members = new Map(roster.members.map((m) => [m.memberId, m]));
  const counted = countsIn(roster, off);
  const paidRows = new Map<string, { date: string; amount: number; details: string }[]>();
  for (const p of payments) {
    const id = String(p["Member ID"] ?? "");
    const row = { date: isoDate(p["Payment Date"]) ?? "", amount: money(p["Payment Amount"]), details: String(p["Payment Details"] ?? "") };
    paidRows.set(id, [...(paidRows.get(id) ?? []), row]);
  }

  const paidForPlan = paidForPlans(payments);
  const isBelow = async ({ memberId }: MemberBilling) => {
    if (finalized.has(memberId)) return false;
    return members.has(memberId) || joins((await plansToJoin(memberId)) ?? [], paidForPlan.get(memberId) ?? 0);
  };
  const withPlan = await mapLimit(billing.members, async (m) => ({ m, below: await isBelow(m) }));
  const people = [
    ...roster.finalized.map((m) => ({ memberId: m.memberId, name: m.name, section: "finalized" as const })),
    ...withPlan.filter((x) => x.below).map(({ m }) => ({ memberId: m.memberId, name: m.name, section: "below" as const })),
  ];

  const payerOf = (id: string) => (members.get(id) ?? finalized.get(id))?.paidBy ?? null;
  const paysFor = (id: string) => people.filter((p) => payerOf(p.memberId)?.memberId === id && !isNotCharged(bills.get(p.memberId)?.plans ?? [])).map((p) => p.name);

  const rows = await mapLimit(people, async ({ memberId, name, section }): Promise<PaymentRow> => {
    const bill = bills.get(memberId);
    const plans = bill?.plans ?? [];
    const paidBy = payerOf(memberId);
    const [stripe, phone, memberships, endedPlan] = await Promise.all([
      // Paid for by another member: the charges and the card are in the payer's row
      paidBy ? { card: `Paid by ${paidBy.name}`, cardStatus: "ok" as const, cardLastCharged: "", refusals: [], taken: new Map<string, number>() } : stripeOf(memberId),
      getMemberPhone(memberId).catch(() => null),
      readMemberships(memberId),
      plans.length || bill?.plansUnread ? null : getEndedPlan(memberId).catch(() => null),
    ]);
    const plansUnread = !memberships;

    const refusedByGymMaster = refusedIn(bill?.failedAttempts ?? []).map((a): Refusal => ({ date: a.date, amount: a.amount, reason: a.reason }));
    const cameOff = members.has(memberId) ? undefined : roster.off.get(memberId);
    const offRow = off.find((o) => o.memberId === memberId);
    const person: Person = {
      today,
      since,
      counts: counted.has(memberId),
      plans,
      hold: bill?.hold ?? null,
      charges: (bill?.charges ?? []).filter((c) => c.date >= since),
      owes: bill ? owesOf(bill, today) : null,
      refusals: mergeRefusals(refusedByGymMaster, stripe.refusals).filter((r) => r.date >= since),
      payments: paidByDay(paidRows.get(memberId) ?? [], stripe.taken),
      paidBy: paidBy?.name ?? null,
      paysFor: paysFor(memberId),
      cameOff: cameOff ?? null,
      offList: offRow ? { on: pacificDay(offRow.since), reason: offRow.reason } : null,
      endedOn: endedPlan?.enddate && endedPlan.enddate <= today ? endedPlan.enddate : null,
    };
    const flag = flagOf(person, today);
    const unpaid = person.owes?.charges ?? [];
    const runs = runsOf(person.refusals, person.payments, person.charges, unpaid);
    const failed = runs.flatMap((run) => run.refusals.map((r) => ({ date: r.date, amount: r.amount, reason: whyRefused(r.reason), recovered: flag !== "owes" || !!run.end })));
    const refused = openRefusal(runs);
    const signed = (memberships ?? []).filter((m) => !m.history && m.completed !== false);

    return {
      memberId,
      name,
      phone,
      section,
      counts: person.counts,
      flag,
      needsAttention: !!flag,
      helper: plansUnread ? "GymMaster didn't answer for the plan" : helperOf({ plans: endedPlan ? [asBillingPlan(endedPlan, types)] : plans, paidBy: isNotCharged(plans) ? person.paidBy : null, paysFor: person.paysFor }), // the charges say whose card it is, when there are any
      next: nextChargeOf(person),
      chip: chipOf(person),
      story: storyOf(person),
      owed: person.owes?.total ?? 0,
      unpaid: unpaid.map(({ date, amount }) => ({ date, amount, failed: person.refusals.some((r) => r.date >= date) })),
      refused: refused && { date: refused.date, reason: whyRefused(refused.reason) },
      ledger: months.map((month) => ({ month, charges: person.payments.filter((c) => c.date.startsWith(month)), failed: failed.filter((f) => f.date.startsWith(month)) })),
      paidBy,
      plan: signed.map((m) => types?.get(String(m.membershiptypeid))?.name ?? m.membershiptypename ?? `Type ${m.membershiptypeid}`).join(" + "),
      price: signed.map((m) => m.pricedesc).filter(Boolean).join(" + "),
      planPrice: monthlyPlanPrice(memberships ?? []),
      frequency: signed.map((m) => m.paymentfreq).filter(Boolean).join(" + "),
      startDate: first(signed.map((m) => m.startdate)),
      nextCharge: first(signed.map((m) => m.nextpayment)),
      card: stripe.card,
      cardStatus: stripe.cardStatus,
      cardLastCharged: stripe.cardLastCharged,
      signupIncomplete: isNotCharged(plans),
      onHold: isOnHold(person.hold, today),
      cardCheckFailed: stripe.cardStatus === "unknown",
      plansUnread,
      billingGaps: [],
    };
  });
  rows.sort((a, b) => a.name.localeCompare(b.name));
  return { roster, months, rows };
}

const first = (days: (string | null | undefined)[]) => days.filter((d): d is string => !!d).sort()[0] ?? "";
const pacificDay = (at: Date) => at.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
/** The old account's record of a plan that was paid for at once has no name for it */
const asBillingPlan = (m: Membership, types: Awaited<ReturnType<typeof getPlanTypes>> | null) => ({
  name: types?.get(String(m.membershiptypeid))?.name ?? m.membershiptypename ?? (m.paymentfreq ? "Membership" : "Prepaid plan"),
  price: money(m.paymentdue) || money(m.pricedesc?.match(/\$[\d,.]+/)?.[0]),
  cycle: m.paymentfreq ?? null,
});

/** Run async work over items with a fixed number of workers */
async function mapLimit<T, R>(items: T[], run: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await run(items[i]!);
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return results;
}
