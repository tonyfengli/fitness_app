import assert from "node:assert/strict";
import { test } from "node:test";

import type { LeadRow } from "../lead-record/store";
import { SECOND_CONTACT, UNKNOWN_CALLER } from "../lead-record/facts";
import { callList, SPOTS } from "./call-list";
import { dutiesOf } from "./duties";
import { isSame, next, nowIn } from "./half-days";
import { at, call, lead, them, us, visit } from "./test-leads";

const listed = (leads: LeadRow[], now: string, half?: "morning" | "afternoon") => {
  const when = new Date(at(now));
  return callList(leads, when, half ? next(half, when.getTime()) : nowIn(when.getTime()));
};
const spots = (leads: LeadRow[], now: string, half?: "morning" | "afternoon") => listed(leads, now, half).people.map((p) => `${p.name}: ${p.spot}`);
const quiet = them("12-01 08:01", "text", { asks: "no" }); // in touch long ago, nothing open

test("the founders' order, everyone once at the first spot that fits, with the other reasons kept", () => {
  assert.deepEqual(Object.keys(SPOTS), ["day1", "day2", "day3", "visit", "awaiting", "human", "waiting", "new", "not_reached", "starred", "task"]);
  const leads = [
    lead("12-01 08:00", { name: "Task", touches: [quiet], log: { tasks: [{ id: "t", due: at("12-21 17:00") }] } }),
    lead("12-01 08:00", { name: "Star", touches: [quiet], log: { starred: true } }),
    lead("12-01 08:00", { name: "Not reached", touches: [quiet, call("12-18 09:00")], visits: [visit("12-17 18:00", "missed")] }),
    lead("12-01 08:00", { name: "Visit", touches: [quiet], visits: [visit("12-18 18:00", "came")], log: { starred: true, tasks: [{ id: "u", due: at("12-20 17:00") }] } }),
    lead("12-01 08:00", { name: "Wrote", touches: [quiet, them("12-20 19:00")] }),
    lead("12-20 08:00", { name: "New" }),
  ];
  const list = listed(leads, "12-21 09:00");
  assert.deepEqual(list.for, { day: "2026-12-21", half: "morning" });
  assert.deepEqual(list.people.map((p) => `${p.name}: ${p.spot}`), ["Visit: visit", "Wrote: waiting", "New: new", "Not reached: not_reached", "Star: starred", "Task: task"]);
  const visited = list.people[0]!;
  assert.deepEqual(Object.keys(visited.reasons), ["visit", "starred", "task"]);
  assert.deepEqual(visited.reasons.visit, { at: at("12-18 18:00"), visit: { at: at("12-18 18:00"), what: "Small Group Trial Class", result: "came", from: at("12-18 19:00") }, calls: 0 });
  assert.equal(listed(leads, "12-21 13:00").for.half, "afternoon");
});

test("new leads: this half-day's call, their first day before the second and third", () => {
  const leads = [lead("12-17 08:00", { name: "Third day", touches: [call("12-17 09:00"), call("12-18 13:00")] }), lead("12-18 08:00", { name: "Second" }), lead("12-20 08:00", { name: "First" }), lead("12-21 08:30", { name: "Just in" }), lead("12-18 07:00", { name: "Called", touches: [call("12-21 08:45")] })];
  const list = listed(leads, "12-21 09:00");
  assert.deepEqual(list.people.map((p) => p.name), ["Just in", "First", "Second", "Third day"]);
  assert.deepEqual(list.people[3]!.reasons.new, { at: at("12-17 08:00"), day: 3, halfDays: 5, calls: 2 });
  assert.deepEqual(spots(leads, "12-21 09:00", "afternoon"), ["Just in: new", "First: new", "Second: new", "Called: new", "Third day: new"], "the afternoon's call is due whoever called in the morning");
});

test("someone who came in a moment ago is called right away, also when their first half-day is the next one", () => {
  assert.deepEqual(spots([lead("12-21 11:20", { name: "Now" })], "12-21 11:25"), ["Now: new"]);
  assert.deepEqual(spots([lead("12-21 11:20", { name: "Now", touches: [call("12-21 11:24")] })], "12-21 11:25"), []);
  assert.deepEqual(spots([lead("12-21 11:20", { name: "Now", touches: [call("12-21 11:24")] })], "12-21 12:00"), ["Now: new"]);
  assert.deepEqual(spots([lead("12-18 19:00", { name: "Friday night" })], "12-19 09:00"), ["Friday night: new"], "at the weekend it shows Monday morning's list");
});

test("someone new without a number can't be called: on the list for their three days, until somebody writes", () => {
  const insta = (over: Parameters<typeof lead>[1] = {}) => [lead("12-18 08:00", { name: "Insta", ...over, log: { canCall: false } })];
  const [person] = listed(insta(), "12-21 09:00").people;
  assert.deepEqual([person!.spot, person!.canCall, person!.reasons.new], ["new", false, { at: at("12-18 08:00"), day: 2, halfDays: 3, calls: 0 }]);
  assert.deepEqual(spots(insta(), "12-18 08:10", "afternoon"), ["Insta: new"]);
  assert.deepEqual(spots(insta(), "12-22 16:00"), ["Insta: new"], "their third afternoon");
  assert.deepEqual(spots(insta(), "12-23 09:00"), [], "and no longer");
  assert.deepEqual(spots([lead("12-21 11:20", { name: "Just now", log: { canCall: false } })], "12-21 11:25"), ["Just now: new"], "right away, like anyone new");
  assert.deepEqual(spots(insta({ touches: [us("12-18 10:00", "Instagram")] }), "12-21 09:00"), [], "somebody wrote");
  assert.deepEqual(spots(insta({ touches: [them("12-18 10:00", "Instagram", { asks: "no" })] }), "12-21 09:00"), [], "they wrote, and it needs no answer");
  assert.deepEqual(spots(insta({ visits: [visit("12-23 18:00", "ahead")] }), "12-21 09:00"), [], "they booked");
  assert.deepEqual(spots(insta({ loaded: true }), "12-21 09:00"), [], "from the old list");
});

test("waiting on us: the latest first, a possible no marked, and nobody from long ago", () => {
  const leads = [
    lead("12-01 08:00", { name: "Rang", touches: [quiet, them("12-18 09:00", "call")] }),
    lead("12-01 08:00", { name: "Said no?", touches: [quiet, them("12-20 09:00", "text", { asks: "maybe" })] }),
    lead("12-01 08:00", { name: "Answered", touches: [quiet, them("12-20 09:00"), us("12-20 10:00")] }),
    lead("12-01 08:00", { name: "Long ago", touches: [them("12-06 09:00")] }),
    lead("12-01 08:00", { name: "No, long ago", touches: [them("12-06 09:00", "text", { asks: "maybe" })] }),
    lead("12-01 08:00", { name: "Two weeks", touches: [them("12-07 09:00")] }),
    lead("10-20 08:00", { name: "Old list", loaded: true, touches: [them("12-19 09:00")] }),
  ];
  const list = listed(leads, "12-21 09:00");
  assert.deepEqual(list.people.map((p) => [p.name, p.reasons.waiting!.how, p.reasons.waiting!.maybeNo]), [["Said no?", "text", true], ["Old list", "text", false], ["Rang", "call", false], ["Two weeks", "text", false]]);
  assert.deepEqual(list.neverAnswered, { leads: 1, callers: 0 }, "an old 'no' isn't waiting for anything");
  // Asked again since: it goes by the last time they tried
  const again = listed([lead("12-01 08:00", { name: "Twice", touches: [them("12-02 09:00"), them("12-20 09:00", "call")] })], "12-21 09:00");
  assert.deepEqual(again.people[0]!.reasons.waiting, { at: at("12-20 09:00"), since: at("12-02 09:00"), how: "call", maybeNo: false });
  assert.deepEqual(again.neverAnswered, { leads: 0, callers: 0 });
  const voicemail = (...touches: ReturnType<typeof them>[]) => listed([lead("12-01 08:00", { touches })], "12-21 09:00").people[0]!.reasons.waiting!.voicemail;
  assert.equal(voicemail(them("12-18 09:00", "call", { ended: "voicemail" }), them("12-20 09:00", "call")), true, "left with an earlier call nobody has returned");
  assert.equal(voicemail(them("12-15 09:00", "call", { ended: "voicemail" }), us("12-16 09:00"), them("12-20 09:00", "call")), undefined, "that one was dealt with");
});

test("someone who writes from a second contact waits as much as anyone, and is asked for nothing else", () => {
  const second = (over: Parameters<typeof lead>[1]) => lead("12-20 08:00", { name: "Second", leftOut: SECOND_CONTACT, ...over, log: { starred: true } });
  assert.deepEqual(spots([second({ touches: [them("12-20 09:00")] })], "12-21 09:00"), ["Second: waiting"]);
  assert.deepEqual(spots([second({ touches: [] })], "12-21 09:00"), [], "the one that counts is called, not this one");
});

test("someone who opted out is on it only when they rang, and marked", () => {
  const out = (...touches: ReturnType<typeof them>[]) => listed([lead("12-01 08:00", { name: "Out", optedOut: true, touches, visits: [visit("12-18 18:00", "came")], log: { starred: true } })], "12-21 09:00").people;
  assert.deepEqual(out(them("12-20 09:00")), [], "they wrote, and can't be written to");
  assert.deepEqual(out(them("12-20 09:00", "call")).map((p) => [p.spot, p.optedOut, Object.keys(p.reasons)]), [["waiting", true, ["waiting"]]]);
});

test("an unknown caller is on it until somebody rings back, and is nothing else", () => {
  const caller = (touches = [them("12-20 14:00", "call")]) => lead("12-20 14:00", { name: "No name", leftOut: UNKNOWN_CALLER, touches, log: { starred: true } });
  assert.deepEqual(spots([caller()], "12-21 09:00"), ["No name: waiting"]);
  assert.deepEqual(spots([caller([them("12-20 14:00", "call"), call("12-21 08:00")])], "12-21 09:00"), []);
});

const card = (name: string, column: string | null, over: Parameters<typeof lead>[1] = {}) => lead("12-01 08:00", { name, card: column, touches: [quiet, us("12-16 12:00")], ...over, log: { cardMovedAt: at("12-16 12:05"), ...over.log } });

test("the board in Kilo, column by column: every open card, and no other", () => {
  const leads = [
    card("Human", "Needs Human Today"),
    card("Awaiting", "Awaiting Manual Response"),
    card("Third day", "Day 3 · Call Needed"),
    card("Second day", "Day 2 · Call Needed"),
    card("First day", "Day 1 · New Lead · Call Needed"),
    ...["Day 4", "Day 11", "Follow-Up 15+", "In Communication (Auto)", "Booking Confirmed", "No Show (Auto)", "Showed"].map((column) => card(column, column)),
    card("Abandoned", "Day 1 · New Lead · Call Needed", { cardStatus: "abandoned" }),
    card("Lost", "Needs Human Today", { cardStatus: "lost" }),
    card("Joined", "Needs Human Today", { joinedOn: "2026-12-10" }),
  ];
  assert.deepEqual(spots(leads, "12-21 09:00"), ["First day: day1", "Second day: day2", "Third day: day3", "Awaiting: awaiting", "Human: human"]);
  assert.deepEqual(listed(leads, "12-21 09:00").people[0]!.reasons, { day1: { at: at("12-01 08:00"), column: "Day 1 · New Lead · Call Needed", since: at("12-16 12:05") } });
});

test("somebody on the board stands in their column, whatever else there is, and keeps the other reasons", () => {
  const all = card("All", "Needs Human Today", { touches: [quiet, them("12-20 09:00")], visits: [visit("12-18 18:00", "came")], log: { starred: true, tasks: [{ id: "t", due: at("12-20 17:00") }] } });
  const [person] = listed([all], "12-21 09:00").people;
  assert.deepEqual([person!.spot, Object.keys(person!.reasons)], ["human", ["human", "waiting", "visit", "starred", "task"]]);
  // Somebody new isn't on it a second time as a new lead
  const fresh = lead("12-21 08:30", { name: "Fresh", card: "Day 1 · New Lead · Call Needed" });
  assert.deepEqual(Object.keys(listed([fresh], "12-21 09:00").people[0]!.reasons), ["day1"]);
});

test("a card is on it every day until it moves, and once it is dealt with today not again", () => {
  const spotOn = (column: string, now: string, touches: ReturnType<typeof us>[], half?: "morning" | "afternoon") => spots([card("X", column, { touches: [quiet, ...touches] })], now, half)[0]?.split(": ")[1];
  const [day2, human] = ["Day 2 · Call Needed", "Needs Human Today"];
  // A day's card: a call in the morning and one in the afternoon. A text of ours isn't one.
  assert.equal(spotOn(day2, "12-21 09:30", [us("12-21 09:00")]), "day2");
  assert.equal(spotOn(day2, "12-21 09:30", [call("12-21 09:00")]), undefined);
  assert.equal(spotOn(day2, "12-21 13:30", [call("12-21 09:00")]), "day2");
  assert.equal(spotOn(day2, "12-21 13:30", [call("12-21 09:00", true)]), undefined, "they talked");
  assert.equal(spotOn(day2, "12-22 09:00", [call("12-21 09:00", true)]), "day2", "the card is still there the next day");
  assert.deepEqual(spots([card("X", day2, { touches: [quiet, us("12-21 09:00", "Instagram")], log: { canCall: false } })], "12-21 09:30"), [], "without a number, a message is what there is to do");
  // The others: one word of ours a day, until they get in touch again
  assert.equal(spotOn(human, "12-21 09:30", [call("12-18 15:00", true)]), "human");
  assert.equal(spotOn(human, "12-21 13:30", [us("12-21 09:00")]), undefined);
  assert.equal(spotOn(human, "12-21 13:30", [us("12-21 09:00"), them("12-21 11:00")]), "human");
  assert.equal(spotOn(human, "12-21 13:30", [us("12-21 09:00"), them("12-21 11:00", "text", { asks: "no" })]), undefined, "a thank-you asks for nothing");
  assert.equal(spotOn(human, "12-22 09:00", [us("12-21 09:00")]), "human");
});

test("cards to move on in Kilo: we talked since, a visit is booked, or they said no", () => {
  const list = listed([card("Quiet", "Needs Human Today"), card("Talked", "Needs Human Today", { touches: [quiet, call("12-18 15:00", true)] }), card("Coming", "Day 2 · Call Needed", { visits: [visit("12-23 18:00", "ahead")] }), card("Talked before", "Needs Human Today", { touches: [quiet, call("12-10 15:00", true)] })], "12-21 09:00");
  assert.deepEqual(list.people.map((p) => p.name), ["Coming", "Quiet", "Talked", "Talked before"], "on it all the same");
  assert.deepEqual(list.toMoveOn.map((c) => [c.name, c.column]), [["Talked", "Needs Human Today"], ["Coming", "Day 2 · Call Needed"]]);
});

test("an Abandoned or Lost card is nobody to call, unless something newer or a task says so", () => {
  const l = (over: Parameters<typeof lead>[1] = {}, cameIn = "12-18 08:00") => spots([lead(cameIn, { name: "L", card: "Day 2 · Call Needed", cardStatus: "lost", ...over, log: { closed: { at: at("12-20 12:00"), reason: null }, ...over.log } })], "12-21 09:00");
  assert.deepEqual(l(), [], "not as somebody new");
  assert.deepEqual(l({ log: { canCall: false } }), []);
  assert.deepEqual(l({ touches: [them("12-19 09:00")] }), [], "what they wrote before it");
  assert.deepEqual(l({ touches: [quiet], visits: [visit("12-18 18:00", "missed")] }, "12-01 08:00"), []);
  assert.deepEqual(l({ touches: [quiet], log: { starred: true } }, "12-01 08:00"), []);
  assert.deepEqual(l({ touches: [them("12-20 19:00")] }), ["L: waiting"]);
  assert.deepEqual(l({ touches: [quiet], visits: [visit("12-20 18:00", "came")] }, "12-01 08:00"), ["L: visit"]);
  assert.deepEqual(l({ touches: [quiet], log: { starred: true, tasks: [{ id: "t", due: at("12-21 08:00") }] } }, "12-01 08:00"), ["L: task"]);
  const done = listed([lead("12-16 08:00", { cardStatus: "abandoned", touches: [call("12-16 09:00")] })], "12-21 13:00");
  assert.deepEqual([done.people, done.optional], [[], []]);
});

test("this morning's visits are for this afternoon, whether they came or not", () => {
  const was = (name: string, result: "came" | "missed" | "ahead", ...touches: ReturnType<typeof us>[]) => lead("12-01 08:00", { name, touches: [quiet, ...touches], visits: [visit("12-21 09:00", result)] });
  assert.deepEqual(spots([was("Came", "came"), was("No show", "missed"), was("Nobody marked it", "ahead")], "12-21 13:00"), ["Came: visit", "No show: visit", "Nobody marked it: visit"]);
  assert.deepEqual(spots([was("Came", "came")], "12-21 11:00"), [], "not while the morning is on");
  assert.deepEqual(spots([was("Rung", "missed", call("12-21 10:30"))], "12-21 13:00"), [], "a no-show somebody rang already waits for the next day");
  assert.deepEqual(spots([was("Rung", "came", call("12-21 10:30"))], "12-21 13:00"), ["Rung: visit"], "whoever came is called once more");
  assert.deepEqual(spots([was("Spoke", "came", call("12-21 10:30", true))], "12-21 13:00"), []);
  assert.deepEqual(spots([lead("12-01 08:00", { name: "Next one booked", touches: [quiet], visits: [visit("12-21 09:00", "came"), visit("12-23 09:00", "ahead", { bookedAt: at("12-21 10:00") })] })], "12-21 13:00"), []);
});

test("somebody who trains here every week without a plan is no visit to call about, and not on the way in", () => {
  const week = (days: string[]) => days.map((d) => visit(`${d} 09:00`, "came"));
  const regular = lead("11-20 08:00", { name: "Regular", touches: [quiet], visits: [...week(["11-24", "12-01", "12-08", "12-15", "12-18"]), visit("12-22 09:00", "ahead")] });
  const list = listed([regular], "12-21 09:00");
  assert.deepEqual([list.people, list.visitsAhead, list.noNote], [[], [], []]);
  const eager = lead("12-14 08:00", { name: "A week of trying it", touches: [quiet], visits: week(["12-14", "12-15", "12-16", "12-17", "12-18"]) });
  assert.deepEqual(spots([eager], "12-21 09:00"), ["A week of trying it: visit"]);
  assert.deepEqual(spots([{ ...regular, name: "On the board", card: "Needs Human Today" }], "12-21 09:00"), ["On the board: human"], "a card there is a reason");
});

test("visits: the working morning after it, then for a week until they are reached", () => {
  const came = (name: string, when: string, ...touches: ReturnType<typeof us>[]) => lead("12-01 08:00", { name, touches: [quiet, ...touches], visits: [visit(when, "came")] });
  assert.deepEqual(spots([came("Evening", "12-20 18:00")], "12-21 09:00"), ["Evening: visit"]);
  assert.deepEqual(spots([came("Morning", "12-21 06:00")], "12-21 09:00"), ["Morning: visit"], "a 6 AM class, called the same morning");
  assert.deepEqual(spots([came("Tonight", "12-21 18:00")], "12-21 13:00"), [], "not before it is over");
  assert.deepEqual(spots([came("Only written to", "12-20 18:00", us("12-21 09:00"))], "12-21 13:00"), ["Only written to: visit"], "the morning's call is still to make in the afternoon");
  assert.deepEqual(spots([came("Not yet", "12-20 18:00")], "12-21 10:00", "afternoon"), ["Not yet: visit"], "also when somebody asks for the afternoon's list that morning");
  assert.deepEqual(spots([came("Called", "12-20 18:00", call("12-21 09:10"))], "12-21 10:00", "afternoon"), ["Called: not_reached"]);
  assert.deepEqual(spots([came("Called", "12-20 18:00", call("12-21 09:10"))], "12-21 13:00"), ["Called: not_reached"], "they came in and didn't pick up: once more the same afternoon");
  assert.deepEqual(spots([came("Texted too", "12-20 18:00", call("12-21 09:10"), us("12-21 09:12"))], "12-21 13:00"), ["Texted too: not_reached"]);
  assert.deepEqual(spots([came("Called twice", "12-20 18:00", call("12-21 09:10"), call("12-21 13:20"))], "12-21 14:00"), [], "and no more than that");
  assert.deepEqual(spots([came("Spoke today", "12-20 18:00", call("12-21 09:10", true))], "12-21 13:00"), []);
  assert.deepEqual(spots([came("The day after", "12-20 18:00", call("12-21 09:10"), call("12-22 09:10"))], "12-22 13:00"), [], "from then on once a day");
  assert.deepEqual(spots([lead("12-01 08:00", { name: "No show", touches: [quiet, call("12-21 09:10")], visits: [visit("12-20 18:00", "missed")] })], "12-21 13:00"), [], "who didn't come: once a day");
  assert.deepEqual(spots([came("No answer yet", "12-20 18:00", call("12-21 09:10"))], "12-22 09:00"), ["No answer yet: not_reached"]);
  assert.deepEqual(listed([came("No answer yet", "12-20 18:00", call("12-21 09:10"), call("12-22 13:00"))], "12-23 09:00").people[0]!.reasons.not_reached!.calls, 2);
  assert.deepEqual(spots([came("Spoke", "12-20 18:00", call("12-21 09:10", true))], "12-22 09:00"), []);
  assert.deepEqual(spots([came("Wrote back", "12-16 18:00", call("12-17 09:10"), them("12-17 10:00", "text", { asks: "no" }))], "12-22 09:00"), []);
  assert.deepEqual(spots([came("A week", "12-14 18:00")], "12-21 09:00"), ["A week: not_reached"]);
  assert.deepEqual(spots([came("Longer", "12-13 18:00")], "12-21 09:00"), []);
  // Rung while the class was on: that was a call about it
  const noShow = (...touches: ReturnType<typeof us>[]) => listed([lead("12-01 08:00", { name: "No show", touches: [quiet, ...touches], visits: [visit("12-20 17:00", "missed")] })], "12-22 09:00").people[0]!;
  assert.deepEqual([noShow(call("12-20 17:15")).spot, noShow(call("12-20 17:15")).reasons.not_reached!.calls, noShow().reasons.not_reached!.calls], ["not_reached", 1, 0]);
});

test("the visit to call about is the last that is over, and the one they came to of two", () => {
  const about = (now: string, ...visits: ReturnType<typeof visit>[]) => listed([lead("12-01 08:00", { name: "L", touches: [quiet], visits })], now).people.flatMap((p) => [p.spot, (p.reasons.visit ?? p.reasons.not_reached)!.visit!.at, (p.reasons.visit ?? p.reasons.not_reached)!.visit!.result]);
  assert.deepEqual(about("12-21 09:00", visit("12-18 17:00", "came"), visit("12-18 19:00", "cancelled")), ["visit", at("12-18 17:00"), "came"]);
  assert.deepEqual(about("12-22 09:00", visit("12-21 18:00", "missed"), visit("12-18 18:00", "came")), ["visit", at("12-21 18:00"), "missed"]);
  // Called off for later in the week: that was over the moment they called it off
  assert.deepEqual(about("12-22 09:00", visit("12-18 18:00", "came"), visit("12-24 09:00", "cancelled", { settledAt: at("12-21 12:00") })), ["visit", at("12-24 09:00"), "cancelled"]);
  // Over by the clock, though GymMaster still has it as booked
  assert.deepEqual(about("12-21 11:00", visit("12-21 06:00", "ahead")), ["visit", at("12-21 06:00"), "unmarked"]);
  assert.deepEqual(about("12-21 06:30", visit("12-21 06:00", "ahead")), []);
  // Six in the evening, with a second booking at seven: tomorrow morning there is one call to make either way
  assert.deepEqual(about("12-21 18:10", visit("12-21 17:00", "came"), visit("12-21 19:00", "ahead")), ["visit", at("12-21 17:00"), "came"]);
  assert.deepEqual(about("12-21 18:10", visit("12-21 17:00", "came"), visit("12-23 19:00", "ahead")), [], "but not with the next one on Wednesday");
});

test("no call about a visit when the next one is booked, or they said no", () => {
  const l = (over: Parameters<typeof lead>[1]) => spots([lead("12-01 08:00", { name: "L", ...over, touches: [quiet, ...(over?.touches ?? [])] })], "12-21 09:00");
  assert.deepEqual(l({ visits: [visit("12-18 18:00", "missed"), visit("12-22 18:00", "ahead", { bookedAt: at("12-20 10:00") })] }), []);
  assert.deepEqual(l({ visits: [visit("12-18 18:00", "missed"), visit("12-22 18:00", "cancelled", { bookedAt: at("12-19 10:00"), settledAt: at("12-20 10:00") })] }), ["L: visit"], "that one is off again");
  const off = { visits: [visit("12-18 18:00", "missed"), visit("12-22 18:00", "cancelled")] };
  assert.deepEqual(l(off), ["L: visit"], "called off, nobody knows when: it is off by now");
  assert.deepEqual(spots([lead("12-01 08:00", { name: "L", touches: [quiet], ...off })], "12-21 13:00"), ["L: not_reached"], "and in the afternoon they are still on the list");
  assert.deepEqual(l({ visits: [visit("12-18 18:00", "came")], touches: [them("12-19 10:00", "text", { asks: "no", refused: true })] }), []);
});

test("stars once a day; a task from its day on, until someone has been in touch about it", () => {
  const star = (...touches: ReturnType<typeof us>[]) => lead("12-01 08:00", { name: "Star", touches: [quiet, ...touches], log: { starred: true } });
  assert.deepEqual(spots([star()], "12-21 13:00"), ["Star: starred"]);
  assert.deepEqual(spots([star(us("12-21 09:00"))], "12-21 13:00"), []);
  assert.deepEqual(spots([star(us("12-21 09:00"))], "12-22 09:00"), ["Star: starred"]);
  const task = (due: string, ...touches: ReturnType<typeof us>[]) => lead("12-01 08:00", { name: "Task", touches: [quiet, ...touches], log: { tasks: [{ id: "later", due: at("12-30 09:00") }, { id: "t", due: at(due) }] } });
  assert.deepEqual(listed([task("12-21 17:00")], "12-21 09:00").people[0]!.reasons.task, { at: at("12-21 17:00"), task: "t" }, "due this afternoon: on the morning's list too");
  assert.deepEqual(spots([task("12-22 08:00")], "12-21 13:00"), []);
  assert.deepEqual(spots([task("12-10 08:00")], "12-21 13:00"), ["Task: task"], "overdue");
  const done = listed([task("12-10 08:00", call("12-11 09:00"))], "12-21 13:00");
  assert.deepEqual([done.people, done.toTickOff.map((t) => t.name)], [[], ["Task"]]);
  assert.deepEqual(listed([task("12-21 17:00", call("12-21 09:00"))], "12-21 13:00").toTickOff.map((t) => t.name), ["Task"], "done this morning, though it is due at five");
  // An old one nobody ticked off, and a new one beside it
  const two = listed([lead("12-01 08:00", { name: "Two", touches: [quiet, call("12-11 09:00")], log: { tasks: [{ id: "old", due: at("12-10 08:00") }, { id: "new", due: at("12-20 08:00") }] } })], "12-21 13:00");
  assert.deepEqual([two.people.map((p) => p.reasons.task!.task), two.toTickOff.map((t) => t.name)], [["new"], ["Two"]]);
});

test("who joined, opted out or isn't a lead is nowhere on it", () => {
  const all = { touches: [quiet, them("12-20 09:00")], visits: [visit("12-18 18:00", "came")], log: { starred: true, tasks: [{ id: "t", due: at("12-20 09:00") }] } };
  for (const over of [{ joinedOn: "2026-12-19" }, { optedOut: true }, { leftOut: "already a member" }]) {
    const list = listed([lead("12-20 08:00", { ...all, ...over })], "12-21 09:00");
    assert.deepEqual([list.people, list.visitsAhead, list.optional, list.neverAnswered, list.toMoveOn, list.toTickOff, list.noNote], [[], [], [], { leads: 0, callers: 0 }, [], [], []]);
  }
});

test("who said no is left alone, unless a task says when to ask again or they came since", () => {
  const no = them("12-10 09:00", "text", { asks: "no", refused: true });
  const l = (over: Parameters<typeof lead>[1]) => listed([lead("12-01 08:00", { name: "L", ...over, touches: [quiet, no, ...(over?.touches ?? [])], log: { saidNo: true, ...over?.log } })], "12-21 09:00");
  assert.deepEqual(l({ log: { starred: true } }).people, []);
  const card = l({ card: "Needs Human Today", log: { cardMovedAt: at("12-10 09:01") } });
  assert.deepEqual([card.people, card.toMoveOn.map((c) => c.name)], [[], ["L"]], "Kilo moved their card there when they wrote it: it still has to be moved on");
  const put = l({ card: "Needs Human Today", log: { cardMovedAt: at("12-14 09:00") } });
  assert.deepEqual([put.people.map((p) => p.spot), put.toMoveOn], [["human"], []], "days later somebody put it there: for a reason");
  assert.deepEqual(l({ log: { tasks: [{ id: "t", due: at("12-21 08:00") }] } }).people.map((p) => p.spot), ["task"]);
  assert.deepEqual(l({ visits: [visit("12-18 18:00", "came")] }).people.map((p) => p.spot), ["visit"]);
  assert.deepEqual(l({ visits: [visit("12-18 18:00", "missed")] }).people, [], "a visit they had booked before, and didn't come to");
});

test("beside the list: visits of today and tomorrow, and who is past their three days", () => {
  const list = listed(
    [
      lead("12-01 08:00", { name: "Tomorrow", touches: [quiet], visits: [visit("12-22 06:00", "ahead")] }),
      lead("12-01 08:00", { name: "Tonight", touches: [quiet], visits: [visit("12-21 18:00", "ahead")] }),
      lead("12-01 08:00", { name: "Next week", touches: [quiet], visits: [visit("12-28 06:00", "ahead")] }),
      lead("12-16 08:00", { name: "Day 4", touches: [call("12-16 09:00"), call("12-16 14:00")] }),
      lead("12-16 08:00", { name: "Wrote on day 4", touches: [them("12-20 09:00"), us("12-20 09:30")] }),
      lead("12-10 08:00", { name: "Long past" }),
    ],
    "12-21 13:00",
  );
  assert.deepEqual(list.visitsAhead.map((v) => v.name), ["Tonight", "Tomorrow"]);
  assert.deepEqual(list.optional.map((o) => [o.name, o.calls]), [["Day 4", 2]]);
  assert.deepEqual(list.people, []);
});

test("whatever the hour: nobody twice, and every call that is due in this half-day is on it", () => {
  const leads = [
    ...["12-16 08:00", "12-17 11:30", "12-18 16:30", "12-19 10:00", "12-21 09:15"].map((w) => lead(w)),
    lead("12-16 08:00", { touches: [them("12-18 17:00"), us("12-21 13:00")] }),
    lead("12-10 08:00", { touches: [quiet, them("12-20 22:00", "call")], visits: [visit("12-18 18:00", "missed"), visit("12-22 06:00", "came")] }),
    lead("12-10 08:00", { name: "Only visits", touches: [quiet], visits: [visit("12-16 18:00", "came"), visit("12-18 17:00", "missed"), visit("12-18 18:00", "cancelled"), visit("12-23 06:00", "came")] }),
    lead("12-10 08:00", { name: "Later that morning", touches: [quiet], visits: [visit("12-17 06:00", "missed"), visit("12-17 08:00", "came"), visit("12-21 17:00", "came"), visit("12-21 19:00", "missed")] }),
  ];
  const kinds = new Set<string>();
  for (let t = Date.parse(at("12-16 07:00")); t < Date.parse(at("12-24 00:00")); t += 1800_000) {
    const now = new Date(t);
    const seen = (iso: string) => Date.parse(iso) <= t;
    // The world as it was at that moment
    const then = leads
      .filter((l) => l.cameInAt <= now)
      .map((l) => {
        const log = l.log as unknown as { touches: { at: string }[]; visits: { at: string; result: string }[] };
        return lead("12-16 08:00", { ...l, touches: log.touches.filter((x) => seen(x.at)) as never, visits: log.visits.map((v) => (seen(v.at) ? v : { ...v, result: "ahead" })) as never, log: {} });
      });
    const half = nowIn(t);
    const on = callList(then, now, half).people.map((p) => p.kiloId);
    assert.equal(new Set(on).size, on.length);
    for (const l of then)
      for (const d of dutiesOf(l, now, half))
        if (d.status === "open" && isSame(d.due, half)) {
          kinds.add(`${d.kind} ${l.name}`);
          assert.ok(on.includes(l.kiloId), `${d.kind} of ${l.name} at ${now.toISOString()}`);
        }
  }
  assert.ok(kinds.has("visit Only visits") && [...kinds].some((k) => k.startsWith("new")) && [...kinds].some((k) => k.startsWith("answer")), "all three were among them");
});
