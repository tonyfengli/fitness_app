/**
 * From Stripe charges to the bank, for one month: why what Stripe charged and what it paid
 * out differ. Used by /api/agent/payouts (the Chief's gym__payouts tool). Read-only.
 *
 *   held in Stripe at the start of the month
 *   + earned in the month      charges less Stripe's fees, refunds, disputes
 *   - sent to the bank         payouts that left Stripe in the month
 *   = held in Stripe at the end of the month
 *
 * Stripe pays out on a weekly schedule, so a month never pays out exactly what it earned:
 * the balance held at each end of the month is what ties the two together.
 * Balances are worked back from today's balance through every movement since the month began.
 * "Earned" and "sent" use gym-local days; "arrived in the bank" uses the payout's arrival day,
 * which is what the P&L table shows.
 */

import Stripe from "stripe";

import { gymDayRange } from "./revenue-reconciliation";

const GYM_TIMEZONE = "America/Los_Angeles";
const CACHE_MS = 5 * 60 * 1000;

const round = (n: number) => Math.round(n * 100) / 100;
const gymDay = (unix: number) => new Date(unix * 1000).toLocaleDateString("sv-SE", { timeZone: GYM_TIMEZONE });
const utcDay = (unix: number) => new Date(unix * 1000).toISOString().slice(0, 10);
const lastDay = (month: string) => {
  const [y, m] = month.split("-").map(Number) as [number, number];
  return `${month}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`;
};

function getStripe() {
  return new Stripe(process.env.STRIPE_SECRET_KEY!, { apiVersion: "2024-12-18.acacia" as Stripe.LatestApiVersion });
}

async function listAll<T extends { id: string }>(fetchPage: (startingAfter?: string) => Promise<Stripe.ApiList<T>>): Promise<T[]> {
  const out: T[] = [];
  let after: string | undefined;
  for (;;) {
    const page = await fetchPage(after);
    out.push(...page.data);
    if (!page.has_more || !page.data.length) break;
    after = page.data[page.data.length - 1]!.id;
  }
  return out;
}

const isPayout = (type: string) => type.startsWith("payout");

const cache = new Map<string, { at: number; value: Awaited<ReturnType<typeof build>> }>();

async function build(month: string) {
  const today = gymDay(Date.now() / 1000);
  const start = `${month}-01`;
  const end = lastDay(month);
  const { startTs, endTs } = gymDayRange(start, end);

  const [balance, movements, payouts] = await Promise.all([
    getStripe().balance.retrieve(),
    // Every movement from the start of the month until now
    listAll((starting_after) => getStripe().balanceTransactions.list({ created: { gte: startTs }, limit: 100, ...(starting_after && { starting_after }) })),
    // Payouts created from the start of the month on (their arrival day and how they were sent)
    listAll((starting_after) => getStripe().payouts.list({ created: { gte: startTs }, limit: 100, ...(starting_after && { starting_after }) })),
  ]);

  const usd = (list: { amount: number; currency: string }[]) => list.filter((b) => b.currency === "usd").reduce((s, b) => s + b.amount, 0) / 100;
  const heldNow = round(usd(balance.available) + usd(balance.pending));

  const inMonth = movements.filter((t) => t.created <= endTs);
  const after = movements.filter((t) => t.created > endTs);
  const net = (list: Stripe.BalanceTransaction[]) => list.reduce((s, t) => s + t.net, 0) / 100;
  const heldAtEnd = round(heldNow - net(after));
  const heldAtStart = round(heldAtEnd - net(inMonth));

  const earnedList = inMonth.filter((t) => !isPayout(t.type));
  const isCharge = (t: Stripe.BalanceTransaction) => t.type === "charge" || t.type === "payment";
  const isRefund = (t: Stripe.BalanceTransaction) => t.type.includes("refund");
  const earned = {
    charges: round(earnedList.filter(isCharge).reduce((s, t) => s + t.amount, 0) / 100),
    chargeCount: earnedList.filter(isCharge).length,
    refunds: round(-earnedList.filter(isRefund).reduce((s, t) => s + t.amount, 0) / 100),
    fees: round(earnedList.reduce((s, t) => s + t.fee, 0) / 100),
    other: round(earnedList.filter((t) => !isCharge(t) && !isRefund(t)).reduce((s, t) => s + t.amount, 0) / 100),
    // Anything that is neither a charge nor a refund: a dispute, a reversal, a Stripe fee line
    otherList: earnedList
      .filter((t) => !isCharge(t) && !isRefund(t))
      .map((t) => ({ day: gymDay(t.created), type: t.type, description: t.description ?? "", amount: t.amount / 100, fee: t.fee / 100, net: t.net / 100, who: null as string | null, chargedOn: null as string | null, dispute: null as string | null })),
    net: round(net(earnedList)),
  };
  // A chargeback names its charge: say whose it was, when it was charged, and where the dispute stands
  for (const line of earned.otherList) {
    const chargeId = /ch_\w+/.exec(line.description)?.[0];
    if (!chargeId) continue;
    try {
      const [charge, disputes] = await Promise.all([getStripe().charges.retrieve(chargeId), getStripe().disputes.list({ charge: chargeId, limit: 1 })]);
      line.who = charge.billing_details?.name ?? null;
      line.chargedOn = gymDay(charge.created);
      const d = disputes.data[0];
      line.dispute = d
        ? `${d.status}${d.reason ? `, reason given: ${d.reason}` : ""}${d.evidence_details?.due_by ? `, evidence due by ${gymDay(d.evidence_details.due_by)}` : ""}`
        : null;
    } catch {
      // the movement itself is still reported
    }
  }

  const describe = (p: Stripe.Payout) => ({
    sent: gymDay(p.created),
    arrival: utcDay(p.arrival_date),
    amount: p.amount / 100,
    status: p.status,
    sentBy: p.automatic ? "Stripe's automatic schedule" : "by hand",
    method: p.method,
  });
  const sentInMonth = payouts.filter((p) => p.created <= endTs && p.status !== "failed" && p.status !== "canceled").map(describe).sort((a, b) => a.sent.localeCompare(b.sent));
  const sentAfter = payouts.filter((p) => p.created > endTs && p.status !== "failed" && p.status !== "canceled").map(describe).sort((a, b) => a.sent.localeCompare(b.sent));
  const sentTotal = round(-net(inMonth.filter((t) => isPayout(t.type))));
  // The P&L table's payouts: paid, by arrival day in the month (a payout sent late the month before can arrive in this one)
  const arrived = sentInMonth.filter((p) => p.status === "paid" && p.arrival >= start && p.arrival <= end);
  const arrivedLater = sentInMonth.filter((p) => p.arrival > end);

  // The earliest earning days still sitting in Stripe at month end: money is paid out oldest first
  let left = heldAtEnd;
  let heldSince: string | null = null;
  for (const t of [...earnedList].sort((a, b) => b.created - a.created)) {
    if (left <= 0.005) break;
    if (t.net > 0) {
      left -= t.net / 100;
      heldSince = gymDay(t.created);
    }
  }

  return {
    month,
    inProgress: end >= today,
    heldAtStart,
    earned,
    sent: { total: sentTotal, count: sentInMonth.length, byHand: sentInMonth.filter((p) => p.sentBy === "by hand").length, list: sentInMonth },
    heldAtEnd,
    /** Roughly the first earning day of what was still in Stripe at month end (when it is more than the month earned, some is older) */
    heldSince: heldAtEnd > 0.005 ? (left > 0.005 ? `before ${start}` : heldSince) : null,
    arrivedInBank: { total: round(arrived.reduce((s, p) => s + p.amount, 0)), count: arrived.length, sentThisMonthArrivingLater: round(arrivedLater.reduce((s, p) => s + p.amount, 0)) },
    /** The next payouts after the month: where the money held at month end went */
    nextPayouts: sentAfter.slice(0, 3),
    heldNow,
  };
}

export async function chargesToBank(month: string) {
  const hit = cache.get(month);
  if (hit && Date.now() - hit.at < CACHE_MS) return hit.value;
  const value = await build(month);
  cache.set(month, { at: Date.now(), value });
  return value;
}
