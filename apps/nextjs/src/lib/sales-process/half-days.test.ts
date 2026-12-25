import assert from "node:assert/strict";
import { test } from "node:test";

import { after, daysBetween, dueFor, endOf, firstMorningAfter, halfOf, isBefore, isHoliday, isWorkday, next, nowIn, startOf } from "./half-days";
import { at } from "./test-leads";

const ms = (when: string) => Date.parse(at(when));
const said = (h: { day: string; half: string }) => `${h.day.slice(5)} ${h.half === "morning" ? "AM" : "PM"}`;

test("working days: no weekends, and the holidays move with the year", () => {
  assert.deepEqual(["2026-12-21", "2026-12-25", "2026-12-26", "2026-12-27", "2026-12-28"].map(isWorkday), [true, false, false, false, true]);
  for (const day of ["2026-01-01", "2026-05-25", "2026-07-04", "2026-09-07", "2026-11-26", "2026-11-27", "2026-12-24", "2027-05-31", "2027-09-06", "2027-11-25", "2027-11-26", "2028-11-23"]) assert.ok(isHoliday(day), day);
  for (const day of ["2026-05-18", "2026-09-14", "2026-11-19", "2026-11-25", "2026-12-31", "2027-05-24", "2027-11-18"]) assert.ok(!isHoliday(day), day);
});

test("the half-day after this one: over the evening, the weekend and the holidays", () => {
  assert.equal(said(after({ day: "2026-12-21", half: "morning" })), "12-21 PM");
  assert.equal(said(after({ day: "2026-12-21", half: "afternoon" })), "12-22 AM");
  assert.equal(said(after({ day: "2026-12-18", half: "afternoon" })), "12-21 AM");
  assert.equal(said(after({ day: "2026-12-23", half: "afternoon" })), "12-28 AM", "Christmas Eve, Christmas and the weekend");
  assert.equal(said(after({ day: "2026-12-26", half: "morning" })), "12-28 AM", "a Saturday has no afternoon either");
  assert.equal(said(after({ day: "2026-12-31", half: "afternoon" })), "01-04 AM");
});

test("what comes in late is for the next half-day", () => {
  const due = (when: string) => said(dueFor(ms(when)));
  assert.deepEqual(["12-21 00:10", "12-21 10:59", "12-21 11:00", "12-21 15:59", "12-21 16:00", "12-21 23:50"].map(due), ["12-21 AM", "12-21 AM", "12-21 PM", "12-21 PM", "12-22 AM", "12-22 AM"]);
  assert.equal(due("12-19 10:00"), "12-21 AM", "a Saturday lead's first day is Monday");
  assert.equal(due("12-23 17:00"), "12-28 AM");
});

test("after a visit: the next working morning, or the same one after an early class", () => {
  const due = (when: string) => said(firstMorningAfter(ms(when)));
  assert.equal(due("12-21 07:00"), "12-21 AM", "a 6 AM class is called the same morning");
  assert.equal(due("12-21 08:59"), "12-21 AM");
  assert.equal(due("12-21 09:00"), "12-22 AM", "calling has begun: David rings first thing tomorrow");
  assert.equal(due("12-21 13:00"), "12-22 AM");
  assert.equal(due("12-21 18:00"), "12-22 AM");
  assert.equal(due("12-18 18:00"), "12-21 AM");
});

test("which half-day to call for now, and the next morning or afternoon", () => {
  const now = (when: string) => said(nowIn(ms(when)));
  assert.deepEqual(["12-21 06:00", "12-21 11:59", "12-21 12:00", "12-21 17:59", "12-21 18:00", "12-25 09:00"].map(now), ["12-21 AM", "12-21 AM", "12-21 PM", "12-21 PM", "12-22 AM", "12-28 AM"]);
  assert.equal(said(next("morning", ms("12-21 13:00"))), "12-22 AM");
  assert.equal(said(next("afternoon", ms("12-21 13:00"))), "12-21 PM");
  assert.equal(said(next("afternoon", ms("12-21 08:00"))), "12-21 PM");
  assert.equal(said(next("afternoon", ms("12-25 09:00"))), "12-28 PM");
});

test("where a half-day starts and ends, also when the clocks change", () => {
  const span = (day: string, half: "morning" | "afternoon") => [startOf({ day, half }), endOf({ day, half })].map((t) => new Date(t).toISOString());
  assert.deepEqual(span("2026-12-21", "morning"), [at("12-21 00:00"), at("12-21 12:00")]);
  assert.deepEqual(span("2026-12-21", "afternoon"), [at("12-21 12:00"), at("12-22 00:00")]);
  assert.deepEqual(span("2026-10-30", "afternoon"), ["2026-10-30T19:00:00.000Z", "2026-10-31T07:00:00.000Z"]);
  assert.deepEqual(span("2026-11-02", "morning"), ["2026-11-02T08:00:00.000Z", "2026-11-02T20:00:00.000Z"]);
  assert.equal(said(halfOf(at("12-21 11:59"))), "12-21 AM");
  assert.equal(said(halfOf(at("12-20 12:00"))), "12-20 PM", "a weekend has halves too, only no work");
  assert.ok(isBefore({ day: "2026-12-21", half: "morning" }, { day: "2026-12-21", half: "afternoon" }));
  assert.ok(!isBefore({ day: "2026-12-22", half: "morning" }, { day: "2026-12-21", half: "afternoon" }));
  assert.equal(daysBetween("2026-10-30", "2026-11-02"), 3);
});
