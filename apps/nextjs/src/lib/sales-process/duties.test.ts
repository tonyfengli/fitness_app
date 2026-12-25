import assert from "node:assert/strict";
import { test } from "node:test";

import type { LeadRow } from "../lead-record/store";
import type { Kind } from "./duties";
import { dutiesOf, firstTry } from "./duties";
import { nowIn } from "./half-days";
import { at, call, lead, them, us, visit } from "./test-leads";

/** "new 12-21 AM missed" for each */
function said(l: LeadRow, now: string, kind?: Kind): string[] {
  const when = new Date(at(now));
  return dutiesOf(l, when, nowIn(when.getTime()))
    .filter((d) => !kind || d.kind === kind)
    .map((d) => `${d.kind} ${d.due.day.slice(5)} ${d.due.half === "morning" ? "AM" : "PM"} ${d.status}`);
}

test("someone new: twice a day on their first three working days, and what was done about it", () => {
  const l = lead("12-14 08:00", { touches: [call("12-14 09:10"), us("12-14 13:00"), call("12-15 13:00")] });
  assert.deepEqual(said(l, "12-20 12:00"), ["new 12-14 AM done", "new 12-14 PM written", "new 12-15 AM missed", "new 12-15 PM done", "new 12-16 AM missed", "new 12-16 PM missed"]);
  assert.deepEqual(said(lead("12-14 08:00"), "12-15 10:00"), ["new 12-14 AM missed", "new 12-14 PM missed", "new 12-15 AM open"]);
});

test("someone new late in the day, at a weekend or before a holiday starts on the next working half-day", () => {
  assert.deepEqual(said(lead("12-14 11:20"), "12-17 09:00"), ["new 12-14 PM missed", "new 12-15 AM missed", "new 12-15 PM missed", "new 12-16 AM missed", "new 12-16 PM missed"], "their first day has only an afternoon");
  assert.equal(said(lead("12-19 08:00"), "12-24 12:00")[0], "new 12-21 AM missed");
  const eve = lead("12-23 09:00");
  assert.deepEqual(said(eve, "12-30 09:00"), ["new 12-23 AM missed", "new 12-23 PM missed", "new 12-28 AM missed", "new 12-28 PM missed", "new 12-29 AM missed", "new 12-29 PM missed"], "Christmas and the weekend aren't among the three days");
  assert.deepEqual(said(lead("12-14 11:20", { touches: [call("12-14 11:30")] }), "12-14 13:00"), ["new 12-14 AM done", "new 12-14 PM open"], "called within minutes: that counts, and the afternoon's call is still due");
  assert.deepEqual(said(lead("12-14 17:00", { touches: [call("12-14 17:05", true)] }), "12-16 13:00"), ["new 12-14 PM done"], "and they picked up");
  assert.deepEqual(said(lead("12-19 10:00", { touches: [call("12-19 10:05")] }), "12-21 09:00"), ["new 12-21 AM open"], "nobody is asked to call on a Saturday");
});

test("the calls stop once they are in touch, booked, came or joined, and nothing is held against a half-day that ended that way", () => {
  const until = (over: Parameters<typeof lead>[1]) => said(lead("12-14 08:00", over), "12-20 12:00", "new");
  assert.deepEqual(until({ touches: [them("12-15 10:00")] }), ["new 12-14 AM missed", "new 12-14 PM missed"], "wrote on the second morning, before anyone called");
  assert.deepEqual(until({ touches: [call("12-15 09:30", true)] }), ["new 12-14 AM missed", "new 12-14 PM missed", "new 12-15 AM done"], "picked up");
  assert.deepEqual(until({ touches: [them("12-14 14:00", "call")] }), ["new 12-14 AM missed"], "rang us, picked up or not");
  assert.deepEqual(until({ visits: [visit("12-16 17:00", "came", { bookedAt: at("12-14 09:00") })] }), [], "booked online that morning");
  assert.deepEqual(until({ visits: [visit("12-16 17:00", "came")] }), [], "GymMaster doesn't say when: the benefit of the doubt");
  assert.deepEqual(until({ joinedOn: "2026-12-15" }), ["new 12-14 AM missed", "new 12-14 PM missed"], "nobody knows at what hour: the day they joined isn't held against anyone");
  assert.deepEqual(until({ joinedOn: "2026-12-15", touches: [call("12-15 09:30")] }), ["new 12-14 AM missed", "new 12-14 PM missed", "new 12-15 AM done"], "but a call made that day was made");
  assert.deepEqual(until({ touches: [them("12-14 09:00", "text", { asks: "no", refused: true })] }), [], "said no");
});

test("a call after they had been in touch is an answer, not the call to somebody new", () => {
  const first = (...touches: LeadRowTouches) => said(lead("12-14 08:00", { touches }), "12-14 13:00");
  assert.deepEqual(first(them("12-14 09:00"), call("12-14 09:30")), ["answer 12-14 AM done"]);
  assert.deepEqual(first(call("12-14 09:30"), them("12-14 09:40"), us("12-14 09:50")), ["new 12-14 AM done", "answer 12-14 AM done"], "the call came first, and they wrote back");
  assert.deepEqual(first(us("12-14 09:30"), them("12-14 09:40"), us("12-14 09:50")), ["answer 12-14 AM done"], "a text got them to write: no call was needed any more");
  assert.deepEqual(first(call("12-14 09:30", true)), ["new 12-14 AM done"], "and they picked up");
});

test("what somebody new got in their first half-day, before they were in touch themselves", () => {
  const got = (over: Parameters<typeof lead>[1], now = "12-20 12:00") => firstTry(lead("12-14 08:00", over), Date.parse(at(now)));
  assert.equal(got({ touches: [call("12-14 09:00", true)] }), "called");
  assert.equal(got({ touches: [us("12-14 08:30"), call("12-14 09:00")] }), "called");
  assert.equal(got({ touches: [us("12-14 09:00"), them("12-14 09:10"), call("12-14 09:20")] }), "written", "the call came after they had written back");
  assert.equal(got({ touches: [them("12-14 09:00"), call("12-14 09:10")] }), null, "they were first");
  assert.equal(got({ joinedOn: "2026-12-14" }), null);
  assert.equal(got({ touches: [call("12-14 13:00")] }), "nothing", "that was in the afternoon");
  assert.equal(got({}, "12-14 11:00"), null, "not over yet");
  for (const over of [{ loaded: true }, { log: { canCall: false } }, { optedOut: true }]) assert.equal(got(over), null);
});

test("nobody is called who can't or shouldn't be", () => {
  for (const over of [{ loaded: true }, { log: { canCall: false } }, { optedOut: true }]) assert.deepEqual(said(lead("12-14 08:00", over), "12-20 12:00"), []);
  // Opted out by writing "stop" on the second day: the first day still counted
  assert.deepEqual(said(lead("12-14 08:00", { optedOut: true, touches: [them("12-15 08:30", "text", { asks: "no", refused: true })] }), "12-20 12:00"), ["new 12-14 AM missed", "new 12-14 PM missed"]);
});

test("an answer is due in the half-day someone wrote or rang, or the next when it was late", () => {
  const answered = (...touches: LeadRowTouches) => said(lead("12-01 08:00", { touches }), "12-20 12:00", "answer");
  assert.deepEqual(answered(them("12-14 09:00"), us("12-14 11:59")), ["answer 12-14 AM done"]);
  assert.deepEqual(answered(them("12-14 09:00"), us("12-14 12:01")), ["answer 12-14 AM late"]);
  assert.deepEqual(answered(them("12-14 11:30"), us("12-14 15:00")), ["answer 12-14 PM done"]);
  assert.deepEqual(answered(them("12-18 19:00"), us("12-21 08:00")), ["answer 12-21 AM done"], "Friday evening: Monday morning is in time");
  assert.deepEqual(answered(them("12-14 09:00", "call")), ["answer 12-14 AM missed"], "nobody rang back");
  assert.deepEqual(answered(them("12-14 09:00"), them("12-14 09:05", "text"), them("12-15 13:00")), ["answer 12-14 AM missed"], "asking again doesn't make it two");
  assert.deepEqual(answered(them("12-14 09:00"), them("12-14 10:00", "call", { spoke: true, asks: "no" })), ["answer 12-14 AM done"], "they rang again and we spoke");
});

test("a chat back and forth is one answer a half-day, in time only when all of it was", () => {
  const touches = [them("12-14 09:00"), us("12-14 09:02"), them("12-14 09:05"), us("12-14 09:06"), them("12-14 09:30"), us("12-14 14:00")];
  assert.deepEqual(said(lead("12-01 08:00", { touches }), "12-20 12:00", "answer"), ["answer 12-14 AM late"]);
  assert.deepEqual(said(lead("12-01 08:00", { touches: touches.slice(0, 4) }), "12-20 12:00", "answer"), ["answer 12-14 AM done"]);
});

test("a thanks, a maybe or a no asks for no answer, and coming in or joining settles it", () => {
  const answers = (over: Parameters<typeof lead>[1]) => said(lead("12-01 08:00", over), "12-20 12:00", "answer");
  assert.deepEqual(answers({ touches: [them("12-14 09:00", "text", { asks: "no" })] }), []);
  assert.deepEqual(answers({ touches: [them("12-14 09:00", "text", { asks: "maybe" })] }), [], "on the list to read, not in the score");
  assert.deepEqual(answers({ touches: [them("12-14 09:00"), them("12-14 10:00", "text", { asks: "no", refused: true })] }), []);
  assert.deepEqual(answers({ touches: [them("12-14 09:00")], visits: [visit("12-14 11:00", "came")] }), ["answer 12-14 AM done"], "we talked when they came");
  assert.deepEqual(answers({ touches: [them("12-14 09:00")], joinedOn: "2026-12-15" }), []);
  assert.deepEqual(answers({ loaded: true, touches: [them("12-14 09:00")] }), ["answer 12-14 AM missed"], "someone from the old list who writes counts like anyone");
  assert.deepEqual(answers({ optedOut: true, touches: [them("12-14 09:00")] }), [], "they can't be written to");
  assert.deepEqual(answers({ optedOut: true, touches: [them("12-14 09:00", "call")] }), ["answer 12-14 AM missed"], "but whoever rings can be rung");
});

test("after a visit: a call the next working morning, whether they came or not", () => {
  const after = (over: Parameters<typeof lead>[1], now = "12-20 12:00") => said(lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" })], ...over }), now, "visit");
  for (const result of ["came", "missed", "cancelled", "unmarked"] as const) assert.deepEqual(after({ visits: [visit("12-14 18:00", result)] }), ["visit 12-15 AM missed"], result);
  assert.deepEqual(after({ visits: [visit("12-14 06:00", "came")] }), ["visit 12-14 AM missed"], "an early class is called the same morning");
  assert.deepEqual(after({ visits: [visit("12-14 18:00", "ahead")] }, "12-14 12:00"), []);
  assert.deepEqual(after({ visits: [visit("12-14 18:00", "came")] }, "12-15 08:00"), ["visit 12-15 AM open"]);
  const did = (...touches: LeadRowTouches) => said(lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" }), ...touches], visits: [visit("12-14 18:00", "came")] }), "12-20 12:00", "visit");
  assert.deepEqual(did(call("12-15 09:30")), ["visit 12-15 AM done"]);
  assert.deepEqual(did(call("12-14 20:00")), ["visit 12-15 AM done"], "called the same evening");
  assert.deepEqual(did(us("12-15 09:30"), call("12-15 14:00")), ["visit 12-15 AM late"]);
  assert.deepEqual(did(us("12-15 09:30")), ["visit 12-15 AM written"]);
  assert.deepEqual(did(call("12-14 17:00")), ["visit 12-15 AM missed"], "a call before it isn't about it");
});

test("a visit called off is called about when it was called off", () => {
  const off = (settled: string, now: string) => said(lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" })], visits: [visit("12-16 18:00", "cancelled", { settledAt: at(settled) })] }), now, "visit");
  assert.deepEqual(off("12-14 10:00", "12-14 13:00"), [], "that call is made in the morning: tomorrow");
  assert.deepEqual(off("12-14 10:00", "12-15 09:00"), ["visit 12-15 AM open"]);
  assert.deepEqual(off("12-14 07:00", "12-14 09:00"), ["visit 12-14 AM open"], "before the calls of that morning");
  assert.deepEqual(off("12-20 10:00", "12-18 13:00"), ["visit 12-17 AM missed"], "written down later: it was over by then");
});

test("a call that was made counts, whatever it led to", () => {
  const after = (over: Parameters<typeof lead>[1]) => said(lead("12-01 08:00", { ...over, touches: [them("12-01 08:01", "text", { asks: "no" }), ...(over?.touches ?? [])] }), "12-24 12:00", "visit");
  const came = visit("12-14 18:00", "came");
  assert.deepEqual(after({ visits: [came], touches: [call("12-15 09:30", true)], joinedOn: "2026-12-15" }), ["visit 12-15 AM done"], "they signed up on the phone");
  assert.deepEqual(after({ visits: [came, visit("12-17 18:00", "came", { bookedAt: at("12-15 09:35") })], touches: [call("12-15 09:30", true), call("12-18 09:00")] }), ["visit 12-15 AM done", "visit 12-18 AM done"], "they booked the next one");
  assert.deepEqual(after({ visits: [came], touches: [call("12-15 09:30", true), them("12-15 09:50", "text", { asks: "no", refused: true })] }), ["visit 12-15 AM done"], "they said no");
  // Somebody who isn't there is rung while the class is on, before anyone marks it
  for (const result of ["missed", "unmarked"] as const) assert.deepEqual(after({ visits: [visit("12-14 17:00", result, { settledAt: at("12-14 20:00") })], touches: [call("12-14 17:15")] }), ["visit 12-15 AM done"], result);
  assert.deepEqual(after({ visits: [came], touches: [call("12-22 09:00")] }), ["visit 12-15 AM missed"], "a week later it isn't about that visit any more");
});

test("two visits to call about in one morning are one call, about the one they came to", () => {
  const l = lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" })], visits: [visit("12-14 17:00", "missed"), visit("12-14 18:00", "came"), visit("12-14 19:00", "cancelled", { settledAt: at("12-14 16:00") })] });
  const due = dutiesOf(l, new Date(at("12-15 13:00")), nowIn(Date.parse(at("12-15 13:00")))).filter((d) => d.kind === "visit");
  assert.deepEqual(due.map((d) => [d.due.day, d.visit!.result]), [["2026-12-15", "came"]]);
  const other = lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" })], visits: [visit("12-14 16:00", "came"), visit("12-14 18:00", "missed")] });
  assert.deepEqual(dutiesOf(other, new Date(at("12-15 13:00")), nowIn(Date.parse(at("12-15 13:00")))).map((d) => [d.due.day, d.visit?.result]), [["2026-12-15", "came"]], "also when they had booked a second one and didn't stay for it");
  const weekend = lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" })], visits: [visit("12-18 18:00", "missed"), visit("12-19 09:00", "missed")] });
  assert.deepEqual(said(weekend, "12-22 12:00", "visit"), ["visit 12-21 AM missed"], "Friday evening's and Saturday's: Monday morning");
});

test("the next visit is as good as a call only while it is on", () => {
  const after = (...visits: ReturnType<typeof visit>[]) => said(lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" })], visits }), "12-18 12:00", "visit");
  const missed = visit("12-14 18:00", "missed");
  assert.deepEqual(after(missed, visit("12-23 18:00", "ahead", { bookedAt: at("12-14 21:00") })), []);
  assert.deepEqual(after(missed, visit("12-23 18:00", "cancelled", { bookedAt: at("12-14 21:00"), settledAt: at("12-17 08:00") })), ["visit 12-17 AM missed"], "it was on when that call was due, and off again two days later");
  assert.deepEqual(after(missed, visit("12-23 18:00", "cancelled", { bookedAt: at("12-14 21:00"), settledAt: at("12-15 08:00") })), ["visit 12-15 AM missed"], "off again before the call was due: one call for both");
  assert.deepEqual(after(missed, visit("12-23 18:00", "cancelled", { bookedAt: at("12-14 21:00"), settledAt: at("12-15 10:00") })), ["visit 12-15 AM missed", "visit 12-16 AM missed"], "off again that morning, while calls were made");
  assert.deepEqual(after(visit("12-14 06:00", "missed"), visit("12-14 08:00", "came")), ["visit 12-15 AM missed"], "missed the 6 AM and came at 8: nobody calls about the 6 AM");
  assert.deepEqual(after(missed, visit("12-23 18:00", "ahead", { bookedAt: at("12-16 09:00") })), ["visit 12-15 AM missed"], "booked a day after the call was due");
  assert.deepEqual(after(visit("12-14 17:00", "missed"), visit("12-14 18:00", "came")), ["visit 12-15 AM missed"], "the same evening: there is still that one to call about");
});

test("a class called off, and nobody knows when: no miss for the morning it may still have been on", () => {
  const off = visit("12-16 18:00", "cancelled");
  const after = (now: string, ...touches: LeadRowTouches) => said(lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" }), ...touches], visits: [visit("12-14 18:00", "came"), off] }), now, "visit");
  assert.deepEqual(after("12-15 09:00"), ["visit 12-15 AM open"], "it is known to be off by now: they are called");
  assert.deepEqual(after("12-15 13:00"), []);
  assert.deepEqual(after("12-18 12:00"), ["visit 12-17 AM missed"], "about the one called off, once its time is over");
  assert.deepEqual(after("12-18 12:00", call("12-15 09:30")), ["visit 12-15 AM done", "visit 12-17 AM missed"], "a call that was made counts");
  assert.deepEqual(said(lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" })], visits: [visit("12-14 18:00", "came"), { ...off, bookedAt: at("12-15 14:00") }] }), "12-15 15:00", "visit"), ["visit 12-15 AM missed"], "booked after that morning");
});

test("a no ends the calls about visits, until they come to one", () => {
  const no = them("12-10 09:00", "text", { asks: "no", refused: true });
  const after = (touches: LeadRowTouches, ...visits: ReturnType<typeof visit>[]) => said(lead("12-01 08:00", { touches, visits }), "12-18 12:00", "visit");
  for (const result of ["missed", "cancelled", "unmarked"] as const) assert.deepEqual(after([no], visit("12-14 18:00", result)), [], result);
  assert.deepEqual(after([no], visit("12-14 18:00", "came")), ["visit 12-15 AM missed"]);
  assert.deepEqual(after([no, them("12-11 09:00"), us("12-11 09:05")], visit("12-14 18:00", "missed")), ["visit 12-15 AM missed"], "they had asked for something since");
});

test("no call after a visit for who joined, said no or comes again; an Instagram lead can be written to", () => {
  const after = (over: Parameters<typeof lead>[1]) => said(lead("12-01 08:00", { ...over, touches: [them("12-01 08:01", "text", { asks: "no" }), ...(over?.touches ?? [])] }), "12-20 12:00", "visit");
  const came = visit("12-14 18:00", "came");
  assert.deepEqual(after({ visits: [came], joinedOn: "2026-12-14" }), []);
  assert.deepEqual(after({ visits: [came], joinedOn: "2026-12-15" }), [], "joined on the morning of the call");
  assert.deepEqual(after({ visits: [came], joinedOn: "2026-12-18" }), ["visit 12-15 AM missed"]);
  assert.deepEqual(after({ visits: [came], touches: [them("12-14 21:00", "text", { asks: "no", refused: true })] }), []);
  assert.deepEqual(after({ visits: [came, visit("12-17 18:00", "came", { bookedAt: at("12-14 19:10") })] }), ["visit 12-18 AM missed"], "booked the next one there: only the last one");
  assert.deepEqual(after({ visits: [came, visit("12-17 18:00", "came", { bookedAt: at("12-16 10:00") })] }), ["visit 12-15 AM missed", "visit 12-18 AM missed"]);
  assert.deepEqual(after({ visits: [visit("12-14 17:00", "cancelled"), visit("12-14 18:00", "came")] }), ["visit 12-15 AM missed"], "one visit a day: the 5 PM they gave up for the 6 PM isn't another");
  assert.deepEqual(after({ log: { canCall: false }, visits: [came], touches: [us("12-15 09:30", "Instagram")] }), ["visit 12-15 AM done"]);
  assert.deepEqual(after({ optedOut: true, visits: [came] }), []);
});

test("a row saved before these rules has nothing due, and breaks nothing", () => {
  const old = { ...lead("12-14 08:00"), log: { conversationId: "c", theirMessages: 1 } };
  assert.deepEqual(said(old, "12-20 12:00"), []);
});

type LeadRowTouches = NonNullable<NonNullable<Parameters<typeof lead>[1]>["touches"]>;
