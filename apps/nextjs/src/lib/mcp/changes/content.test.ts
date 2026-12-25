/** Tests for the content calendar tool (no network, no database). Posts are made up. Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { CalendarItem, PlanLine } from "../../content/calendar";
import type { Content } from "./content";
import { ContentRuleError } from "../../content/calendar";
import { contentTools } from "./content";
import { FOUNDERS, testDoor } from "./test-door";

const PLAN = "11111111-2222-4333-8444-555555555555";
const PRACTICE = "22222222-2222-4333-8444-555555555555";
const POST = "33333333-2222-4333-8444-555555555555";
const plan = (over: Partial<PlanLine> = {}): PlanLine => ({ id: PLAN, startsOn: "2027-01-04", endsOn: "2027-01-17", fillBy: null, reviewOn: null, status: "draft", ownerId: null, owner: null, note: null, isTest: false, items: 1, ...over });
const post = (over: Partial<CalendarItem> = {}): CalendarItem => ({
  id: POST, planId: PLAN, title: "Demolition Day", postDate: "2027-01-05", category: "nurture", topicId: null, topic: null, format: "reel", notes: "Start on the wall coming down", inspirationUrl: null, boost: "no",
  filmerId: null, filmer: null, filmBy: null, status: "idea", postedUrl: null, updatedAt: "2026-12-24T00:00:00Z", ...over,
});
const PAGE = { today: "2027-01-04", plans: [], topics: [], founders: [], calendar: { plan: plan(), items: [], weeks: [], counts: { total: 7, noFilmer: 0 } } };

function setup(over: { after?: Partial<CalendarItem>; planAfter?: Partial<PlanLine>; note?: string; broken?: Error; page?: Error } = {}) {
  const did: unknown[][] = [];
  const recorded: { kind: string; subjectType: string; subjectId: string; summary: string }[] = [];
  const asPerson = (...given: unknown[]) => {
    const [actor, channel] = given;
    assert.equal((actor as { userId: string }).userId, "u-tony");
    assert.match((actor as { traceId: string }).traceId, /^grok:[0-9a-f]{32}$/);
    if (given.length > 1) assert.equal(channel, "system");
  };
  const did_ = <T>(result: T, ...what: unknown[]) => {
    did.push(what.map((w) => (w && typeof w === "object" ? Object.fromEntries(Object.entries(w).filter(([, v]) => v !== undefined)) : w)));
    return over.broken ? Promise.reject(over.broken) : Promise.resolve(result);
  };
  const gym = {
    founders: () => Promise.resolve(FOUNDERS),
    recordActivity: (a: (typeof recorded)[number]) => (recorded.push(a), Promise.resolve()),
    read: (page: string, query: unknown) => (assert.deepEqual([page, query], ["content", { plan: PLAN }]), over.page ? Promise.reject(over.page) : Promise.resolve(PAGE)),
    listPlans: (opts: unknown) => (assert.deepEqual(opts, { includeTest: true }), Promise.resolve([plan(), plan({ id: PRACTICE, isTest: true })])),
    listTopics: () => Promise.resolve([{ id: "t1", name: "Build-out", active: true }, { id: "t2", name: "Old news", active: false }]),
    getCalendar: () => Promise.resolve({ items: [post()] }),
    itemById: (id: string) => (id === POST ? Promise.resolve(post()) : Promise.reject(new ContentRuleError("That item doesn't exist"))),
    addItem: (planId: string, input: Partial<CalendarItem>, ...by: unknown[]) => (asPerson(...by), did_({ item: post({ notes: null, ...input, ...over.after }), taskNote: over.note ?? null }, "addItem", planId, input)),
    updateItem: (itemId: string, patch: unknown, ...by: unknown[]) => (asPerson(...by), did_({ item: post(over.after), taskNote: over.note ?? null }, "updateItem", itemId, patch)),
    deleteItem: (itemId: string, ...by: unknown[]) => (asPerson(...by), did_(undefined, "deleteItem", itemId)),
    createPlan: (input: Partial<PlanLine>, ...by: unknown[]) => (asPerson(...by), did_(plan(over.planAfter), "createPlan", input)),
    updatePlan: (planId: string, patch: unknown) => did_(plan(over.planAfter), "updatePlan", planId, patch),
  } as unknown as Content;
  return { ...testDoor(contentTools(gym)), did, recorded };
}

const NEW = { action: "add_post", planId: PLAN, title: "January offer", postDate: "2027-01-07", category: "convert", format: "story" };
const CALENDAR = /\n\nToday is Mon, Jan 4\.\n\nPLAN Mon, Jan 4 to Sun, Jan 17/;

test("a post is added as said, with a filming task only for someone named, and the calendar after it", async () => {
  const plain = setup();
  const { text, isError } = await plain.ask("content_update", NEW);
  assert.equal(isError, false, text);
  assert.match(text, /^Added "January offer" — Thu, Jan 7 — convert — story — idea — nobody films — boost no\.\n\nToday is/);
  assert.match(text, CALENDAR);
  assert.deepEqual(plain.did, [["addItem", PLAN, { title: "January offer", postDate: "2027-01-07", category: "convert", format: "story" }]]);
  assert.deepEqual(plain.recorded.map((r) => [r.kind, r.subjectType, r.subjectId]), [["content_changed", "post", POST]]);
  assert.match(plain.recorded[0]!.summary, /^Content calendar \(through Grok\): Added "January offer"/);

  const dana = { filmerId: "u-dana", filmer: "Dana", filmBy: "2026-12-31" };
  const filmed = setup({ after: dana });
  assert.match((await filmed.ask("content_update", { ...NEW, filmerName: "dee", topicName: "build-out" })).text, /\nDana has a filming task for it now, due Thu, Dec 31\. Dana hasn't been told: nobody is messaged about this\.\n/);
  assert.deepEqual(filmed.did[0]![2], { title: "January offer", postDate: "2027-01-07", category: "convert", format: "story", topicId: "t1", filmerId: "u-dana" });
  // No task was made, so none is spoken of
  const failed = (await setup({ after: dana, note: "Saved, but the filming task could not be updated: no" }).ask("content_update", { ...NEW, filmerName: "Dana" })).text;
  assert.match(failed, /\nSaved, but the filming task could not be updated: no\n/);
  const done = (await setup({ after: { ...dana, status: "filmed" } }).ask("content_update", { ...NEW, filmerName: "Dana", status: "filmed" })).text;
  for (const text of [failed, done]) assert.doesNotMatch(text, /has a filming task/);
});

test("a change says what was there before, and a removed post is written out whole", async () => {
  const changed = setup({ after: { postDate: "2027-01-08", filmerId: "u-tony", filmer: "Tony", filmBy: "2027-01-01", notes: null } });
  const { text } = await changed.ask("content_update", { action: "update_post", itemId: POST, postDate: "2027-01-08", filmerName: "me", notes: "none" });
  assert.match(text, /^Changed "Demolition Day" \(Tue, Jan 5\): post date from Tue, Jan 5 to Fri, Jan 8; filmed by from nobody to Tony; film by from not set to Fri, Jan 1; notes from "Start on the wall coming down" to none\.\nTony has a filming task for it now, due Fri, Jan 1\.\n\nToday/);
  assert.deepEqual(changed.did, [["updateItem", POST, { postDate: "2027-01-08", notes: "", filmerId: "u-tony" }]]);

  const gone = setup();
  assert.match((await gone.ask("content_update", { action: "remove_post", itemId: POST })).text, /^Removed "Demolition Day" — Tue, Jan 5 — nurture — reel — idea — nobody films — boost no; notes: Start on the wall coming down\.\nTo put it back, add it again/);
  assert.match(gone.recorded[0]!.summary, /notes: Start on the wall coming down/);
});

test("a plan is made for two weeks unless said otherwise, and changed by name", async () => {
  const made = setup({ planAfter: { startsOn: "2027-01-18", endsOn: "2027-01-31" } });
  assert.match((await made.ask("content_update", { action: "create_plan", startsOn: "2027-01-18", ownerName: "Dana" })).text, /^Made a plan for Mon, Jan 18 to Sun, Jan 31\./);
  assert.deepEqual(made.did, [["createPlan", { startsOn: "2027-01-18", ownerId: "u-dana", isTest: false }]]);
  const ready = setup({ planAfter: { status: "ready", ownerId: "u-dana", owner: "Dana" } });
  assert.match((await ready.ask("content_update", { action: "update_plan", planId: PLAN, planStatus: "ready", ownerName: "Dana" })).text, /^Changed the plan for Mon, Jan 4 to Sun, Jan 17: status from being filled in to ready for review; filled in by from not set to Dana\./);
  assert.deepEqual(ready.did, [["updatePlan", PLAN, { ownerId: "u-dana", status: "ready" }]]);
});

test("asked for what is already there, it says so and changes nothing", async () => {
  const { ask, did, recorded } = setup();
  assert.match((await ask("content_update", { ...NEW, title: "demolition day ", postDate: "2027-01-05" })).text, new RegExp(`^Not added again: it's already on the calendar\\. "Demolition Day" .+ itemId ${POST}$`));
  assert.match((await ask("content_update", { action: "create_plan", startsOn: "2027-01-04" })).text, new RegExp(`^Not made again: there is already a plan for Mon, Jan 4 to Sun, Jan 17\\. planId ${PLAN}$`));
  assert.deepEqual(did, []);
  assert.match((await ask("content_update", { action: "update_post", itemId: POST, status: "idea" })).text, /^Nothing to change, it was like that already/);
  assert.match((await ask("content_update", { action: "update_plan", planId: PLAN, planStatus: "draft" })).text, /^Nothing to change, the plan/);
  assert.deepEqual(recorded, []);
});

test("rehearsing, only the practice plan can be changed", async () => {
  const { ask, did } = setup();
  assert.match((await ask("content_update", { ...NEW, rehearsal: true })).text, /^Nothing was changed: that is the real plan, not the practice one/);
  assert.match((await ask("content_update", { action: "remove_post", itemId: POST, rehearsal: true })).text, /that is the real plan/);
  assert.deepEqual(did, []);
  assert.match((await ask("content_update", { action: "create_plan", startsOn: "2027-01-04", rehearsal: true })).text, new RegExp(`already a practice plan .+ planId ${PRACTICE}$`));
  await ask("content_update", { action: "create_plan", startsOn: "2027-02-01", rehearsal: true });
  assert.deepEqual(did, [["createPlan", { startsOn: "2027-02-01", isTest: true }]]);
});

test("a change that isn't clear is refused before anything is touched", async () => {
  const { ask, did, recorded } = setup();
  const { category: _category, ...noCategory } = NEW;
  for (const [args, why] of [
    [noCategory, /add_post needs category\. Ask them for what is missing; never guess the category/],
    [{ ...NEW, planId: undefined }, /add_post needs planId\. Read content_calendar for the id/],
    [{ action: "update_post", itemId: POST }, /say what to change about the post/],
    [{ action: "update_plan", planId: PLAN }, /say what to change about the plan/],
    [{ action: "remove_post", itemId: POST, title: "x y" }, /remove_post doesn't use title/],
    [{ action: "create_plan", startsOn: "2027-02-01", title: "x y" }, /create_plan doesn't use title/],
    [{ ...NEW, topicName: "Old news" }, /"Old news" isn't on the topic list \(Build-out\)/],
    [{ ...NEW, filmerName: "Riley" }, /"Riley" isn't one of the founders/],
    [{ ...NEW, category: "sell" }, /can't be asked that way/],
    [{ ...NEW, planId: POST }, /no plan has that id/],
    [{ action: "update_post", itemId: PLAN, title: "x y" }, /That item doesn't exist\.$/],
  ] as [Record<string, unknown>, RegExp][]) {
    const { text, isError } = await ask("content_update", args);
    assert.equal(isError, true, JSON.stringify(args));
    assert.match(text, /^Nothing was changed: /);
    assert.match(text, why);
  }
  assert.deepEqual([did, recorded], [[], []]);
});

test("the calendar's no is passed on; a calendar that can't be read back doesn't hide a change that was made", async () => {
  const no = await setup({ broken: new ContentRuleError("The post date must fall inside the plan (2027-01-04 to 2027-01-17)") }).ask("content_update", { ...NEW, postDate: "2027-03-01" });
  assert.deepEqual([no.isError, no.text], [true, "Nothing was changed: The post date must fall inside the plan (2027-01-04 to 2027-01-17)."]);
  const blind = await setup({ page: new Error("down") }).ask("content_update", NEW);
  assert.equal(blind.isError, false);
  assert.match(blind.text, /^Added "January offer"[\s\S]+couldn't be read back just now/);
});
