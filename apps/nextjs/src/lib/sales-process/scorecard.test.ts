import assert from "node:assert/strict";
import { test } from "node:test";

import type { LeadRow } from "../lead-record/store";
import type { By } from "./scorecard";
import { callingSince, callsTo, scorecard } from "./scorecard";
import { at, call, lead, them, us, visit } from "./test-leads";

const score = (leads: LeadRow[], from: string, to: string, by: By = "day", now = "12-24 12:00") => scorecard(leads, { from: `2026-${from}`, to: `2026-${to}`, by }, new Date(at(now)));

test("ringing somebody again right away is one call, answered when any of them was", () => {
  const l = lead("12-14 08:00", { touches: [call("12-14 09:00"), call("12-14 09:01"), call("12-14 09:09", true), call("12-14 09:30"), us("12-14 09:31"), them("12-14 10:00", "call"), call("12-15 13:00")] });
  assert.deepEqual(callsTo(l), [{ at: at("12-14 09:00"), answered: true }, { at: at("12-14 09:30"), answered: false }, { at: at("12-15 13:00"), answered: false }]);
  assert.equal(callingSince([lead("12-01 08:00"), l]), "2026-12-14");
  assert.equal(callingSince([lead("12-01 08:00", { touches: [us("12-01 09:00")] })]), null);
});

test("what was due and what happened, mornings and afternoons apart, and every one of them once", () => {
  const leads = [
    lead("12-14 08:00", { name: "New", touches: [call("12-14 09:00"), us("12-14 13:00")] }), // done, written, then missed
    lead("12-01 08:00", { name: "Chat", touches: [them("12-14 09:00"), us("12-14 09:10"), them("12-14 10:00"), us("12-14 15:00"), them("12-15 13:00")] }), // late the same day; still missed
    lead("12-01 08:00", { name: "Came", touches: [them("12-01 08:01", "text", { asks: "no" }), call("12-15 14:00", true)], visits: [visit("12-14 18:00", "came")] }), // called later the same day
  ];
  const s = score(leads, "12-14", "12-15");
  assert.equal(s.periods.length, 2);
  const [monday, tuesday] = s.periods;
  const tally = (t: object) => Object.fromEntries(Object.entries(t).filter(([, n]) => n));
  assert.deepEqual([tally(monday!.duties.new.morning), tally(monday!.duties.new.afternoon)], [{ due: 1, done: 1 }, { due: 1, written: 1 }]);
  assert.deepEqual([tally(tuesday!.duties.new.morning), tally(tuesday!.duties.new.afternoon)], [{ due: 1, missed: 1 }, { due: 1, missed: 1 }]);
  assert.deepEqual([tally(monday!.duties.answer.morning), tally(tuesday!.duties.answer.afternoon)], [{ due: 1, late: 1, sameDay: 1 }, { due: 1, missed: 1 }]);
  assert.deepEqual(tally(tuesday!.duties.visit.morning), { due: 1, late: 1, sameDay: 1 });
  assert.deepEqual([monday!.newLeads, tuesday!.newLeads, s.total.newLeads], [1, 1, 1], "four calls due to one lead");
  assert.deepEqual([monday!.calls, tuesday!.calls], [{ morning: { made: 1, answered: 0 }, afternoon: { made: 0, answered: 0 } }, { morning: { made: 0, answered: 0 }, afternoon: { made: 1, answered: 1 } }]);
  assert.deepEqual(s.slips.map((x) => `${x.name} ${x.kind} ${x.due.day.slice(5)} ${x.due.half} ${x.status}`), ["Chat answer 12-15 afternoon missed", "New new 12-15 afternoon missed", "New new 12-15 morning missed", "New new 12-14 afternoon written"]);
  // The days add up to the total, and every tally to what was due
  for (const kind of ["new", "answer", "visit"] as const)
    for (const half of ["morning", "afternoon"] as const) {
      const total = s.total.duties[kind][half];
      assert.equal(total.due, s.periods.reduce((n, p) => n + p.duties[kind][half].due, 0));
      assert.equal(total.due, total.done + total.late + total.written + total.missed + total.open);
    }
});

test("months are whole, cut off at the days asked for", () => {
  const leads = [lead("10-26 08:00", { touches: [call("10-26 09:00")] }), lead("12-16 08:00", { touches: [call("12-16 09:00")] })];
  const s = score(leads, "10-01", "12-17", "month");
  assert.deepEqual(s.periods.map((p) => [p.from, p.to, p.newLeads]), [["2026-10-26", "2026-10-31", 1], ["2026-12-01", "2026-12-17", 1]], "from the first call on; a month without anything due isn't in it");
});

test("days off are named, and a time without a working day says which one was the last", () => {
  const leads = [lead("12-01 08:00", { touches: [call("12-01 09:00")] })];
  const holidays = (from: string, to: string, now = "12-28 12:00") => { const s = score(leads, from, to, "day", now); return [s.holidays, s.workdayBefore]; };
  assert.deepEqual(holidays("12-21", "12-27"), [["2026-12-24", "2026-12-25"], null]);
  assert.deepEqual(holidays("12-24", "12-27"), [["2026-12-24", "2026-12-25"], "2026-12-23"]);
  assert.deepEqual(holidays("12-19", "12-20"), [[], "2026-12-18"], "a weekend");
  assert.deepEqual(holidays("12-21", "12-23"), [[], null]);
});

test("weeks start on a Monday, cut off at the days asked for", () => {
  const leads = [lead("12-08 08:00", { touches: [call("12-08 09:00")] }), lead("12-16 08:00", { touches: [call("12-16 09:00")] })];
  assert.deepEqual(score(leads, "12-09", "12-17", "week").periods.map((p) => [p.from, p.to]), [["2026-12-09", "2026-12-13"], ["2026-12-14", "2026-12-17"]]);
});

test("nothing is scored before the first call in Kilo, at weekends or on holidays, and today only what is over", () => {
  const leads = [lead("12-01 08:00"), lead("12-14 08:00", { touches: [call("12-14 14:00")] })];
  const s = score(leads, "12-01", "12-14", "day", "12-14 15:00");
  assert.deepEqual([s.since, s.total.from, s.periods.length], ["2026-12-14", "2026-12-14", 1]);
  assert.deepEqual([s.total.duties.new.morning.missed, s.total.duties.new.afternoon.done], [1, 1]);
  assert.equal(score([lead("12-21 08:00", { touches: [call("12-21 09:00")] })], "12-21", "12-21", "day", "12-21 13:00").total.duties.new.afternoon.open, 1);
  const weekend = score([lead("12-01 08:00", { touches: [them("12-01 08:01", "text", { asks: "no" }), call("12-14 10:00"), call("12-19 10:00"), call("12-24 10:00")] })], "12-14", "12-24");
  assert.equal(weekend.total.calls.morning.made, 1);
  assert.deepEqual(score([lead("12-01 08:00")], "12-01", "12-24"), { ...score([], "12-01", "12-24"), since: null, periods: [], slips: [] }, "nobody has ever called: nothing to score");
});
