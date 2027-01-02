/** Tests for a founder's profile note (no network, no database). Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { Profiles } from "./founder-note";
import { founderNoteTools } from "./founder-note";
import { FOUNDERS, testDoor } from "./test-door";

function setup(notes: { text: string; createdAt: string }[] = []) {
  const added: unknown[][] = [];
  const recorded: { summary: string }[] = [];
  const team = {
    founders: () => Promise.resolve(FOUNDERS),
    getProfile: (userId: string) => (assert.equal(userId, "u-tony"), Promise.resolve({ userId, notes })),
    addNote: (...args: unknown[]) => (added.push(args), Promise.resolve("n1")),
    recordActivity: (a: { summary: string }) => (recorded.push(a), Promise.resolve()),
  } as unknown as Profiles;
  return { ...testDoor(founderNoteTools(team)), added, recorded };
}

test("a note goes on the profile of the founder the assistant works for, marked as an assistant's", async () => {
  const { ask, added, recorded, calls } = setup();
  const { text } = await ask("founder_note", { kind: "preference", text: "  Wants churn as a rate\nand as names " });
  assert.equal(text, 'Noted (preference): "Wants churn as a rate and as names"\nIt\'s on the Team tab, where a founder can take it off.');
  assert.deepEqual(added, [["u-tony", { kind: "preference", text: "Wants churn as a rate and as names" }, { kind: "agent" }, "system", `grok:${calls[0]!.traceId}`]]);
  assert.equal(recorded[0]!.summary, 'Added to their profile (preference): "Wants churn as a rate and as names" (through Grok)');
});

test("what is already there isn't added again, and there is no way to write about someone else", async () => {
  const there = setup([{ text: "Wants churn as a rate, and as names.", createdAt: "2026-12-02T04:30:00Z" }]); // the evening of the 1st in Anaheim
  assert.match((await there.ask("founder_note", { kind: "fact", text: "wants churn as a rate and as names" })).text, /^Already on their profile since Tue, Dec 1(, 2026)?: /); // the year stands there once it is over
  assert.deepEqual(there.added, []);
  const { ask, added } = setup();
  for (const args of [{ kind: "fact", text: "Likes tea", person: "Dana" }, { kind: "mood", text: "Likes tea" }, { kind: "fact", text: "x" }, { kind: "fact", text: "a          " }]) {
    const { text, isError } = await ask("founder_note", args);
    assert.equal(isError, true, JSON.stringify(args));
    assert.match(text, /^Nothing was changed: /);
  }
  assert.deepEqual(added, []);
});
