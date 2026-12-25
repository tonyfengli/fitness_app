/**
 * Tests for the look-ups (no network, no database). Names and numbers are invented.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/*.test.ts src/lib/mcp/look-ups/*.test.ts src/lib/mcp/changes/*.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Json, Read } from "./read";
import { AskError } from "../gym-mcp";
import { checkDays } from "./classes";
import { gymLookUps } from "./index";
import { askedMonths } from "./look-up";
import { missing } from "./read";
import { pacificMonth, pacificToday } from "./wording";

const TONY = { id: "grok", owner: "Tony", traceId: "ab".repeat(16) };
/** Look-ups that read made-up pages; `asked` is what they asked for */
function setup(pages: Record<string, Json>) {
  const asked: unknown[][] = [];
  const read: Read = (page, query = {}, id) => {
    asked.push([page, Object.fromEntries(Object.entries(query).filter(([, v]) => v !== undefined && v !== null)), ...(id === undefined ? [] : [id])]);
    return page in pages ? Promise.resolve(pages[page] as unknown) : Promise.reject(new Error(`no page ${page}`));
  };
  const tools = new Map(gymLookUps(read).map((t) => [t.name, t]));
  const ask = async (name: string, args: Record<string, unknown> = {}, caller = TONY) => {
    const answer = await tools.get(name)!.run(args, caller);
    return typeof answer === "string" ? answer : answer.text;
  };
  return { asked, ask };
}

test("the 32 look-ups G1 Bot has, each once, and nothing that sends or changes", () => {
  const tools = gymLookUps(() => Promise.reject(new Error("not read")));
  const names = tools.map((t) => t.name);
  assert.equal(names.length, 32);
  assert.equal(new Set(names).size, 32);
  for (const name of names) assert.doesNotMatch(name, /send|create|update|remind|note|edit|photo|rebuild|draft/);
  for (const t of tools) {
    assert.match(t.name, /^[a-z_]{3,40}$/);
    assert.ok(t.title && t.description.length > 60, t.name);
    // Nothing from G1 Bot's own setup that an outside assistant can't use
    assert.doesNotMatch(JSON.stringify([t.description, t.input]), /gym__|slackUserId|imessage|Competitor agent/i, t.name);
  }
});

test("this month is Pacific's, even when the servers are already in the next one", () => {
  const newYearsEve = new Date("2027-01-01T03:00:00Z"); // 7 PM on Dec 31 in Anaheim
  assert.equal(pacificToday(newYearsEve), "2026-12-31");
  assert.deepEqual(pacificMonth(newYearsEve), { year: 2026, month: 12 });
  assert.deepEqual(askedMonths({}, newYearsEve), { year: 2026, startMonth: 1, endMonth: 12, single: false });
  assert.deepEqual(askedMonths({ month: 11 }, newYearsEve), { year: 2026, startMonth: 11, endMonth: 11, single: true });
  assert.deepEqual(askedMonths({ year: 2025 }, newYearsEve), { year: 2025, startMonth: 1, endMonth: 12, single: false });
  for (const asked of [{ startMonth: 3 }, { endMonth: 3 }, { startMonth: 11, endMonth: 2 }, { month: 1, startMonth: 1, endMonth: 2 }]) assert.throws(() => askedMonths(asked, newYearsEve), AskError, JSON.stringify(asked));
});

test("class dates are checked before anything is read", async () => {
  const today = "2026-12-24";
  checkDays({}, today);
  checkDays({ start: "2026-12-01", end: today }, today);
  checkDays({ start: "2025-12-24", end: today }, today); // 366 days
  for (const [start, end] of [["2026-12-01"], [undefined, "2026-12-01"], ["2026-02-30", "2026-03-01"], ["2026-13-01", "2026-13-02"], ["2026-12-07", "2026-12-01"], ["2026-12-20", "2026-12-25"], ["2025-12-23", today]])
    assert.throws(() => checkDays({ start, end }, today), AskError, `${start} to ${end}`);
  const { ask, asked } = setup({});
  await assert.rejects(ask("classes", { start: "2026-12-01" }), AskError);
  assert.deepEqual(asked, []);
});

const PROFILES = { profiles: [{ name: "Tony Example", slackUserId: "U1" }, { name: "Dana Example", slackUserId: "U2" }, { name: "Sam Example", slackUserId: null }] };

test("a founder is found by first name, and is the assistant's own founder when none is named", async () => {
  const { ask, asked } = setup({ "team/profile": PROFILES, nudges: { summary: {}, log: [] }, "team/activity": { activity: [], minutes: 1440 } });
  await ask("recent_activity");
  assert.deepEqual(asked.at(-1), ["team/activity", { slackUserId: "U1", minutes: 1440 }]);
  assert.match(await ask("recent_activity", { person: "dana" }), /for Dana/);
  assert.deepEqual(asked.at(-1), ["team/activity", { slackUserId: "U2", minutes: 1440 }]);
  await ask("recent_activity", { everyone: true });
  assert.deepEqual(asked.at(-1), ["team/activity", { all: 1, minutes: 1440 }]);
  await ask("recent_activity", {}, { ...TONY, owner: "Dana" });
  assert.deepEqual(asked.at(-1), ["team/activity", { slackUserId: "U2", minutes: 1440 }]);
  await assert.rejects(ask("nudge_log", { person: "Zelda" }), (err) => err instanceof AskError && /Tony, Dana, Sam/.test(err.message));
  await assert.rejects(ask("nudge_log", { person: "Sam" }), (err) => err instanceof AskError && /no Slack account/.test(err.message));
});

test("guidance goes under the worded answer only, and json is the page's own data", async () => {
  const meeting = { id: "m1", day: "2026-12-14", title: "Monday meeting", headings: ["Budget"], url: "https://notes.example/m1", notes: "### Budget\n- Signage" };
  const { ask, asked } = setup({ "meetings/[id]": { meetings: [meeting] } });
  assert.match(await ask("meeting", { meeting: "2026-12-14" }), /Signage[\s\S]*--- How to answer \(guidance for you; never send this block\) ---\n/);
  assert.deepEqual(JSON.parse(await ask("meeting", { meeting: "2026-12-14", format: "json" })), { meetings: [meeting] });
  assert.deepEqual(asked[0], ["meetings/[id]", {}, "2026-12-14"]);
});

test("one failed part of the outreach answer doesn't lose the rest", async () => {
  const { ask } = setup({ "retention-event": { events: [] } });
  assert.match(await ask("outreach"), /The at-risk list could not be read just now/);
});

test("a page that stops sending a field is caught, not printed as a blank", () => {
  assert.deepEqual(missing("churned-members", { summary: { totalLost: 0, byMonth: [] }, churnedMembers: [] }), []);
  assert.deepEqual(missing("churned-members", { summary: { totalLost: 0 } }), ["summary.byMonth", "churnedMembers"]);
  assert.deepEqual(missing("payments", { members: [{ needsAttention: true, ledger: null }] }), ["members[].billingGaps"]);
  assert.deepEqual(missing("payments", { members: [] }), []);
  assert.deepEqual(missing("monthly-summary", { status: "no_data" }), []);
  assert.deepEqual(missing("tasks", null), ["tasks"]);
});
