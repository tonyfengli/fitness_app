/**
 * How a founder's tasks read on the sales list (no network, no database). Everyone and everything here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/team/task-list.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Picked, TasksNow } from "./task-list";
import { dueSays, standOf, tasksText } from "./task-list";
import { peopleOnList } from "./task-picks";

const TODAY = "2026-12-29";
const nine = (day: string) => new Date(`${day}T09:00:00-08:00`);
const picked: Picked = { label: "Office Mac", status: "open", ownerId: "u-ada", chosenFor: "u-ada", dueAt: nine("2026-12-08"), wasDueAt: nine("2026-12-08") };
const stand = (over: Partial<Picked>) => standOf({ ...picked, ...over }, TODAY, (id) => (id === "u-ben" ? "Ben" : undefined));
const line = (label: string, says: string, state: TasksNow["picks"][number]["state"] = "open") => ({ label, says, state });
const tasks: TasksNow = { name: "Ada", pick: "done", open: 7, picks: [] };

test("when it is due, from weeks late to no date at all", () => {
  for (const [day, says] of [
    ["2026-12-08", "3 weeks late"], ["2026-12-14", "2 weeks late"], ["2026-12-15", "2 weeks late"], ["2026-12-16", "13 days late"], ["2026-12-28", "1 day late"],
    ["2026-12-29", "due today"], ["2026-12-30", "due tomorrow"], ["2026-12-31", "due Thu"], ["2027-01-04", "due Mon"], ["2027-01-05", "due Jan 5"], ["2027-03-01", "due Mar 1"],
  ] as const) assert.equal(dueSays(nine(day), TODAY), says, day);
  assert.equal(dueSays(null, TODAY), "no date");
  assert.equal(dueSays(new Date("2026-12-29T23:59:00-08:00"), TODAY), "due today"); // the day in Anaheim, not in London
  assert.equal(dueSays(new Date("2027-07-01T00:30:00-07:00"), "2027-07-01"), "due today");
});

test("a tick is only for what was done; what was moved, handed on or dropped is off for today", () => {
  assert.deepEqual(stand({}), { state: "open", says: "3 weeks late" });
  assert.deepEqual(stand({ status: "in_progress" }), { state: "open", says: "3 weeks late" });
  assert.deepEqual(stand({ status: "blocked" }), { state: "open", says: "3 weeks late" });
  assert.deepEqual(stand({ status: "done" }), { state: "done", says: "done" });
  assert.deepEqual(stand({ status: "done", ownerId: "u-ben" }), { state: "done", says: "done" }); // somebody did it all the same
  assert.deepEqual(stand({ status: "cancelled" }), { state: "off", says: "dropped" });
  assert.deepEqual(stand({ status: "declined" }), { state: "off", says: "dropped" });
  assert.deepEqual(stand({ ownerId: "u-ben" }), { state: "off", says: "now with Ben" });
  assert.deepEqual(stand({ ownerId: "u-gone" }), { state: "off", says: "now with someone else" });
  assert.deepEqual(stand({ ownerId: null }), { state: "off", says: "nobody has it now" });
  assert.deepEqual(stand({ dueAt: nine("2027-01-04") }), { state: "off", says: "moved to Mon" });
  assert.deepEqual(stand({ dueAt: nine("2026-12-30") }), { state: "off", says: "moved to tomorrow" });
  assert.deepEqual(stand({ dueAt: null }), { state: "off", says: "no date any more" });
  assert.deepEqual(stand({ dueAt: nine(TODAY) }), { state: "open", says: "due today" }); // moved to today is still to do today
});

test("picked because it is due soon isn't moved, and a day given to one without counts as moved", () => {
  const soon = nine("2026-12-30");
  assert.deepEqual(stand({ dueAt: soon, wasDueAt: soon }), { state: "open", says: "due tomorrow" });
  assert.deepEqual(stand({ dueAt: null, wasDueAt: null }), { state: "open", says: "no date" });
  assert.deepEqual(stand({ dueAt: nine("2027-01-12"), wasDueAt: null }), { state: "off", says: "moved to Jan 12" });
});

test("the section, the way it was agreed, in the morning and later", () => {
  const picks = [line("Office Mac computer", "3 weeks late"), line("Call 9 old-app members", "2 weeks late"), line("Operating agreement", "2 weeks late")];
  assert.equal(tasksText({ ...tasks, picks }), "Tasks (Ada): 3 to do, 7 open\n🔲 Office Mac computer: 3 weeks late\n🔲 Call 9 old-app members: 2 weeks late\n🔲 Operating agreement: 2 weeks late");
  const later = [line("Office Mac computer", "done", "done"), line("Call 9 old-app members", "moved to Mon", "off"), picks[2]!];
  assert.equal(tasksText({ ...tasks, open: 6, picks: later }), "Tasks (Ada): 1 of 2 done, 6 open\n✅ Office Mac computer: done\n➖ Call 9 old-app members: moved to Mon\n🔲 Operating agreement: 2 weeks late");
});

test("every other state is said in one line", () => {
  const says = (over: Partial<TasksNow>) => tasksText({ ...tasks, ...over }).split("\n")[0]!.replace("Tasks (Ada): ", "");
  const done = line("A", "done", "done");
  assert.equal(says({ picks: [line("A", "no date")], open: 1 }), "1 to do"); // not "1 to do, 1 open"
  assert.equal(says({ picks: [done, line("B", "x"), line("C", "x")], open: 13 }), "1 of 3 done, 13 open");
  assert.equal(says({ picks: [done, done, line("C", "x")], open: 1 }), "2 of 3 done"); // the open one is on the list
  assert.equal(says({ picks: [line("A", "x"), line("B", "moved to Mon", "off")], open: 4 }), "1 to do, 4 open");
  assert.equal(says({ picks: [done], open: 4 }), "all done, 4 open");
  assert.equal(says({ picks: [done], open: 0 }), "all done");
  assert.equal(says({ picks: [done, line("B", "dropped", "off")], open: 4 }), "none left today, 4 open");
  assert.equal(says({ pick: "yet" }), "not picked yet today, 7 open");
  assert.equal(says({ pick: "early" }), "picked in the morning, 7 open");
  assert.equal(says({ pick: "unreadable" }), "today's couldn't be read, 7 open");
  assert.equal(says({ pick: "yet", open: 0 }), "none open");
  assert.equal(says({ pick: "early", open: 0 }), "none open");
});

test("whose tasks are on it is a setting: nobody's without it, and a name that is nobody's is said", () => {
  const all = ["Ada One", "Ben Two", "Ben Three"].map((name, i) => ({ userId: `u${i}`, name, aliases: i === 2 ? ["Bee"] : [], slackUserId: null }));
  const names = (setting?: string) => peopleOnList(all, setting).map((p) => p.name);
  assert.deepEqual(names(""), []);
  assert.deepEqual(names(" , "), []);
  assert.deepEqual(names("ada"), ["Ada One"]);
  assert.deepEqual(names(" Bee, Ada ,Ada"), ["Ben Three", "Ada One"]);
  assert.throws(() => names("Ada, Cy"), /says "Cy", which isn't the first name of one founder/);
  assert.throws(() => names("Ben"), /says "Ben"/); // two of them
});
