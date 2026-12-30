/**
 * Tests for the task tools (no network, no database): what they ask of the task library, and what the
 * assistant is told. People and tasks are invented; the library's own rules are not repeated here.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/*.test.ts src/lib/mcp/look-ups/*.test.ts src/lib/mcp/changes/*.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Answer, Caller } from "../gym-mcp";
import type { TeamTasks } from "./tasks";
import { TeamRuleError } from "../../team/tasks";
import { AskError } from "../gym-mcp";
import { dueTime } from "./days";
import { taskTools } from "./tasks";
import { FOUNDERS } from "./test-door";

type Task = NonNullable<Awaited<ReturnType<TeamTasks["getTask"]>>>;

const GROK: Caller = { id: "grok", owner: "Tony", traceId: "ab".repeat(16) };
const ACTOR = { kind: "person", userId: "u-tony", traceId: `grok:${GROK.traceId}` };
const ID = "11111111-2222-4333-8444-555555555555";
const FAR = "2036-05-01"; // a Thursday, in daylight time
const FAR_9AM = new Date("2036-05-01T16:00:00Z");

const SIGN: Task = {
  id: ID, businessId: "b", title: "Get quotes for the sign", details: "Two shops", context: null, ownerId: "u-tony", creatorId: "u-dana", workflowKey: null, status: "open", dueAt: null, hardDeadline: false,
  nudgeAt: null, nudgeSetBy: null, blockedOnId: null, blockedReason: null, nextCheckAt: null, source: "meeting", sourceRef: "1", createdAt: new Date(), updatedAt: new Date(), completedAt: null,
};

const words = (answer: string | Answer) => (typeof answer === "string" ? answer : answer.text);

/** The two tools on a made-up list that holds one task; `did` is what they asked of the library */
function setup(over: Partial<Task> = {}, broken?: Error, remindersPaused = false, onList: string | null = null) {
  const task: Task = { ...SIGN, ...over };
  const made: Task[] = [];
  const did: unknown[][] = [];
  const said: string[] = [];
  const change = (name: string, to: Partial<Task>) => (_task: Task, actor: unknown, channel: unknown, ...rest: unknown[]) => {
    assert.deepEqual([actor, channel], [ACTOR, "system"], name);
    did.push([name, ...rest.filter((r) => r !== undefined)]);
    return broken ? Promise.reject(broken) : Promise.resolve({ ...task, ...to });
  };
  const team = {
    remindersPaused,
    founders: () => Promise.resolve(FOUNDERS),
    recordActivity: (a: { summary: string; userId: string }) => (said.push(`${a.userId}: ${a.summary}`), Promise.resolve()),
    getTask: (id: string) => Promise.resolve(id === ID ? task : null),
    findTask: (source: string, ref: string) => Promise.resolve(made.find((m) => m.source === source && m.sourceRef === ref) ?? null),
    createTasks: ([asked]: Partial<Task>[], actor: unknown, channel: unknown) => {
      assert.deepEqual([actor, channel], [ACTOR, "system"]);
      if (made.some((m) => m.sourceRef === asked?.sourceRef)) return Promise.resolve([]);
      made.push({ ...SIGN, details: null, ...asked });
      return Promise.resolve(made.slice(-1));
    },
    complete: change("complete", { status: "done" }), cancel: change("cancel", { status: "cancelled" }), decline: change("decline", { status: "declined" }), reopen: change("reopen", { status: "open" }),
    start: change("start", { status: "in_progress" }), block: change("block", { status: "blocked", blockedReason: "the city" }), unblock: change("unblock", { status: "open" }),
    changeDeadline: change("changeDeadline", { dueAt: FAR_9AM }), setDeadline: change("setDeadline", { dueAt: null }), reassign: change("reassign", { ownerId: "u-dana" }), unassign: change("unassign", { ownerId: null }),
    edit: change("edit", { title: "Get three quotes" }), addNote: change("addNote", {}),
    nameOnList: () => Promise.resolve(onList), renameOnList: (id: string, name: string) => (did.push(["renameOnList", id, name]), Promise.resolve()),
  } as unknown as TeamTasks;
  const [create, update] = taskTools(team);
  return { made, did, said, create: async (args: Record<string, unknown>) => words(await create!.run(args, GROK)), update: async (args: Record<string, unknown>) => words(await update!.run({ id: ID, ...args }, GROK)) };
}

test("a day is 9 AM in Anaheim, a time is that time, summer and winter", () => {
  const now = new Date("2027-01-01T03:00:00Z"); // 7 PM on Dec 31 in Anaheim
  const utc = (said: string) => dueTime(said, now).toISOString();
  assert.equal(utc("2027-01-15"), "2027-01-15T17:00:00.000Z");
  assert.equal(utc("2027-07-15"), "2027-07-15T16:00:00.000Z");
  assert.equal(utc("2027-07-15T18:30"), "2027-07-16T01:30:00.000Z");
  assert.equal(utc("2027-01-01T00:05"), "2027-01-01T08:05:00.000Z");
  assert.equal(utc("2027-11-07T01:30"), "2027-11-07T09:30:00.000Z"); // that night has two 1:30s: a real one either way
  assert.equal(utc("2026-12-31"), "2026-12-31T17:00:00.000Z"); // today still counts, though 9 AM is past
  assert.equal(utc("2026-12-31T19:30"), "2027-01-01T03:30:00.000Z");
  for (const past of ["2026-12-30", "2026-12-31T18:59", "2025-12-31"]) assert.throws(() => dueTime(past, now), /has already passed\. It is Thu, Dec 31, 7:00 PM, 2026, in Anaheim/, past);
  for (const unreal of ["2027-02-29", "2027-04-31", "2027-13-01", "2027-00-10", "2027-03-14T02:30", "2027-01-05T24:30", "2027-01-05T12:60"]) assert.throws(() => dueTime(unreal, now), /isn't a real day or time/, unreal);
});

test("a new task is the founder's own, with only what was said about it", async () => {
  const { create, made, said } = setup();
  const answer = await create({ title: "  Send the  save-call list ", owner: "dee", due: FAR, details: "October's" });
  const { title, details, ownerId, creatorId, dueAt, hardDeadline, source } = made[0]!;
  assert.deepEqual({ title, details, ownerId, creatorId, dueAt, hardDeadline, source }, { title: "Send the save-call list", details: "October's", ownerId: "u-dana", creatorId: "u-tony", dueAt: FAR_9AM, hardDeadline: false, source: "grok" });
  assert.equal(answer, `Added: Send the save-call list — Dana — due Thu, May 1, 2036 — id ${ID}\nDana hasn't been told: nobody is messaged about this.`);
  assert.deepEqual(said, ['u-tony: Created the task "Send the save-call list" (through Grok)']);

  assert.match(await create({ title: "Fix the front door" }), /— unassigned — no date — id .+\nNobody has it yet: it waits in Unassigned/);
  assert.match(await create({ title: "Order towels", owner: "nobody" }), /— unassigned —/);
  assert.match(await create({ title: "Call the bank", owner: "me", due: `${FAR}T15:30`, hard_deadline: true }), /^Added: Call the bank — Tony — due Thu, May 1, 2036, 3:30 PM \(hard deadline\) — id \S+$/);
  assert.deepEqual(made.slice(1).map((m) => [m.ownerId, m.dueAt, m.hardDeadline]), [[null, null, false], [null, null, false], ["u-tony", new Date("2036-05-01T22:30:00Z"), true]]);
});

test("the same task twice in a day is one; another owner, day or title is another", async () => {
  const { create, made, said } = setup();
  await create({ title: "Call the landlord", owner: "Tony", due: FAR });
  assert.match(await create({ title: "call the Landlord!", owner: "me", due: `${FAR}T09:00`, details: "again" }), /^Not added again: it was already added at .+\nThe task: Call the landlord — Tony — .+\n.+task_update with reopen/);
  assert.equal(made.length, 1);
  assert.equal(said.length, 1);
  for (const other of [{ title: "Call the landlord", owner: "Sam", due: FAR }, { title: "Call the landlord", owner: "me" }, { title: "Call the landlord back", owner: "me", due: FAR }]) await create(other);
  assert.equal(made.length, 4);
  assert.ok(made.every((m) => m.sourceRef.length <= 120));
});

test("a new task that isn't clear is refused, with what to do about it", async () => {
  const { create, made } = setup();
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ title: "Call the landlord", owner: "Zelda" }, /"Zelda" isn't one of the founders, .+ Use a first name: Tony, Dana, Sam\./],
    [{ title: "Call the landlord", owner: "Sample" }, /isn't one of the founders/],
    [{ title: "Call the landlord", hard_deadline: true }, /a hard deadline needs its day/],
    [{ title: "Call the landlord", due: "2020-01-01" }, /has already passed/],
    [{ title: "  a  " }, /needs a title/],
  ];
  for (const [args, why] of cases) await assert.rejects(create(args), (err) => err instanceof AskError && err.message.startsWith("Nothing was changed: ") && why.test(err.message), JSON.stringify(args));
  assert.equal(made.length, 0);
});

test("each change asks the library for exactly that, and says what changed", async () => {
  const state = (now: string) => `${now} — id ${ID}`;
  const cases: [Record<string, unknown>, unknown[], string, Partial<Task>?][] = [
    [{ action: "complete", text: "all in" }, ["complete", "all in"], `Completed: ${state("Get quotes for the sign — Tony — no date (done)")}`],
    [{ action: "cancel" }, ["cancel"], `Cancelled: ${state("Get quotes for the sign — Tony — no date (cancelled)")}`],
    [{ action: "decline", text: "not mine" }, ["decline", "not mine"], `Declined: ${state("Get quotes for the sign — Tony — no date (declined)")}`],
    [{ action: "reopen" }, ["reopen"], `Reopened: ${state("Get quotes for the sign — Tony — no date")}`, { status: "done" }],
    [{ action: "start" }, ["start"], `Started: ${state("Get quotes for the sign — Tony — no date (in progress)")}`],
    [{ action: "block", text: "the city", person: "Sam" }, ["block", "u-sam", "the city"], `Blocked: ${state("Get quotes for the sign — Tony — no date (blocked, waiting on: the city)")}`],
    [{ action: "block", text: "the city" }, ["block", null, "the city"], `Blocked: ${state("Get quotes for the sign — Tony — no date (blocked, waiting on: the city)")}`],
    [{ action: "unblock" }, ["unblock"], `Unblocked: ${state("Get quotes for the sign — Tony — no date")}`, { status: "blocked" }],
    [{ action: "move", due: FAR, text: "after the holidays" }, ["changeDeadline", FAR_9AM, "after the holidays"], `Moved from no date to Thu, May 1, 2036: ${state("Get quotes for the sign — Tony — due Thu, May 1, 2036")}`],
    [{ action: "move", due: "none" }, ["setDeadline", { dueAt: null }], `Moved from Thu, May 1, 2036 to no date: ${state("Get quotes for the sign — Tony — no date")}`, { dueAt: FAR_9AM }],
    [{ action: "hand_off", person: "Dana" }, ["reassign", "u-dana"], `Handed off from Tony to Dana: ${state("Get quotes for the sign — Dana — no date")}\nDana hasn't been told: nobody is messaged about this.`],
    [{ action: "hand_off", person: "nobody", text: "no time" }, ["unassign", "no time"], `Handed off from Tony to unassigned: ${state("Get quotes for the sign — unassigned — no date")}`],
    [{ action: "edit", title: "Get three quotes" }, ["edit", { title: "Get three quotes", details: undefined }], `Edited (it was "Get quotes for the sign"): ${state("Get three quotes — Tony — no date")}`],
    [{ action: "note", text: "First said $900" }, ["addNote", "First said $900"], `Added a note to: ${state("Get quotes for the sign — Tony — no date")}`],
  ];
  for (const [args, asked, answer, task] of cases) {
    const { update, did, said } = setup(task);
    assert.equal(await update(args), answer);
    assert.deepEqual(did, [asked]);
    assert.equal(said.length, 1);
    assert.match(said[0]!, /^u-tony: .+ the task "Get (quotes for the sign|three quotes)" \(through Grok\)$/);
  }
});

test("a task on today's sales list gets its new short name there too, or the assistant is told to give one", async () => {
  const both = setup({}, undefined, false, "Sign quotes");
  assert.match(await both.update({ action: "edit", title: "Get three quotes", list_name: "Three sign quotes." }), /^Edited \(it was "Get quotes for the sign"\): [^\n]*\nOn today's sales list it is "Three sign quotes" now \(it was "Sign quotes"\)\.$/);
  assert.deepEqual(both.did, [["edit", { title: "Get three quotes", details: undefined }], ["renameOnList", ID, "Three sign quotes"]]);
  const titleOnly = setup({}, undefined, false, "Sign quotes");
  assert.match(await titleOnly.update({ action: "edit", title: "Get three quotes" }), /\nToday's sales list still calls it "Sign quotes"\.[^\n]*call this again now with list_name alone, without asking\.$/);
  assert.equal(titleOnly.did.length, 1);
  const nameOnly = setup({}, undefined, false, "Sign quotes");
  assert.match(await nameOnly.update({ action: "edit", list_name: "Three sign quotes" }), /^Edited: Get quotes for the sign — [^\n]*\nOn today's sales list it is "Three sign quotes" now/);
  assert.deepEqual(nameOnly.did, [["renameOnList", ID, "Three sign quotes"]]);
  const notOnIt = setup();
  assert.doesNotMatch(await notOnIt.update({ action: "edit", title: "Get three quotes", list_name: "Three sign quotes" }), /list/);
  await assert.rejects(notOnIt.update({ action: "edit", list_name: "Three sign quotes" }), /Nothing was changed: this task isn't on today's sales list/);
  await assert.rejects(both.update({ action: "edit", title: "Get three quotes", list_name: "Get all three of the quotes" }), /Nothing was changed: the name on the list takes 1 to 4 words/);
  await assert.rejects(both.update({ action: "complete", list_name: "Sign" }), /complete doesn't use list_name/);
});

test("a change that can't use everything it was given is refused before anything is touched", async () => {
  const { update, did, said } = setup();
  const cases: [Record<string, unknown>, RegExp][] = [
    [{ action: "move" }, /move needs due/],
    [{ action: "hand_off" }, /hand_off needs person/],
    [{ action: "block", person: "Sam" }, /block needs text/],
    [{ action: "decline" }, /decline needs text/],
    [{ action: "note", text: "  " }, /note needs text/],
    [{ action: "edit" }, /edit needs a new title, new details or a new name on the list/],
    [{ action: "complete", due: FAR }, /complete doesn't use due\. Each call makes one change/],
    [{ action: "hand_off", person: "Dana", due: FAR, title: "New" }, /hand_off doesn't use due or title/],
    [{ action: "hand_off", person: "Zelda" }, /isn't one of the founders/],
    [{ action: "move", due: "2020-01-01" }, /has already passed/],
    [{ id: ID.replace("1", "2"), action: "complete" }, /no task has the id/],
  ];
  for (const [args, why] of cases) await assert.rejects(update(args), (err) => err instanceof AskError && err.message.startsWith("Nothing was changed: ") && why.test(err.message), JSON.stringify(args));
  assert.deepEqual([did, said], [[], []]);
});

test("the library's no is passed on with the task as it stands; a breakdown is not called a no", async () => {
  const no = setup({ hardDeadline: true, dueAt: new Date("2036-04-01T16:00:00Z") }, new TeamRuleError("This deadline can't move"));
  await assert.rejects(no.update({ action: "move", due: FAR }), (err) => err instanceof AskError && err.message === `Nothing was changed: This deadline can't move. A hard deadline is changed on the Team tab.\nThe task: Get quotes for the sign — Tony — due Tue, Apr 1, 2036 (hard deadline) — id ${ID}`);
  await assert.rejects(no.update({ action: "move", due: "none" }), /Nothing was changed: This deadline can't move/);
  assert.equal(no.did.length, 1); // taking a hard date off never reaches the library
  await assert.rejects(setup({ status: "done" }, new TeamRuleError("Task is done")).update({ action: "move", due: FAR }), /Task is done\. Reopen it first if they want it back\./);
  assert.deepEqual(no.said, []);
  await assert.rejects(setup({}, new Error("connection lost")).update({ action: "complete" }), (err) => !(err instanceof AskError) && err instanceof Error && err.message === "connection lost");
});

test("asked for what is already so, it says that and records nothing", async () => {
  for (const [args, task] of [[{ action: "hand_off", person: "me" }], [{ action: "hand_off", person: "nobody" }, { ownerId: null }], [{ action: "move", due: FAR }, { dueAt: FAR_9AM }], [{ action: "move", due: "none" }]] as [Record<string, unknown>, Partial<Task>?][]) {
    const { update, did, said } = setup(task);
    assert.match(await update(args), /^Nothing to change, it was like that already: Get quotes for the sign — /);
    assert.deepEqual([did, said], [[], []]);
  }
});

test("a reminder goes to whoever the task waits on, and is refused while the gym's reminders are off", async () => {
  const at = "2036-05-01T15:00"; // 3 PM in Anaheim, in daylight time
  const mine = setup();
  assert.match(await mine.update({ action: "remind", remind_at: at }), /^Reminder set for Tony, Thu, May 1, 2036, 3:00 PM: Get quotes for the sign — Tony/);
  assert.deepEqual(mine.did, [["setDeadline", { nudgeAt: new Date("2036-05-01T22:00:00Z") }]]);
  assert.deepEqual(mine.said, ['u-tony: Reminder set for Tony, Thu, May 1, 2036, 3:00 PM: the task "Get quotes for the sign" (through Grok)']);
  assert.match(await setup({ status: "blocked", blockedOnId: "u-dana" }).update({ action: "remind", remind_at: at }), /^Reminder set for Dana, /);
  assert.match(await setup({ nudgeAt: FAR_9AM }).update({ action: "remind", remind_at: "none" }), /^Reminder time taken off, back to the usual: /);
  assert.match(await setup({ nudgeAt: FAR_9AM }).update({ action: "remind", remind_at: FAR }), /^Nothing to change/);

  const paused = setup({}, undefined, true);
  await assert.rejects(paused.update({ action: "remind", remind_at: at }), /Nothing was changed: the gym's reminders are switched off, .+ set a reminder of your own\./);
  await assert.rejects(setup().update({ action: "remind" }), /remind needs remind_at/);
  await assert.rejects(setup().update({ action: "remind", remind_at: "2020-01-01T10:00" }), /has already passed/);
  await assert.rejects(setup({ ownerId: null }).update({ action: "remind", remind_at: at }), /nobody to remind/);
  assert.deepEqual([paused.did, paused.said], [[], []]);
});

test("a task that stands for a birthday card or a filming day says what happened there", async () => {
  const card = { source: "celebrations" };
  assert.match(await setup(card).update({ action: "complete" }), /\nIts birthday card counts as posted now\.$/);
  assert.match(await setup(card).update({ action: "cancel" }), /\nIts birthday card is skipped now\.$/);
  assert.match(await setup({ ...card, status: "done" }).update({ action: "reopen" }), /\nIts birthday card is ready to post again\.$/);
  assert.doesNotMatch(await setup(card).update({ action: "start" }), /card/);
  assert.match(await setup({ source: "content" }).update({ action: "move", due: FAR }), /filming task from the content calendar\. The calendar itself didn't change/);
  assert.doesNotMatch(await setup({ source: "content" }).update({ action: "note", text: "Bring the light" }), /calendar/);
});

test("both tools say up front that they change something, when to use them, and that nobody is messaged", () => {
  const tools = taskTools({} as TeamTasks);
  assert.deepEqual(tools.map((t) => [t.name, t.changes]), [["task_create", "adds"], ["task_update", "replaces"]]);
  for (const t of tools) {
    assert.match(t.description, /^CHANGES /);
    assert.match(t.description, /Only when the person you work for asks for it, never on your own idea/);
    assert.match(t.description, /Nobody is messaged about it/);
  }
  // Every change is explained
  const { action } = tools[1]!.input.properties as { action: { enum: string[] } };
  for (const name of action.enum) assert.match(tools[1]!.description, new RegExp(`\\b${name} = `), name);
});
