/** Tests for the reminder tools (no network, no database). Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Reminders } from "./reminders";
import { NudgeRefused } from "../../team/dayof";
import { reminderTools } from "./reminders";
import { FOUNDERS, testDoor } from "./test-door";

const TASK = "11111111-2222-4333-8444-555555555555";
const DUE = {
  people: [{ name: "Dana Sample", slackUserId: "U0DANA", tasks: [{ id: TASK, title: "Post the flyer", details: "Both sizes", dueAt: "2026-12-28T17:00:00Z", blockedReason: null, celebration: null, history: [{ at: "2026-12-21T18:00:00Z", what: "Tony moved the date", said: "after the holidays" }] }] }],
  skipped: [{ taskId: "t2", title: "Call the city", reason: "no Slack id" }],
  _meta: { nextMeeting: "2026-12-29T03:00:00Z" },
};

function setup(over: { page?: unknown; refused?: Error } = {}) {
  const sent: unknown[] = [];
  const team = {
    founders: () => Promise.resolve(FOUNDERS),
    read: (page: string) => (assert.equal(page, "tasks/day-of"), Promise.resolve(over.page ?? DUE)),
    sendDayOf: (m: unknown) => (sent.push(m), over.refused ? Promise.reject(over.refused) : Promise.resolve({ nudgeId: "n1", externalId: "1.2", tasks: 1, imagesAttached: 1 })),
  } as unknown as Reminders;
  return { ...testDoor(reminderTools(team)), sent };
}

test("who is due a message is listed with what to write it from, and what was held back", async () => {
  const { ask, list } = setup();
  assert.equal(
    (await ask("day_of")).text,
    `Messages due now (the next meeting is Mon, Dec 28, 7:00 PM)\n\nDana Sample: 1 task\n- Post the flyer — due Mon, Dec 28 — id ${TASK}\n  Both sizes\n  Dec 21, 2026, 10:00 AM: Tony moved the date — "after the holidays"\n\nHeld back, and why:\n- Call the city: no Slack id`,
  );
  assert.match((await setup({ page: { ...DUE, people: [], skipped: [] } }).ask("day_of")).text, /Nobody is due a message right now\.$/);
  assert.deepEqual((await list()).map((t) => [t.name, t.annotations.readOnlyHint, t.annotations.openWorldHint]), [["day_of", true, false], ["day_of_send", false, true]]);
});

test("a message goes to the founder named, through the gym's own check", async () => {
  const { ask, sent, calls } = setup();
  assert.equal((await ask("day_of_send", { to: "Dana", taskIds: [TASK], text: "🤖 Elev8 Ops — Dana, is the flyer up?" })).text, "Sent to Dana in Slack, about 1 task, with 1 card.");
  assert.deepEqual(sent, [{ slackUserId: "U0DANA", taskIds: [TASK], text: "🤖 Elev8 Ops — Dana, is the flyer up?", traceId: `grok:${calls[0]!.traceId}` }]);
  assert.match((await ask("day_of_send", { to: "Sam", taskIds: [TASK], text: "Hi" })).text, /^Nothing was sent: Sam has no Slack account on file\.$/);
  assert.equal(sent.length, 1);
  const no = await setup({ refused: new NudgeRefused("None of these tasks is due a message for this person now") }).ask("day_of_send", { to: "Dana", taskIds: [TASK], text: "Hi" });
  assert.deepEqual([no.isError, no.text], [true, "Nothing was sent: None of these tasks is due a message for this person now. Don't try again."]);
});
