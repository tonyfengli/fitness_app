/**
 * What counts as a change between two days (no network). Everybody here is invented.
 *   npx tsx --test --tsconfig tsconfig.json src/lib/daily-record/changes.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { PaymentRow } from "~/app/save-calls/types";
import type { MemberStanding } from "../at-risk";
import type { MemberDay, RecordedDay } from "./changes";
import { changesBetween, memberDays } from "./changes";

const member = (over: Partial<MemberDay> = {}): MemberDay => ({
  memberId: "1", name: "Robin Vale", plan: "Unlimited Classes", planPrice: "$148/mo", nextCharge: "2027-01-05", owed: 0, cardStatus: "ok", signupIncomplete: false,
  monthlyRevenue: 148, lastClass: "2026-12-20", daysGone: 2, atRisk: false, pt: false, excluded: false, ...over,
});
/** Days one after the other, each with its members */
const days = (...list: MemberDay[][]): RecordedDay[] => list.map((members, i) => ({ day: `2026-12-${20 + i}`, members: new Map(members.map((m) => [m.memberId, m])) }));
const told = (list: RecordedDay[]) => changesBetween(list).map((c) => [c.kind, c.day, c.detail]);

test("nothing changed, or nothing to compare with", () => {
  assert.deepEqual(told(days([member()], [member({ lastClass: "2026-12-21", daysGone: 1 })])), [], "coming to class is no change");
  assert.deepEqual(told(days([member()])), []);
  assert.deepEqual(told([]), []);
});

test("joined and left, on the day it happened", () => {
  const other = member({ memberId: "2", name: "Kim Lane" });
  assert.deepEqual(told(days([member()], [member()], [member(), other], [member(), other])), [["joined", "2026-12-22", "Unlimited Classes, $148/mo"]]);
  assert.deepEqual(told(days([member(), other], [member()], [member()])), [["left", "2026-12-21", "had Unlimited Classes, $148/mo"]]);
  assert.deepEqual(told(days([member({ atRisk: true, daysGone: 31 })], [])), [["left", "2026-12-21", "had Unlimited Classes, $148/mo; was on the at-risk list, 31 days gone"]]);
});

test("a price, plan, balance, card and sign-up that changed, with the day and both values", () => {
  const one = (a: Partial<MemberDay>, b: Partial<MemberDay>) => told(days([member(a)], [member(a)], [member(b)], [member(b)]));
  assert.deepEqual(one({}, { planPrice: "$128/mo" }), [["price", "2026-12-22", "$148/mo → $128/mo"]]);
  assert.deepEqual(one({}, { plan: "Open Gym" }), [["plan", "2026-12-22", "Unlimited Classes → Open Gym"]]);
  assert.deepEqual(one({}, { owed: 96 }), [["owed", "2026-12-22", "owes $96.00"]]);
  assert.deepEqual(one({ owed: 96 }, { owed: 40.5 }), [["owed", "2026-12-22", "owes $40.50, was $96.00"]]);
  assert.deepEqual(one({ owed: 96 }, {}), [["owed", "2026-12-22", "paid up, owed $96.00"]]);
  assert.deepEqual(one({}, { owed: -35 }), [["owed", "2026-12-22", "$35.00 in credit"]]);
  assert.deepEqual(one({ owed: -35 }, {}), [["owed", "2026-12-22", "paid up, had $35.00 in credit"]]);
  assert.deepEqual(one({ owed: 96 }, { owed: -35 }), [["owed", "2026-12-22", "$35.00 in credit, owed $96.00"]]);
  assert.deepEqual(one({}, { cardStatus: "none" }), [["card", "2026-12-22", "a working card → no card"]]);
  assert.deepEqual(one({}, { signupIncomplete: true }), [["signup", "2026-12-22", "not finished: no card is charged until it is"]]);
});

test("a day that couldn't tell is no change, and doesn't move the day of one", () => {
  const unknown = member({ cardStatus: null, planPrice: null, signupIncomplete: null });
  assert.deepEqual(told(days([member()], [unknown])), []);
  assert.deepEqual(told(days([unknown], [member({ cardStatus: "none" })])), []);
  assert.deepEqual(told(days([member()], [member({ cardStatus: "none" })], [unknown], [member({ cardStatus: "none" })])), [["card", "2026-12-21", "a working card → no card"]]);
  assert.deepEqual(told(days([member({ signupIncomplete: true })], [unknown])), [], "a sign-up nobody could read isn't finished");
});

test("a change is told when the first or the last day couldn't be read", () => {
  const [unknown, dearer] = [member({ planPrice: null }), member({ planPrice: "$168/mo" })];
  const raised = [["price", "2026-12-22", "$148/mo → $168/mo"]];
  assert.deepEqual(told(days([member()], [member()], [dearer], [unknown])), raised);
  assert.deepEqual(told(days([unknown], [member()], [dearer], [dearer])), raised);
});

test("what came and went again in between is no change", () => {
  assert.deepEqual(told(days([member()], [], [member()])), [], "a member missing from one bad day didn't leave and join");
  assert.deepEqual(told(days([member()], [member({ planPrice: "$1/mo" })], [member()])), []);
});

test("the next charge moves on by itself once its day has come; before that, somebody moved it", () => {
  assert.deepEqual(told(days([member({ nextCharge: "2026-12-21" })], [member({ nextCharge: "2027-01-21" })])), []);
  assert.deepEqual(told(days([member({ nextCharge: "2027-01-05" })], [member({ nextCharge: "2027-02-05" })])), [["next_charge", "2026-12-21", "2027-01-05 → 2027-02-05"]]);
  assert.deepEqual(told(days([member({ nextCharge: null })], [member()])), []);
  const [due, later] = [member({ nextCharge: "2026-12-22" }), member({ nextCharge: "2027-01-05" })];
  const moved = [["next_charge", "2026-12-21", "2026-12-22 → 2027-01-05"]];
  assert.deepEqual(told(days([due], [later])), moved);
  assert.deepEqual(told(days([due], [later], [later], [later])), moved, "still told once the old date has passed");
  assert.deepEqual(told(days([due], [member({ nextCharge: null })], [later])), [], "on the day itself nobody can tell a move from a charge that went through");
});

test("on and off the at-risk list, and what took them off", () => {
  const gone = member({ atRisk: true, daysGone: 14, lastClass: "2026-12-07" });
  assert.deepEqual(told(days([member({ lastClass: "2026-12-07" })], [gone])), [["at_risk_on", "2026-12-21", "now 14 days gone, last class 2026-12-07"]]);
  assert.deepEqual(told(days([gone], [member({ lastClass: "2026-12-21" })])), [["at_risk_off", "2026-12-21", "class on 2026-12-21"]]);
  assert.deepEqual(told(days([gone], [{ ...gone, atRisk: false, excluded: true }])), [["at_risk_off", "2026-12-21", "taken off by a founder"]]);
  assert.deepEqual(told(days([gone], [{ ...gone, atRisk: false, pt: true }])), [["at_risk_off", "2026-12-21", "a PT client now"]]);
  assert.deepEqual(told(days([gone], [member({ lastClass: "2026-12-21" })], [member({ lastClass: "2026-12-22" })])), [["at_risk_off", "2026-12-21", "class on 2026-12-21"]], "the class that brought them back, not the latest");
  assert.deepEqual(told(days([member({ lastClass: "2026-12-07" })], [gone], [{ ...gone, daysGone: 15 }])), [["at_risk_on", "2026-12-21", "now 15 days gone, last class 2026-12-07"]]);
});

test("a day's row joins the billing list and the at-risk count; someone on only one of them waits an hour", () => {
  const billing = (memberId: string, over: Partial<PaymentRow> = {}) => ({ memberId, name: "Robin Vale", plan: "Unlimited Classes", planPrice: null, nextCharge: "2027-01-05T00:00:00", owed: 0, cardStatus: "ok", ...over }) as PaymentRow;
  const standing = (memberId: string): [string, MemberStanding] => [memberId, { memberId, name: "Robin Vale", daysGone: 3, lastAttendance: "2026-12-20", monthlyRevenue: 148, atRisk: false, excluded: false, pt: false }];
  const rows = memberDays([billing("1"), billing("2", { nextCharge: "", plan: "", cardStatus: "unknown", signupIncomplete: false, plansUnread: true })], new Map([standing("1"), standing("2"), standing("3")]));
  assert.deepEqual(rows.map((r) => [r.memberId, r.nextCharge, r.plan, r.cardStatus, r.signupIncomplete, r.lastClass]), [["1", "2027-01-05", "Unlimited Classes", "ok", false, "2026-12-20"], ["2", null, null, null, null, "2026-12-20"]], "what couldn't be read is empty, never \"no\"");
  assert.deepEqual(memberDays([billing("9")], new Map([standing("1")])), []);
});
