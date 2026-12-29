/**
 * Picking the tasks for the list, through the real door, on made-up tasks (no network, no database).
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/changes/task-picks.test.ts
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import type { TaskPick, TasksToday } from "../../team/task-picks";
import type { Json, Read } from "../look-ups/read";
import { missing } from "../look-ups/read";
import { salesLookUps } from "../look-ups/sales";
import { taskPickTools } from "./task-picks";
import { testDoor } from "./test-door";

const NOW = "2026-12-29T17:00:00.000Z";
const id = (n: number) => `0000000${n}-2222-4333-8444-555555555555`;
type Person = TasksToday["people"][number];
type Task = Person["tasks"][number];
const task = (n: number, title: string, over: Partial<Task> = {}): Task => ({ id: id(n), title, due: "2026-12-08", says: "3 weeks late", isLate: true, hard: false, status: "open", waitingOn: null, details: null, madeBy: "Tony", madeOn: "2026-12-01", onListBefore: [], ...over });
const SIX = [
  task(1, "Get the office Mac set up for the front desk", { details: "Password is with Sam" }),
  task(2, "Call the nine members on the old app", { says: "2 weeks late", due: "2026-12-10", onListBefore: ["2026-12-24", "2026-12-28"] }),
  task(3, "Order towels", { says: "due today", due: "2026-12-29", hard: true, isLate: false }),
  task(4, "Sign the operating agreement", { status: "blocked", waitingOn: "Sam: the lawyer's draft" }),
  task(5, "Fix the locker light", { says: "no date", due: null, isLate: false, madeBy: null }),
  task(6, "Post the class schedule", { status: "in_progress" }),
];
const person = (name: string, tasks: Task[], over: Partial<Person> = {}): Person => ({ userId: `u-${name.toLowerCase()}`, name, pick: "yet", unreadable: null, open: tasks.length, toPick: Math.min(3, tasks.length), picks: [], tasks, ...over });
let people: Person[] = [];
let membersPick = "done";
let saved: { day: string; by: string; picks: TaskPick[] }[] = [];
let isBroken = false;
const read: Read = (page, query = {}) => {
  if (page === "tasks/today" && isBroken) return Promise.reject(new Error("the database didn't answer"));
  const pages: Record<string, Json> = {
    "sales-process": { view: "list", asOf: NOW, columns: [{ title: "Day 1", total: 1, left: 1, allCalled: false, leads: [] }] },
    "member-list": { view: "today", asOf: NOW, day: "2026-12-29", pick: membersPick, unreadable: null, nobody: false, payments: [], picks: [], repliesFrom: NOW, replies: [], talked: [] },
    "tasks/today": { asOf: NOW, day: "2026-12-29", people },
  };
  const data = pages[page] as unknown;
  assert.deepEqual(missing(page, data), [], `${page} ${JSON.stringify(query)}`);
  return Promise.resolve(data);
};
const { ask, list } = testDoor([
  ...salesLookUps(read).filter((t) => t.name === "call_list"),
  ...taskPickTools({
    read,
    saveTaskPicks: (day, picks, by) => {
      saved.push({ day, by, picks });
      const savedFor = [...new Set(picks.map((p) => p.ownerId))];
      const asPicked = ({ taskId, label, why }: TaskPick) => {
        const { title, says } = SIX.find((t) => t.id === taskId)!;
        return { taskId, title, label, why, state: "open" as const, says };
      };
      people = people.map((p) => (savedFor.includes(p.userId) ? { ...p, pick: "done", picks: picks.filter((c) => c.ownerId === p.userId).map(asPicked) } : p));
      return Promise.resolve({ savedFor });
    },
  }),
]);
const pick = (n: number, name = "Office Mac computer") => ({ task: id(n), name, why: "The front desk waits for it" });

beforeEach(() => {
  people = [person("Dana", SIX)];
  membersPick = "done";
  saved = [];
  isBroken = false;
});

test("nobody chose yet: call_list asks for it, with every open task and how to choose, and sends nothing before", async () => {
  const { text, isError } = await ask("call_list");
  assert.equal(isError, false, text);
  assert.match(text, /^DON'T SEND ANYTHING YET\. Today's tasks for Dana aren't picked, [\s\S]*\n2\. task_picks: save your choice\. It answers with the whole message/);
  assert.match(text, /\nCHOOSE EXACTLY 3 OF DANA'S 6:\n- Get the office Mac/);
  for (const card of [
    `- Get the office Mac set up for the front desk | due Tue, Dec 8 (3 weeks late) | made by Tony Tue, Dec 1 | details: Password is with Sam | id ${id(1)}`,
    `- Call the nine members on the old app | due Thu, Dec 10 (2 weeks late) | made by Tony Tue, Dec 1 | on the list before: Thu, Dec 24, Mon, Dec 28 | id ${id(2)}`,
    `- Order towels | due Tue, Dec 29 (today) | HARD DEADLINE | made by Tony Tue, Dec 1 | id ${id(3)}`,
    `- Sign the operating agreement | due Tue, Dec 8 (3 weeks late) | WAITING ON Sam: the lawyer's draft | made by Tony Tue, Dec 1 | id ${id(4)}`,
    `- Fix the locker light | no date | made Tue, Dec 1 | id ${id(5)}`,
    `- Post the class schedule | due Tue, Dec 8 (3 weeks late) | being worked on | made by Tony Tue, Dec 1 | id ${id(6)}`,
  ]) assert.ok(text.includes(`${card}\n`), card);
  assert.match(text, /Only if that fails, and trying it again doesn't help:\nSEND THIS, word for word, as one message:\n[\s\S]*\nTasks \(Dana\): not picked yet today, 6 open\n\nWrote back/);
  assert.doesNotMatch(text, /undefined|null/);
  assert.match((await ask("call_list", { picture: true })).text, /once everything is picked, call this again with picture = true/);
});

test("members come first, and their answer leads on to the tasks", async () => {
  membersPick = "yet";
  const { text } = await ask("call_list");
  assert.match(text, /^DON'T SEND ANYTHING YET\. Today's four members[\s\S]*member_picks: save your choice\. It answers with what comes next: today's tasks are picked after the members\./);
  assert.doesNotMatch(text, /CHOOSE EXACTLY/);
  people = [];
  assert.match((await ask("call_list")).text, /member_picks: save your choice\. It answers with the whole message, and that is what you send\./);
});

test("saved in the order chosen, and the finished message comes back with the tasks as a section of their own", async () => {
  const { text, isError } = await ask("task_picks", { picks: [pick(3, "Order towels ✅"), pick(1, "Office Mac  computer."), pick(2, "Call 9 old-app members")] });
  assert.equal(isError, false, text);
  assert.equal(saved.length, 1);
  assert.match(saved[0]!.by, /^grok:/);
  assert.deepEqual([saved[0]!.day, saved[0]!.picks.map((p) => [p.place, p.taskId, p.label, p.ownerId])], ["2026-12-29", [[1, id(3), "Order towels", "u-dana"], [2, id(1), "Office Mac computer", "u-dana"], [3, id(2), "Call 9 old-app members", "u-dana"]]]);
  assert.match(text, /^Saved\.\n\nSEND THIS, word for word, as one message:\nTuesday, 9:00 AM\n\n🔲 Day 1: 1 lead\n\nMembers: all done\n✅ Payments: clear\n\nTasks \(Dana\): 3 to do, 6 open\n🔲 Order towels: due today\n🔲 Office Mac computer: 3 weeks late\n🔲 Call 9 old-app members: 2 weeks late\n\nWrote back yesterday and today\n💬 Nobody yet\n\n/);
  assert.match(text, new RegExp(`DANA'S TASKS OF TODAY[^\\n]*\\n- Order towels: due today\\. The task: "Order towels"\\. Picked because: The front desk waits for it \\| id ${id(3)}\\n`));
  assert.match(text, /task_update with its id, a call for each/);
});

test("anything that doesn't fit is refused in words it can act on, and nothing is saved", async () => {
  for (const [picks, why] of [
    [[pick(1), pick(2)], /exactly 3 of Dana's tasks, and you passed 2/],
    [[pick(1), pick(1), pick(2)], /a task is on it twice/],
    [[pick(1), pick(2), pick(9)], /isn't one of the open tasks/],
    [[pick(1), pick(2), pick(3, "Set up the office Mac computer")], /a name of 1 to 4 words[^\n]*"Set up the office Mac computer"/],
    [[pick(1), pick(2), pick(3, "✅✅✅")], /a name of 1 to 4 words/],
  ] as const) {
    const { text, isError } = await ask("task_picks", { picks });
    assert.equal(isError, true, text);
    assert.match(text, /Nothing was saved/);
    assert.match(text, why);
  }
  assert.deepEqual(saved, []);
});

test("once a day: a second choice changes nothing", async () => {
  await ask("task_picks", { picks: [pick(1, "One"), pick(2, "Two"), pick(3, "Three")].map((p) => ({ ...p, name: `Task ${p.name}` })) });
  const { text } = await ask("task_picks", { picks: [pick(4), pick(5), pick(6)] });
  assert.match(text, /^Today's tasks were picked already, so yours weren't saved/);
  assert.match(text, /🔲 Task One: 3 weeks late/);
  assert.equal(saved.length, 1);
});

test("two founders: each three of their own, and only from whoever has none yet", async () => {
  people = [person("Dana", SIX.slice(0, 4)), person("Sam", SIX.slice(4)), person("Lee", [])];
  const { text } = await ask("call_list");
  assert.match(text, /Today's tasks for Dana and Sam aren't picked/);
  assert.match(text, /CHOOSE EXACTLY 3 OF DANA'S 4:[\s\S]*CHOOSE EXACTLY 2 OF SAM'S 2:/);
  assert.match(text, /\nTasks \(Lee\): none open\n/);
  assert.match((await ask("task_picks", { picks: [pick(1), pick(2), pick(3)] })).text, /exactly 2 of Sam's tasks, and you passed 0/);
  const done = await ask("task_picks", { picks: [pick(5, "Locker light"), pick(1), pick(6, "Class schedule"), pick(2), pick(3)] });
  assert.equal(done.isError, false, done.text);
  assert.deepEqual(saved[0]!.picks.map((p) => [p.ownerId, p.place, p.taskId]), [["u-dana", 1, id(1)], ["u-dana", 2, id(2)], ["u-dana", 3, id(3)], ["u-sam", 1, id(5)], ["u-sam", 2, id(6)]]);
  assert.match(done.text, /Tasks \(Dana\): 3 to do, 4 open\n[\s\S]*\n\nTasks \(Sam\): 2 to do\n/);
});

test("nothing open, nobody's tasks on the list, or too early: nothing to pick, and the list goes out", async () => {
  for (const [now, part] of [[[person("Dana", [])], /\n\nTasks \(Dana\): none open\n\nWrote back/], [[], /Payments: clear\n\nWrote back/], [[person("Dana", SIX, { pick: "early" })], /Tasks \(Dana\): picked in the morning, 6 open\n/]] as const) {
    people = [...now];
    const { text } = await ask("call_list");
    assert.match(text, /^SEND THIS, word for word/);
    assert.match(text, part);
    assert.match((await ask("task_picks", { picks: [pick(1)] })).text, /there is no task to choose now/);
  }
});

test("when the tasks or the choice can't be read, the rest goes out and nobody picks again", async () => {
  people = [person("Dana", SIX, { pick: "unreadable", unreadable: "the table isn't there" })];
  const { text } = await ask("call_list");
  assert.match(text, /^SEND THIS, word for word[\s\S]*Tasks \(Dana\): today's couldn't be read, 6 open\n[\s\S]*can't be read \(the table isn't there\)\. Don't pick any now/);
  assert.match((await ask("task_picks", { picks: [pick(1)] })).text, /Nothing was saved: what was picked today can't be read/);
  isBroken = true;
  const broken = await ask("call_list");
  assert.equal(broken.isError, false);
  assert.match(broken.text, /\n\nMembers: all done\n✅ Payments: clear\n\nTasks: couldn't be read\n\nWrote back[\s\S]*The tasks couldn't be read: the database didn't answer\. Send the message as it is/);
  assert.deepEqual(saved, []);
});

test("asked to see it, the picture has them too; and what it is told names no founder", async () => {
  await ask("task_picks", { picks: [pick(1), pick(2), pick(3)] });
  const later = [{ state: "done", says: "done" }, { state: "off", says: "moved to Mon" }, {}] as const;
  people = people.map((p) => ({ ...p, picks: p.picks.map((t, i) => ({ ...t, ...later[i] })) }));
  assert.equal((await ask("call_list", { picture: true })).pictures.length, 1);
  const tools = await list();
  assert.deepEqual(tools.map((t) => [t.name, t.annotations.readOnlyHint]), [["call_list", true], ["task_picks", false]]);
  assert.doesNotMatch(JSON.stringify(tools), /David|Richie|Tony/);
});
