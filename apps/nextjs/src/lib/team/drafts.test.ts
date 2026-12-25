/** Tests for telling whether a meeting was drafted (no network, no database). Meetings are made up. Run as in lib/mcp/changes/tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import { draftsOf, meetingRef } from "./drafts";

const DAY = "2026-12-28";
/** Drafts as they are kept, one round after another */
const kept = (...rounds: [filed: string, meeting: string, ...statuses: string[]][]) =>
  rounds.flatMap(([filed, meeting, ...statuses], r) => statuses.map((status, i) => ({ title: `Item ${r}.${i}`, status, createdAt: new Date(Date.UTC(2026, 11, 29, 4, r)), sourceRef: `${filed}:${i}`, context: { draft: true, meeting } }))) as Parameters<typeof draftsOf>[1];

test("a meeting has one name, however its title was handed over", () => {
  assert.equal(meetingRef(DAY, "Monday meeting"), `${DAY}:monday-meeting`);
  assert.equal(meetingRef(DAY, "Sales &amp; marketing"), meetingRef(DAY, "Sales & marketing"));
  assert.equal(meetingRef(DAY, "Dana&#x27;s &quot;big&quot; plan"), meetingRef(DAY, `Dana's "big" plan`));
  const long = "The first part of a long title about sales & marketing and everything after it";
  assert.equal(meetingRef(DAY, long.replace("&", "&amp;")), meetingRef(DAY, long));
});

test("drafted is drafted: the same place again, so nothing can be added to it", () => {
  const ref = `${DAY}:monday-meeting`;
  assert.deepEqual(draftsOf(ref, []), { drafts: [], ref, others: [] });
  for (const statuses of [["open", "open"], ["cancelled", "open"], ["declined", "done"], ["in_progress"]]) {
    const now = draftsOf(ref, kept([ref, "Monday meeting", ...statuses]));
    assert.deepEqual([now.drafts.map((d) => d.status), now.ref], [statuses, ref]);
  }
});

test("cleared drafts make room for a new round, and only that round counts then", () => {
  const ref = `${DAY}:monday-meeting`;
  const first: Parameters<typeof kept>[0] = [ref, "Monday meeting", "cancelled", "declined", "cancelled"];
  assert.deepEqual(draftsOf(ref, kept(first)), { drafts: [], ref: `${ref}~2`, others: [] });
  const again = draftsOf(ref, kept(first, [`${ref}~2`, "Monday meeting", "open", "cancelled"]));
  assert.deepEqual([again.drafts.length, again.ref], [2, `${ref}~2`]);
  assert.equal(draftsOf(ref, kept(first, [`${ref}~2`, "Monday meeting", "cancelled"])).ref, `${ref}~3`);
  // A round G1 Bot started before rounds had numbers
  assert.equal(draftsOf(ref, kept(first, [`${ref}~mjk3x9a1`, "Monday meeting", "open"])).ref, `${ref}~mjk3x9a1`);
});

test("another meeting that day is its own, also when its title begins the same", () => {
  const ref = `${DAY}:monday-meeting`;
  const now = draftsOf(ref, kept([`${ref}-with-the-city`, "Monday meeting with the city &amp; Dana", "open"], [`${DAY}:monday`, "Monday", "cancelled"]));
  assert.deepEqual([now.drafts, now.ref], [[], ref]);
  assert.deepEqual(now.others.map((m) => [m.title, m.drafts.length]), [["Monday meeting with the city & Dana", 1]]);
});
