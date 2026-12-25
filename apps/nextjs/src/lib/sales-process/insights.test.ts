import assert from "node:assert/strict";
import { test } from "node:test";

import type { LeadRow } from "../lead-record/store";
import { classTimes, endingOf, inGroup, peopleIn, whatCallingBrings, whereTheyStopped } from "./insights";
import { at, call, lead, them, us, visit } from "./test-leads";

const NOW = new Date(at("12-24 12:00"));
const thanks = (when: string) => them(when, "text", { asks: "no" });

test("how it stands with a lead: everyone in one place", () => {
  const ending = (over: Parameters<typeof lead>[1]) => endingOf(lead("12-01 08:00", over), NOW);
  assert.equal(ending({}), "untouched");
  assert.equal(ending({ touches: [us("12-02 09:00")] }), "silent");
  assert.equal(ending({ touches: [thanks("12-18 09:00")] }), "talking", "six days");
  assert.equal(ending({ touches: [thanks("12-17 09:00")] }), "quiet", "a week");
  assert.equal(ending({ touches: [thanks("12-17 09:00"), us("12-20 09:00"), call("12-22 09:00")] }), "quiet", "what we send into the silence doesn't end it");
  assert.equal(ending({ touches: [thanks("12-02 09:00"), call("12-20 09:00", true)] }), "talking", "they picked up");
  assert.equal(ending({ touches: [them("12-02 09:00")] }), "waiting", "an answer from us is not their silence");
  assert.equal(ending({ touches: [them("12-02 09:00")], log: { saidNo: true, owed: null } }), "said_no");
  assert.equal(ending({ touches: [us("12-02 09:00")], optedOut: true }), "said_no");
  assert.equal(ending({ touches: [them("12-02 09:00")], optedOut: true }), "said_no");
  assert.equal(ending({ touches: [them("12-02 09:00", "call")], optedOut: true }), "waiting", "they rang, and can be called back");
  const no = them("12-02 09:00", "text", { asks: "no", refused: true });
  assert.equal(ending({ touches: [no], visits: [visit("12-20 09:00", "came")], bookedOn: "2026-12-01" }), "talking", "came in all the same");
  assert.equal(ending({ touches: [no], visits: [visit("12-20 09:00", "missed")], bookedOn: "2026-12-01" }), "said_no");
  assert.equal(ending({ touches: [thanks("12-02 09:00")], visits: [visit("12-26 09:00", "ahead")], nextVisitOn: "2026-12-26" }), "coming");
  assert.equal(ending({ joinedOn: "2026-12-10", optedOut: true }), "joined");
  // Booked online and came, without ever writing a word
  assert.equal(ending({ bookedOn: "2026-12-05", visits: [visit("12-20 09:00", "came")] }), "talking");
  assert.equal(ending({ bookedOn: "2026-12-05", visits: [visit("12-08 09:00", "came"), visit("12-20 09:00", "cancelled"), visit("12-21 09:00", "missed")] }), "quiet", "not coming is no sign of them");
  assert.equal(ending({ bookedOn: "2026-12-20", visits: [visit("12-21 09:00", "missed")] }), "talking", "they booked four days ago");
});

test("a group: what they booked or named, what they brought up, and how it stands", () => {
  const l = lead("12-01 08:00", { wants: "classes", touches: [thanks("12-02 09:00")], log: { named: ["open_gym"], broughtUp: { hours: at("12-02 09:00") } } });
  assert.ok(inGroup(l, {}, NOW));
  assert.ok(inGroup(l, { wants: "open_gym", about: "hours", ending: "quiet", at: "talked" }, NOW));
  assert.ok(inGroup(l, { wants: "classes" }, NOW), "someone can want two things");
  for (const no of [{ wants: "personal_training" }, { wants: "never_said" }, { about: "price" }, { ending: "talking" }, { at: "showed" }] as const) assert.ok(!inGroup(l, no, NOW));
  assert.ok(inGroup(lead("12-01 08:00"), { wants: "never_said" }, NOW));
  const later = lead("12-01 08:00", { name: "Later", touches: [thanks("12-05 09:00")] });
  assert.deepEqual(peopleIn([l, later], { ending: "quiet" }, NOW).map((x) => x.name), ["Later", l.name]);
});

test("where they stopped: counts that add up, and what was the last thing they brought up", () => {
  const leads = [
    lead("12-01 08:00", { wants: "open_gym", touches: [thanks("12-02 09:00")], log: { broughtUp: { hours: at("12-02 09:00") } } }), // asked about hours, then silence
    lead("12-01 08:00", { wants: "open_gym", touches: [thanks("12-02 09:00"), thanks("12-06 09:00")], log: { broughtUp: { hours: at("12-02 09:00") } } }), // went on about other things
    lead("12-01 08:00", { wants: "classes", joinedOn: "2026-12-10", touches: [thanks("12-02 09:00")], log: { named: ["classes"], broughtUp: { hours: at("12-02 09:00"), contract: at("12-02 09:00") } } }),
    lead("12-01 08:00"),
  ];
  const s = whereTheyStopped(leads, NOW);
  assert.equal(Object.values(s.endings).reduce((a, b) => a + b), leads.length);
  assert.deepEqual(s.byStop.map((x) => [x.stop, x.quiet, x.untouched]), [["untouched", 0, 1], ["talked", 2, 0]], "who joined isn't stuck anywhere");
  assert.deepEqual(s.topics, [
    { topic: "hours", leads: 3, talked: 3, booked: 1, came: 1, joined: 1, quiet: 2, lastThing: 1 },
    { topic: "contract", leads: 1, talked: 1, booked: 1, came: 1, joined: 1, quiet: 0, lastThing: 0 },
  ]);
  assert.deepEqual(s.wrote, { leads: 3, talked: 3, booked: 1, came: 1, joined: 1, quiet: 2 }, "what a topic is compared with: whoever wrote");
  const [classes, openGym, , never] = s.byWants;
  assert.deepEqual([classes!.joined, classes!.ownWords, openGym!.leads, openGym!.ownWords, openGym!.endings.quiet, never!.leads], [1, 1, 2, 0, 2, 1]);
});

test("class times: people, not visits, and who joined from their last visit before", () => {
  const leads = [
    lead("12-01 08:00", { joinedOn: "2026-12-10", visits: [visit("12-03 17:00", "came"), visit("12-10 05:00", "came"), visit("12-10 18:00", "cancelled")] }), // joined from the 5 AM
    lead("12-01 08:00", { visits: [visit("12-08 05:00", "came"), visit("12-10 05:00", "came"), visit("12-15 05:00", "missed")] }), // came twice at 5 AM: one person
    lead("12-01 08:00", { joinedOn: "2026-12-16", visits: [visit("12-08 06:00", "came"), visit("12-15 07:00", "missed")] }), // joined from the class they came to, not from the one they missed
    lead("12-01 08:00", { joinedOn: "2026-12-12", visits: [visit("12-11 17:30", "unmarked", { what: "Open Gym Tour & Workout" })] }), // nobody marked it, and they joined: they came
    lead("12-01 08:00", { visits: [visit("12-11 01:00", "missed", { what: "Personal Training Trial" })] }), // typed as 1 AM
    lead("12-01 08:00", { joinedOn: "2026-12-12" }),
    lead("12-01 08:00", { visits: [visit("12-26 07:00", "ahead")] }),
  ];
  const t = classTimes(leads);
  assert.deepEqual(
    t.byHour.map((r) => [r.key, r.booked, r.came, r.joined]),
    [["5", 2, 2, 1], ["6", 1, 1, 1], ["7", 2, 0, 0], ["17", 1, 1, 0]],
    "one visit a day: the evening class they gave up isn't one",
  );
  assert.deepEqual(t.toursByHour.map((r) => [r.key, r.booked, r.came, r.joined]), [["13", 1, 0, 0], ["17", 1, 1, 1]], "a tour at five is no five o'clock class");
  assert.deepEqual(t.byWeekday.map((r) => [r.key, r.came]), [["Tuesday", 2], ["Thursday", 2], ["Saturday", 0]]);
  assert.deepEqual(t.byKind.map((r) => [r.key, r.booked, r.joined]), [["A class", 4, 2], ["Open gym or a tour", 1, 1], ["Personal training", 1, 0]]);
  assert.deepEqual(t.bySlot, [{ key: "Thursday 5", booked: 2, came: 2, joined: 1 }, { key: "Tuesday 6", booked: 1, came: 1, joined: 1 }]);
  assert.deepEqual([t.joined, t.joinedWithoutVisit], [4, 1]);
});

test("what calling brings: when they pick up, by what they got at first, and by how soon we were in touch", () => {
  const leads: LeadRow[] = [
    lead("12-01 08:00", { touches: [call("12-01 08:05"), call("12-01 13:00", true)], bookedOn: "2026-12-02" }),
    lead("12-01 08:00", { touches: [us("12-01 10:00"), them("12-01 10:10"), us("12-01 10:40")] }),
    lead("12-01 08:00"),
    lead("12-01 08:00", { touches: [them("12-01 08:00"), us("12-01 08:30")] }), // wrote to us first: in no comparison
    lead("12-01 08:00", { touches: [them("12-01 08:00"), call("12-01 08:20")] }), // the same, and called back: that is an answer
    lead("12-01 08:00", { touches: [them("12-01 08:00"), them("12-01 09:00", "text", { asks: "no", refused: true }), us("12-01 17:00")] }), // took it back: nothing was waited for
    lead("12-01 08:00", { touches: [them("12-01 08:00"), them("12-01 08:10", "call", { spoke: true, asks: "no" })] }), // and rang: we spoke
    lead("12-20 08:00", { touches: [call("12-21 13:00")] }), // too new to compare
    lead("12-01 08:00", { loaded: true, touches: [call("12-03 16:00")] }), // from the old list: only the call counts
  ];
  const c = whatCallingBrings(leads, NOW);
  assert.deepEqual([c.calls, c.answered], [5, 1]);
  assert.deepEqual(c.byHour, [{ key: "8", calls: 2, answered: 0 }, { key: "13", calls: 2, answered: 1 }, { key: "16", calls: 1, answered: 0 }]);
  assert.deepEqual(c.byWeekday.map((r) => [r.key, r.calls]), [["Monday", 1], ["Tuesday", 3], ["Thursday", 1]]);
  assert.deepEqual(c.byTry, [{ key: "1", calls: 4, answered: 0 }, { key: "2", calls: 1, answered: 1 }]);
  assert.deepEqual(c.byFirst.map((r) => [r.key, r.leads, r.booked]), [["called", 1, 1], ["only written to", 1, 0], ["nothing", 1, 0]], "who wrote first is in none of them, called back or not");
  assert.deepEqual(c.callsGot.map((r) => r.leads), [1, 0, 1, 0]);
  assert.deepEqual(c.bySpeed.map((r) => [r.key, r.leads, r.talked]), [["within 10 minutes", 1, 1], ["within 4 hours", 1, 1], ["never", 1, 0]]);
  assert.deepEqual(c.answers, { count: 4, medianMinutes: 20, withinHour: 4 }, "ten minutes until they rang themselves, 20, and half an hour twice");
  assert.deepEqual(whatCallingBrings([], NOW).answers, { count: 0, medianMinutes: null, withinHour: 0 });
});
