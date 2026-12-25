/** Tests for keeping what was found in the leads (no network, no database). Everybody here is invented. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { GivenAnswers } from "../../lead-record/views";
import { LeadAskError } from "../../lead-record/answers";
import { leadTools } from "./leads";
import { testDoor } from "./test-door";

const good = { code: "a3f9c1d2-t3k9x1", wants: "classes", blocker: "price", interest: "interested", promised: "nothing", summary: "Wants evening classes, waiting for a January offer." };
function setup(fail?: Error) {
  const saved: { answers: GivenAnswers[]; readBy: string }[] = [];
  const save = (answers: GivenAnswers[], readBy: string) => {
    if (fail) return Promise.reject(fail);
    saved.push({ answers, readBy });
    return Promise.resolve({ saved: answers.map((_, i) => `Lead ${i + 1}`) });
  };
  return { saved, ...testDoor(leadTools({ saveAnswers: save })) };
}

test("answers are kept, signed with the assistant's call, and it says whose", async () => {
  const { ask, saved } = setup();
  const { text, isError } = await ask("lead_answers", { answers: [good, { ...good, notALead: true }] });
  assert.deepEqual([text, isError], ["Saved 2 leads: Lead 1, Lead 2.", false]);
  assert.deepEqual(saved[0]!.answers, [good, { ...good, notALead: true }]);
  assert.match(saved[0]!.readBy, /^grok:[0-9a-f]{32}$/);
});

test("only answers from the lists, all of them, and no more than a call's worth: else nothing is saved", async () => {
  const { ask, saved } = setup();
  const { summary: _, ...noSummary } = good;
  for (const answers of [[], [{ ...good, blocker: "too expensive" }], [noSummary], [{ ...good, summary: "" }], [good, { ...good, wants: "yoga" }], Array.from({ length: 21 }, () => good), "all of them"]) {
    const { text, isError } = await ask("lead_answers", { answers });
    assert.equal(isError, true, JSON.stringify(answers).slice(0, 80));
    assert.match(text, /^Nothing was changed: /);
  }
  assert.deepEqual(saved, []);
});

test("a code that isn't a page's is explained; a fault of ours isn't blamed on the person", async () => {
  const wrong = await setup(new LeadAskError('"x" isn\'t the code of a page')).ask("lead_answers", { answers: [good] });
  assert.deepEqual([wrong.isError, wrong.text], [true, 'Nothing was changed: "x" isn\'t the code of a page']);
  const broken = await setup(new Error("relation lead_reading does not exist")).ask("lead_answers", { answers: [good] });
  assert.equal(broken.isError, true);
  assert.doesNotMatch(broken.text, /relation/);
});

test("it says it adds, and that it stays inside the gym", async () => {
  const [tool] = await setup().list();
  assert.deepEqual([tool!.annotations.readOnlyHint, tool!.annotations.destructiveHint, tool!.annotations.openWorldHint], [false, false, false]);
  assert.match(tool!.description, /changes nothing in Kilo and messages nobody/);
});
