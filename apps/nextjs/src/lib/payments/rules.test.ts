/**
 * The payments rule: who is flagged, what stands behind the name, and the story (no network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server npx tsx --test --tsconfig tsconfig.json src/lib/payments/rules.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { BillingPlan } from "../member-billing";
import type { Person, Refusal } from "./rules";
import { chipOf, clearedOf, countsIn, everyOf, flagOf, helperOf, isOnHold, mergeRefusals, nextChargeOf, openRefusal, owesOf, paidByDay, runsOf, shortPlan, storyOf, whyRefused } from "./rules";

const TODAY = "2027-01-01";
const SINCE = "2026-11-01";
const plan = (over: Partial<BillingPlan> = {}): BillingPlan => ({
  name: "Founders Special - Unlimited Classes", price: 132, priceText: "$132.00 billed 28 days", cycle: "28 days", startDate: "2026-11-05", firstPayment: "2026-11-05",
  nextPayment: "2027-01-28", started: true, signupCompleted: true, ...over,
});
const refused = (date: string, amount: number, reason = "Your card has insufficient funds."): Refusal => ({ date, amount, reason });
const line = (date: string, charged: number) => ({ date, charged });
const owing = (...charges: [string, number][]) => ({ total: charges.reduce((t, [, amount]) => t + amount, 0), charges: charges.map(([date, amount]) => ({ date, amount, what: "Plan" })) });
const person = (over: Partial<Person> = {}): Person => ({
  today: TODAY, since: SINCE, counts: true, plans: [plan()], hold: null, charges: [], owes: null, refusals: [], payments: [], paidBy: null, paysFor: [], cameOff: null, offList: null, endedOn: null, ...over,
});
const told = (p: Person) => storyOf(p).map((l) => `${l.when}: ${l.what}`);

test("who counts: the finalized list and whoever is new since, also when a plan has ended, without the ones a founder took off", () => {
  const people = (...ids: string[]) => ids.map((memberId) => ({ memberId }));
  const roster = { finalized: people("1", "2", "3"), members: people("1", "3", "4") };
  assert.deepEqual([...countsIn({ ...roster, off: new Map() }, people("3", "9"))].sort(), ["1", "2", "4"]);
  // Marked lost by hand in a month that isn't finalized yet; and somebody who had come off and is back
  assert.deepEqual([...countsIn({ ...roster, off: new Map([["2", {}], ["4", {}]]) }, [])].sort(), ["1", "3", "4"]);
});

test("who needs attention: an unpaid charge, or a sign-up that was never finished", () => {
  const nobody = { counts: true, owes: null, hold: null, plans: [plan()] };
  const unsigned = [plan({ signupCompleted: false })];
  assert.equal(flagOf(nobody, TODAY), null);
  assert.equal(flagOf({ ...nobody, owes: owing(["2026-12-31", 132]) }, TODAY), "owes");
  assert.equal(flagOf({ ...nobody, plans: unsigned }, TODAY), "not_charged");
  assert.equal(flagOf({ ...nobody, plans: unsigned, owes: owing(["2026-12-31", 132]) }, TODAY), "owes");
  // A plan that is signed for is enough, and an add-on is nobody's membership
  assert.equal(flagOf({ ...nobody, plans: [plan(), plan({ signupCompleted: false })] }, TODAY), null);
  assert.equal(flagOf({ ...nobody, plans: [plan({ name: "Open Gym - Family Add-On", signupCompleted: false })] }, TODAY), null);
  assert.equal(flagOf({ ...nobody, plans: [] }, TODAY), null);
  // Nobody who doesn't count, whatever they owe
  assert.equal(flagOf({ ...nobody, counts: false, owes: owing(["2026-12-31", 132]) }, TODAY), null);
});

test("a hold waits: not flagged until the day after it ends, and a hold still to come changes nothing yet", () => {
  const hold = { from: "2026-12-31", to: "2027-01-15" };
  const p = { counts: true, owes: owing(["2026-12-31", 63.43]), hold, plans: [plan()] };
  assert.equal(flagOf(p, TODAY), null);
  assert.equal(flagOf(p, "2027-01-15"), null);
  assert.equal(flagOf(p, "2027-01-16"), "owes");
  assert.equal(flagOf(p, "2026-12-30"), "owes");
  assert.equal(isOnHold({ from: null, to: null }, TODAY), true);
  assert.equal(isOnHold(null, TODAY), false);
});

test("a bill of today is owed once the card said no; one GymMaster never sent is not a no", () => {
  const today = { unpaidCharges: [{ date: TODAY, what: "Plan", amount: 112 }] };
  const tried = (status: string) => ({ ...today, failedAttempts: [{ date: TODAY, status, amount: 112, reason: null, note: null }] });
  assert.equal(owesOf({ ...today, failedAttempts: [] }, TODAY), null);
  assert.equal(owesOf(tried("NOTSENT"), TODAY), null);
  assert.equal(owesOf(tried("REFUSED"), TODAY)?.total, 112);
  assert.equal(owesOf(tried("FAILED"), TODAY)?.total, 112);
  assert.equal(owesOf({ ...today, failedAttempts: [] }, "2027-01-02")?.total, 112);
});

test("a try told by GymMaster and by Stripe is one try, also when it was after midnight for one of them", () => {
  const merged = mergeRefusals([refused("2026-12-19", 30), refused("2026-12-21", 30)], [refused("2026-12-20", 30), refused("2026-12-21", 30), refused("2026-12-03", 132)]);
  assert.deepEqual(merged.map((r) => `${r.date} ${r.amount}`), ["2026-12-03 132", "2026-12-19 30", "2026-12-21 30"]);
});

test("refused cards: each one ends with a payment, and only the last bill is still open", () => {
  const refusals = [refused("2026-11-05", 132), refused("2026-12-03", 132), refused("2026-12-31", 132)];
  const payments = [{ date: "2026-11-05", amount: 135.96 }, { date: "2026-12-05", amount: 132 }];
  const charges = [line("2026-11-05", 132), line("2026-11-05", -132), line("2026-12-03", 132), line("2026-12-31", 132)];
  const owes = owing(["2026-12-31", 132]);
  assert.deepEqual(runsOf(refusals, payments, charges, owes.charges).map((r) => r.end?.on ?? `open ${r.unpaid}`), ["2026-11-05", "2026-12-05", "open 132"]);
  const p = person({ refusals, payments, charges, owes });
  assert.deepEqual(chipOf(p), { tone: "bad", text: "Owes $132" });
  assert.deepEqual(told(p), ["Nov 5: $132 failed, then paid the same day", "Dec 3: $132 failed, then paid on Dec 5", "Dec 31: $132 failed: not enough funds", "Jan 2: GymMaster should try the card again"]);
  // Two days later the second try is behind them; and once it is paid they are cleared for that day
  assert.equal(storyOf({ ...p, today: "2027-01-03" }).at(-1)!.when, "Dec 31");
  const paid = { ...p, today: "2027-01-02", owes: null, payments: [...payments, { date: "2027-01-02", amount: 132 }] };
  assert.equal(chipOf(paid), null);
  assert.deepEqual(clearedOf(paid), { how: "paid", on: "2027-01-02" });
  assert.equal(clearedOf({ ...paid, counts: false }), null);
});

test("a later payment doesn't pay an older bill that is still open", () => {
  const p = person({ refusals: [refused("2026-12-03", 148)], payments: [{ date: "2026-12-31", amount: 148 }], charges: [line("2026-12-03", 148), line("2026-12-31", 148)], owes: owing(["2026-12-03", 148]) });
  assert.deepEqual(told(p), ["Dec 3: $148 failed: not enough funds"]);
  assert.deepEqual(chipOf(p), { tone: "bad", text: "Owes $148" });
});

test("a refused bill is paid on the day the whole of it was, also in two pieces or after something smaller", () => {
  const endOf = (payments: [string, number][], charges = [line("2026-11-04", 48)]) => runsOf([refused("2026-11-04", 48), refused("2026-11-06", 48)], payments.map(([date, amount]) => ({ date, amount })), charges, [])[0]!.end?.on;
  assert.equal(endOf([["2026-11-18", 30.86], ["2026-11-20", 48], ["2026-12-02", 48]]), "2026-11-20");
  assert.equal(endOf([["2026-11-08", 24], ["2026-11-12", 24], ["2026-12-02", 48]]), "2026-11-12");
  assert.equal(endOf([["2026-11-08", 20]]), "2026-11-08"); // less than the bill, and nothing is open any more
  assert.equal(endOf([["2026-12-02", 48]], [line("2026-11-04", 48), line("2026-11-10", -48)]), "2026-11-10"); // cancelled before the next one was paid
});

test("why somebody owes: the last refusal of what is unpaid, and none when that bill was never asked for", () => {
  const before = [refused("2026-12-03", 148, "card expired")];
  const paid = [{ date: "2026-12-05", amount: 148 }];
  const open = (refusals: Refusal[], unpaid: string) => openRefusal(runsOf(refusals, paid, [line("2026-12-03", 148), line(unpaid, 82.14)], owing([unpaid, 82.14]).charges));
  assert.equal(open(before, "2026-12-28"), null);
  assert.deepEqual(open([...before, refused("2026-12-28", 82.14), refused("2026-12-30", 82.14, "Your card was declined.")], "2026-12-28"), refused("2026-12-30", 82.14, "Your card was declined."));
});

test("off the list by paying: also on the day of the refusal, and a bill the card was never asked for", () => {
  const sameDay = person({ refusals: [refused("2026-12-31", 48)], payments: [{ date: "2026-12-31", amount: 48 }], charges: [line("2026-12-31", 48)] });
  assert.deepEqual(clearedOf(sameDay), { how: "paid", on: "2026-12-31" });
  assert.equal(clearedOf({ ...sameDay, plans: [plan({ firstPayment: "2026-12-31" })] }), null); // refused at the desk as they signed up, then paid
  const late = person({ payments: [{ date: "2026-12-03", amount: 148 }, { date: "2026-12-30", amount: 82.14 }], charges: [line("2026-12-03", 148), line("2026-12-28", 82.14)] });
  assert.deepEqual(clearedOf(late), { how: "paid", on: "2026-12-30" });
  assert.deepEqual(clearedOf({ ...late, payments: [late.payments[0]!, { date: "2026-12-31", amount: 112.14 }], charges: [...late.charges, line("2026-12-31", 30)] }), { how: "paid", on: "2026-12-31" }); // together with that day's own
  // Paid on the day it was billed, like a class the day after the plan: nothing was open
  assert.equal(clearedOf({ ...late, payments: [late.payments[0]!, { date: "2026-12-28", amount: 82.14 }, { date: "2026-12-29", amount: 15 }], charges: [...late.charges, line("2026-12-29", 15)] }), null);
});

test("off the list by a hold: from the day it began, when a bill was open then", () => {
  const hold = { from: "2026-12-28", to: "2027-01-15" };
  const unpaid = (on: string) => ({ charges: [line(on, 148)], owes: owing([on, 148]) });
  const tried = person({ hold, refusals: [refused("2026-12-20", 148)], ...unpaid("2026-12-20") });
  assert.deepEqual(clearedOf(tried), { how: "on hold", on: "2026-12-28" });
  // The hold was entered after the fact: they were on the list until the card said no again
  assert.deepEqual(clearedOf({ ...tried, refusals: [...tried.refusals, refused("2026-12-31", 148)] }), { how: "on hold", on: "2026-12-31" });
  assert.deepEqual(clearedOf(person({ hold, ...unpaid("2026-12-20") })), { how: "on hold", on: "2026-12-28" }); // never asked for
  assert.equal(clearedOf(person({ hold, ...unpaid("2026-12-29") })), null); // billed during the hold: never on the list
  // Cancelled or paid before the hold: that is how they came off it
  const cancelled = person({ hold, refusals: [refused("2026-12-03", 148)], charges: [line("2026-12-03", 148), line("2026-12-05", -148)] });
  assert.deepEqual(clearedOf(cancelled), { how: "bill cancelled", on: "2026-12-05" });
  assert.deepEqual(clearedOf({ ...cancelled, charges: [line("2026-12-03", 148)], payments: [{ date: "2026-12-06", amount: 148 }] }), { how: "paid", on: "2026-12-06" });
});

test("settled: part was paid, the rest credited, and it is told until the next bill went through", () => {
  const p = person({
    plans: [plan({ price: 148 })],
    refusals: [refused("2026-11-05", 100), refused("2026-12-08", 148), refused("2026-12-19", 30), refused("2026-12-21", 30), refused("2026-12-30", 175)],
    payments: [{ date: "2026-12-31", amount: 175 }],
    charges: [line("2026-11-05", 100), line("2026-12-31", -221), line("2027-01-28", 148)],
    offList: { on: "2026-12-31", reason: null },
  });
  assert.deepEqual(chipOf(p), { tone: "mute", text: "Settled Dec 31" });
  assert.deepEqual(told(p), ["Nov 5 to Dec 30: Card refused five times", "Dec 31: Paid $175, and the rest was forgiven", "Same day: Taken off the sales list", "Jan 28: Next charge, $148"]);
  assert.deepEqual(clearedOf(p), { how: "settled", on: "2026-12-31" });
  assert.equal(chipOf({ ...p, today: "2027-01-29", payments: [...p.payments, { date: "2027-01-28", amount: 148 }] }), null);
});

test("put on hold on the day the card was refused, and that bill was cancelled", () => {
  const p = person({
    plans: [plan({ price: 100, nextPayment: "2027-02-25" })],
    hold: { from: "2026-12-31", to: "2027-02-01" },
    refusals: [refused("2026-12-31", 100)],
    payments: [{ date: "2026-11-05", amount: 100 }, { date: "2026-12-03", amount: 100 }],
    charges: [line("2026-11-05", 100), line("2026-12-03", 100), line("2026-12-31", 100), line("2026-12-31", -100), line("2027-01-28", 100), line("2027-01-28", -17.86)],
  });
  assert.deepEqual(chipOf(p), { tone: "mute", text: "On hold to Feb 1" });
  assert.deepEqual(told(p), ["Dec 31: $100 failed: not enough funds", "Same day: Put on hold until Feb 1, and that day's bill was cancelled", "After Feb 1: $82.14 comes due and has to be charged by hand", "Feb 25: Next charge, $100"]);
  assert.deepEqual(clearedOf(p), { how: "on hold", on: "2026-12-31" });
});

test("on hold with something unpaid: when it counts again, and the bills that were cancelled before", () => {
  const p = person({
    plans: [plan({ price: 148 })],
    hold: { from: "2026-12-31", to: "2027-01-15" },
    refusals: [refused("2026-11-30", 148, "Your card number is incorrect."), refused("2026-12-03", 148, "Your card was declined."), refused("2026-12-05", 148, "Your card was declined."), refused("2026-12-31", 148, "Your card was declined.")],
    charges: [line("2026-11-05", 148), line("2026-11-30", -148), line("2026-12-03", 148), line("2026-12-05", -148), line("2026-12-31", 148), line("2026-12-31", -84.57)],
    owes: owing(["2026-12-31", 63.43]),
  });
  assert.deepEqual(chipOf(p), { tone: "mute", text: "On hold to Jan 15" });
  assert.deepEqual(told(p), [
    "Nov 30: $148 failed: wrong card number. The bill was cancelled the same day",
    "Dec 3 to Dec 5: Card refused twice: card declined. The bill was cancelled on Dec 5",
    "Dec 31: $148 failed: card declined",
    "Same day: Put on hold until Jan 15, and the bill was cut to $63.43",
    "Jan 16: Counts as owing if the $63.43 is still unpaid",
    "Jan 28: Next charge, $148",
  ]);
  assert.deepEqual(chipOf({ ...p, today: "2027-01-16" }), { tone: "bad", text: "Owes $63.43" });
});

test("a vacation credit without a refused card is no settlement", () => {
  const p = person({ charges: [line("2026-11-05", 148), line("2026-11-24", -47.57), line("2026-12-03", 148), line("2026-12-03", -47.57), line("2026-12-31", 148)], payments: [{ date: "2026-11-05", amount: 148 }, { date: "2026-12-14", amount: 52.86 }] });
  assert.equal(chipOf(p), null);
  assert.deepEqual(told(p), ["Since Nov 1: Every charge went through", "Nov 24: $47.57 credited"]);
  assert.deepEqual(clearedOf(p), { how: "paid", on: "2026-12-14" }); // what the credit had left open of December's bill
  // A single class that was taken off again says nothing about the plan
  assert.deepEqual(told({ ...p, charges: [line("2026-11-05", 148), { ...line("2026-12-10", -30), what: "Class: Strength Training" }] }), ["Since Nov 1: Every charge went through"]);
  // Nor is a bill that was paid twice and given back weeks after the card went through
  const back = person({ refusals: [refused("2026-11-30", 112)], payments: [{ date: "2026-12-03", amount: 112.27 }], charges: [line("2026-11-30", 112), line("2026-12-15", -112)] });
  assert.equal(chipOf(back), null);
  assert.deepEqual(told(back), ["Nov 30: $112 failed, then paid on Dec 3", "Dec 15: $112 credited"]);
});

test("the sign-up was never finished: the next bill is struck out, and the story says why", () => {
  const p = person({ plans: [plan({ price: 78, name: "Founders Open Gym", signupCompleted: false, nextPayment: "2027-01-21" })], payments: [{ date: "2026-11-27", amount: 48 }] });
  assert.deepEqual(chipOf(p), { tone: "warn", text: "Sign-up unfinished" });
  assert.deepEqual(nextChargeOf(p), { date: "2027-01-21", text: "Jan 21", note: "won't run" });
  assert.deepEqual(told(p), ["Nov 27: Last payment, $48", "Jan 21: The next bill won't run until the sign-up is finished"]);
  assert.deepEqual(told({ ...p, charges: [line("2026-11-26", -30)] }), told(p)); // a discount posted on a bill that never ran
  const paidFor = { ...p, paidBy: "Ada Example", payments: [], plans: [plan({ price: 100, signupCompleted: false })] };
  assert.deepEqual(told(paidFor), ["Every bill: Belongs on Ada Example's card", "Jan 28: The next bill of $100 won't run until the sign-up is finished"]);
  assert.deepEqual(told({ ...p, payments: [], plans: [plan({ signupCompleted: false, nextPayment: "2026-12-20" })] }), ["Until then: No bill runs until the sign-up is finished"]);
});

test("taken off by a founder: no flag, a chip that says so, and a warning while GymMaster still charges them", () => {
  const owes = owing(["2026-11-05", 48], ["2026-12-03", 48], ["2026-12-31", 48]);
  const lost = person({
    counts: false, owes, plans: [plan({ name: "Founders Open Gym", price: 78 })],
    refusals: [refused("2026-11-05", 48), refused("2026-11-06", 48), refused("2026-12-03", 96), refused("2026-12-31", 144)],
    charges: ["2026-11-05", "2026-12-03", "2026-12-31"].flatMap((d) => [line(d, 78), line(d, -30)]),
    cameOff: { how: "marked_lost", month: 11, year: 2026 }, offList: { on: "2026-12-30", reason: "leaving next month" },
  });
  assert.deepEqual(chipOf(lost), { tone: "mute", text: "Marked lost in November" });
  assert.deepEqual(nextChargeOf(lost), { date: "2027-01-28", text: "Jan 28", note: "still runs" });
  assert.deepEqual(told(lost), [
    "Nov 5 to Dec 31: Card refused four times: not enough funds, $144 still unpaid",
    "November: Marked lost when the month was finalized",
    'Dec 30: Taken off the sales list: "leaving next month"',
    "Jan 28: GymMaster charges again unless the plan is cancelled there", // $30 comes off every bill: what it will be isn't known
  ]);
  const leftOut = person({ counts: false, cameOff: { how: "left_out", month: 12, year: 2026 }, payments: [{ date: "2026-12-01", amount: 132 }, { date: "2026-12-29", amount: 132 }], plans: [plan({ nextPayment: "2027-01-26" })] });
  assert.equal(chipOf(leftOut)!.text, "Left out of December");
  const gone = person({ ...lost, offList: null, cameOff: { how: "lost", month: 12, year: 2026 } });
  assert.deepEqual([chipOf(gone)!.text, told(gone)[1]], ["Lost in December", "December: Counted as lost when the month was finalized"]);
  assert.deepEqual(told(leftOut), ["Since Dec 1: Every charge went through", "December: Left out when the month was finalized", "Jan 26: GymMaster charges $132 again unless the plan is cancelled there"]);
  assert.equal(chipOf(person({ counts: false, owes, offList: { on: "2026-12-30", reason: null } }))!.text, "Taken off Dec 30");
  assert.equal(chipOf(person({ counts: false, offList: { on: "2026-12-30", reason: null } })), null); // nothing to take them off for
});

test("billed and never asked for, paid in full, paid for by somebody, ended, still to start", () => {
  assert.deepEqual(told(person({ owes: owing(["2026-12-08", 30]), charges: [line("2026-12-08", 30)] })), ["Dec 8: $30 was billed and isn't paid"]);
  const prepaid = person({ plans: [plan({ name: "Prepaid Unlimited Classes - Buy 12 / Get 12 BOGO", price: 1776, cycle: null, nextPayment: null })], payments: [{ date: "2026-12-04", amount: 1776 }] });
  assert.deepEqual([told(prepaid), nextChargeOf(prepaid).text, chipOf(prepaid)], [["Dec 4: Paid $1,776 in full"], "Prepaid", null]);
  assert.deepEqual(told({ ...prepaid, payments: [] }), ["Before Nov 1: Paid in full"]);
  assert.deepEqual(told(person({ paidBy: "Ada Example", charges: [line("2026-12-31", 120), line("2026-12-31", -120)] })), ["Every bill: Goes on Ada Example's card, together with Ada's own"]);
  const ended = person({ plans: [], endedOn: "2026-12-14", payments: [{ date: "2026-11-14", amount: 74 }] });
  assert.deepEqual([told(ended), nextChargeOf(ended).text, chipOf(ended)!.text], [["Since Nov 1: Every charge went through", "Dec 14: Plan ended"], "None", "Plan ended Dec 14"]);
  assert.deepEqual(told(person({ plans: [plan({ started: false, startDate: "2027-02-01", nextPayment: "2027-02-01" })], payments: [{ date: "2026-12-16", amount: 48 }] })), ["Since Dec 16: Every charge went through", "Feb 1: The plan starts"]);
  assert.deepEqual(told(person()), ["Jan 28: First charge, $132"]);
  assert.deepEqual(told(person({ plans: [] })), ["So far: No charge"]);
});

test("the next charge: after today's bill it is a cycle later, and the earliest of two plans", () => {
  const next = (plans: BillingPlan[], charges = [line(TODAY, 74)]) => nextChargeOf({ plans, charges, cameOff: null, today: TODAY }).text;
  assert.equal(next([plan({ nextPayment: TODAY, cycle: "14 days" })]), "Jan 15");
  assert.equal(next([plan({ nextPayment: TODAY, cycle: "1 mon" })]), "Feb 1");
  assert.equal(next([plan({ nextPayment: TODAY })], []), "Jan 1"); // not billed yet
  assert.equal(next([plan({ nextPayment: "2027-01-28" }), plan({ nextPayment: "2027-01-07" })]), "Jan 7");
  assert.equal(next([plan({ nextPayment: "2027-01-28" }), plan({ nextPayment: "2027-01-07", signupCompleted: false })]), "Jan 28");
});

test("the plan and its price under the name", () => {
  const names: [string, string][] = [
    ["Founders Special - Unlimited Classes", "Unlimited Classes"],
    ["Founders Special - Unlimited Classes Bi Weelkly", "Unlimited Classes"],
    ["Founders Special - Unlimited Classes (Weekly Payments)", "Unlimited Classes"],
    ["Founders Unlimited Classes - January Start", "Unlimited Classes"],
    ["Founders Open Gym", "Open Gym"],
    ["12mo - Limited Classes", "Limited Classes, 12 months"],
    ["03mo - Unlimited Classes ", "Unlimited Classes, 3 months"],
    ["M2M - Unlimited Classes  ", "Unlimited Classes, month to month"],
    ["Prepaid Unlimited Classes - Buy 12 / Get 12 BOGO", "Prepaid Unlimited, 12 + 12 months"],
    ["Prepaid Group Classes - Limited 6mo (26 weeks)", "Prepaid Limited, 6 months"],
    ["Prepaid Open Gym Unlimited - 12mo (52 Weeks)", "Prepaid Open Gym Unlimited, 12 months"],
    ["Open Gym - 06mo (26 Weeks) - Limited", "Open Gym Limited, 6 months"],
    ["Open Gym - 00 M2M Unlimited", "Open Gym Unlimited, month to month"],
    ["Open Gym - M2M 8x/mo ", "Open Gym 8x/mo, month to month"],
    ["One on One - 08 Sessions ", "One on One 08 Sessions"],
    ["Ambassador Program", "Ambassador Program"],
  ];
  for (const [full, short] of names) assert.equal(shortPlan(full), short);
  assert.deepEqual(["28 days", "14 days", "7 days", "1 mon", "3 mon", "0 days", null].map(everyOf), ["28 days", "2 weeks", "week", "month", "3 months", null, null]);
  const nobody = { paidBy: null, paysFor: [] };
  assert.equal(helperOf({ plans: [plan()], ...nobody }), "Unlimited Classes · $132 / 28 days");
  assert.equal(helperOf({ plans: [plan({ name: "Open Gym - Family Add-On", price: 0 }), plan()], ...nobody, paidBy: "Ada Example" }), "Unlimited Classes · $132 / 28 days, on Ada's card");
  assert.equal(helperOf({ plans: [plan({ price: 120 })], ...nobody, paysFor: ["Bo Example"] }), "Unlimited Classes · $120 / 28 days, also pays for Bo");
  assert.equal(helperOf({ plans: [plan({ name: "Prepaid Unlimited Classes - Buy 12 / Get 12 BOGO", price: 1776, cycle: null })], ...nobody }), "Prepaid Unlimited, 12 + 12 months · $1,776, paid in full");
  assert.equal(helperOf({ plans: [], ...nobody }), "No plan");
});

test("the reasons, in a few words", () => {
  const said: [string | null, string][] = [
    ["Your card has insufficient funds. Use a different payment method to complete this purchase.", "not enough funds"],
    ["Your card number is incorrect.", "wrong card number"],
    ["incorrect card number", "wrong card number"],
    ["Your card's balance, credit limit, or transaction amount limit was exceeded. Contact your card issuer.", "over the card's limit"],
    ["Your card does not support this type of purchase.", "card can't be used for this"],
    ["card expired", "card expired"],
    ["Your card was declined.", "card declined"],
    [null, "card declined"],
  ];
  for (const [long, short] of said) assert.equal(whyRefused(long), short);
});

test("what was paid, day by day: refunds are left out, and the card is right when it took more", () => {
  const row = (date: string, amount: number, details = "Promos") => ({ date, amount, details });
  assert.deepEqual(paidByDay([row("2026-12-31", 116.67, "Refunded"), row("2026-12-31", 58.33), row("2026-12-31", -179.33), row("2026-12-03", 47.57), row("2026-12-03", 100.43), row("2026-12-15", -112, "Payment Refund (Dec 10)")], new Map([["2026-12-31", 175], ["2026-12-20", 60]])), [
    { date: "2026-12-03", amount: 148 },
    { date: "2026-12-31", amount: 175 },
  ]);
});
