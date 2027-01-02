/** Tests for writing down an outreach (no network, no database). The member is made up. Run as in tasks.test.ts. */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { RetentionEvent } from "../../outreach";
import type { ActivityInput } from "../../team/activity";
import type { Members } from "./members";
import { OutreachRefused } from "../../outreach";
import { memberTools } from "./members";
import { FOUNDERS, testDoor } from "./test-door";

function setup(refused?: OutreachRefused) {
  const asked: unknown[] = [];
  const saved: RetentionEvent[] = [];
  const recorded: ActivityInput[] = [];
  const gym = {
    founders: () => Promise.resolve(FOUNDERS),
    checkedOutreach: (said: Record<string, unknown>, by: string) => {
      asked.push([Object.fromEntries(Object.entries(said).filter(([, v]) => v !== undefined)), by]);
      return refused ? Promise.reject(refused) : Promise.resolve({ ...said, eventType: "outreach_sent", eventDate: said.eventDate ?? "2026-12-24", memberName: "Example, Alex", monthlyRevenue: 199, createdBy: by });
    },
    saveOutreach: (e: RetentionEvent) => (saved.push(e), Promise.resolve({})),
    recordActivity: (a: ActivityInput) => (recorded.push(a), Promise.resolve()),
  } as unknown as Members;
  return { ...testDoor(memberTools(gym)), asked, saved, recorded };
}

test("what a founder says happened is written down as theirs, in the gym's own terms", async () => {
  const cases: [Record<string, unknown>, Record<string, unknown>, string][] = [
    [{ memberId: "101", method: "call", outcome: "voicemail", note: " asked her to call back ", followUpOn: "2026-12-28" }, { memberId: "101", outreachMethod: "phone", outcome: "voicemail", notes: "asked her to call back", followUpOn: "2026-12-28" }, "Tony Example"],
    [{ memberId: "101", method: "text" }, { memberId: "101", outreachMethod: "sms", outcome: "texted" }, "Tony Example"],
    [{ memberId: "101", method: "text", outcome: "reached" }, { memberId: "101", outreachMethod: "sms", outcome: "reached" }, "Tony Example"],
    [{ memberId: "101", method: "email", date: "2026-12-20" }, { memberId: "101", outreachMethod: "email", outcome: "emailed", eventDate: "2026-12-20" }, "Tony Example"],
    [{ memberId: "101", method: "in_person", by: "dana" }, { memberId: "101", outreachMethod: "in_person", outcome: "reached" }, "Dana Sample"],
  ];
  for (const [args, said, by] of cases) {
    const { ask, asked, saved, recorded } = setup();
    const { text, isError } = await ask("outreach_log", args);
    assert.equal(isError, false, text);
    assert.match(text, /^Saved \w{3}, \w{3} \d+, \d+:\d\d [AP]M: .*Example, Alex.*\. If they owe money or aren't being charged, it now stands behind their name on the sales list(, with that time)?\.$/);
    assert.equal(text.includes(", with that time"), !("date" in args)); // of another day nobody knows the hour
    assert.deepEqual(asked, [[said, by]]);
    assert.equal(saved.length, 1);
    const [line] = recorded;
    assert.deepEqual([line?.userId, line?.kind, line?.subjectType, line?.subjectId], ["u-tony", "outreach_logged", "member", "101"]);
    assert.match(line?.summary ?? "", /^Wrote down an outreach: .+ \(through Grok\)$/);
  }
});

test("a call with no result, a result that isn't one, or someone unknown is asked about, and nothing is saved", async () => {
  const { ask, asked, saved } = setup();
  for (const [args, why] of [
    [{ memberId: "101", method: "call" }, /say what happened \(reached, no_answer or voicemail\)/],
    [{ memberId: "101", method: "text", outcome: "voicemail" }, /voicemail is for a call/],
    [{ memberId: "101", method: "text", by: "Riley" }, /isn't one of the founders/],
    [{ memberId: "Alex", method: "text" }, /can't be asked that way/],
    [{ memberId: "101", method: "dm" }, /can't be asked that way/],
  ] as [Record<string, unknown>, RegExp][]) {
    const { text, isError } = await ask("outreach_log", args);
    assert.equal(isError, true, JSON.stringify(args));
    assert.match(text, /^Nothing was changed: /);
    assert.match(text, why);
  }
  assert.deepEqual([asked, saved], [[], []]);
});

test("the gym's own no is passed on, and nothing is saved", async () => {
  const { ask, saved, recorded } = setup(new OutreachRefused("Member #101 is not on the current member list, so nothing was saved."));
  assert.equal((await ask("outreach_log", { memberId: "101", method: "text" })).text, "Nothing was changed: Member #101 is not on the current member list, so nothing was saved.");
  assert.deepEqual([saved, recorded], [[], []]);
});
