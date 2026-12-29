/**
 * Picking the members for the list, through the real door, on made-up members (no network, no database).
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/changes/member-picks.test.ts
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import type { MemberFacts, MemberPick } from "../../member-list/facts";
import type { Json, Read } from "../look-ups/read";
import { cardText, moneyLine } from "../../member-list/cards";
import { sortOut } from "../../member-list/facts";
import { at, member, owing, says, talk } from "../../member-list/test-members";
import { memberListLookUps } from "../look-ups/member-list";
import { missing } from "../look-ups/read";
import { memberPickTools } from "./member-picks";
import { testDoor } from "./test-door";

const NOW = new Date(at("12-28 09:00"));
const quiet = (id: string, name: string) => member(id, name, { quiet: { days: 21, last: "2026-12-07" } });
const ALL = [
  member("1", "Ada Owes", { owes: owing(112) }),
  member("2", "Bo Owes", { owes: owing(426) }),
  quiet("3", "Cy Quiet"),
  quiet("4", "Di Quiet"),
  quiet("5", "Ed Quiet"),
  quiet("8", "Hal Quiet"),
  member("6", "Flo New", { newSince: "2026-12-24" }),
  member("7", "Gus Wrote", { quiet: { days: 20, last: null }, talk: talk(says("them", "12-28 08:00", "Traveling")) }),
];
let members: MemberFacts[] = ALL;
let there: MemberPick[] = [];
let saved: unknown[] = [];
const sorted = () => sortOut(members, NOW.getTime());
const read: Read = (page, query = {}) => {
  if (page === "tasks/today") return Promise.resolve({ asOf: NOW.toISOString(), day: "2026-12-28", people: [] }); // nobody's tasks are on it
  const s = sorted();
  const pages: Record<string, Json> = {
    list: { view: "list", asOf: NOW.toISOString(), columns: [{ title: "Day 1", total: 0, left: 0, allCalled: true, leads: [] }] },
    today: { view: "today", asOf: NOW.toISOString(), day: "2026-12-28", pick: "done", unreadable: null, nobody: false, payments: s.money.map((m) => ({ ...m, label: m.name.split(" ")[0], owes: m.owes!.total, tried: null, text: moneyLine(m) })), picks: there.map((p) => ({ ...p, label: p.name.split(" ")[0], done: null, tried: null, booked: null })), repliesFrom: at("12-24 16:00"), replies: [], talked: [] },
    cards: { view: "cards", asOf: NOW.toISOString(), day: "2026-12-28", picked: there, unreadable: null, toPick: s.toPick, money: s.money.map((m) => ({ ...m, text: moneyLine(m) })), cards: s.others.map((m) => ({ ...m, text: cardText(m, NOW) })), resting: s.resting.map((r) => ({ name: r.member.name, why: r.why })) },
    story: { view: "story", asOf: NOW.toISOString(), name: "Ada Owes", memberId: "1", isCurrent: query.who === "Ada Owes", text: "Ada Owes (member 1)\nUNPAID NOW: $112" },
  };
  const data = pages[String(query.view)] as unknown;
  assert.deepEqual(missing(page, data), [], String(query.view));
  return Promise.resolve(data);
};
const { ask, list } = testDoor([
  ...memberListLookUps(read),
  ...memberPickTools({
    read,
    sortedNow: () => Promise.resolve(sorted()),
    picksOf: () => Promise.resolve(there),
    savePicks: (day, picks, by) => {
      saved.push({ day, by, picks: picks.map((p) => [p.place, p.name, p.reason, p.line]) });
      if (there.length) return Promise.resolve({ saved: false, picks: there });
      there = picks.map((p) => ({ ...p, pickedAt: NOW }));
      return Promise.resolve({ saved: true, picks: there });
    },
  }),
]);
const pick = (id: string, line = "3 weeks quiet") => ({ member: id, line, why: "Came twice a week until Dec 7" });

beforeEach(() => {
  members = ALL;
  there = [];
  saved = [];
});

test("the cards: who is on it by the rule, how many to choose, and who isn't up for it", async () => {
  const { text } = await ask("member_cards");
  assert.match(text, /ON THE PAYMENTS LINE, by a fixed rule[^\n]*\n- Bo Owes \(member 2\) owes \$426[^\n]*\n- Ada Owes \(member 1\) owes \$112/);
  assert.match(text, /CHOOSE EXACTLY 4 of these 5\./);
  assert.match(text, /## Flo New \(member 6\)[\s\S]*## Cy Quiet \(member 3\)/);
  assert.match(text, /NOT TODAY: they wrote back or talked to us\n- Gus Wrote: wrote back on 2026-12-28/);
  assert.match(text, /How to answer[\s\S]*booked ahead[\s\S]*Never guess/);
});

test("saved in the order chosen, and the whole list comes back with the payments on their own line", async () => {
  const { text, isError } = await ask("member_picks", { picks: [pick("4", "Di: 3 weeks quiet. 🙏"), pick("6", "welcome, joined Dec 24"), pick("3"), pick("5")] });
  assert.equal(isError, false, text);
  const [{ by, picks }] = saved as [{ by: string; picks: unknown[] }];
  assert.match(by, /^grok:/);
  assert.deepEqual(picks, [[1, "Di Quiet", "come_back", "3 weeks quiet"], [2, "Flo New", "welcome", "welcome, joined Dec 24"], [3, "Cy Quiet", "come_back", "3 weeks quiet"], [4, "Ed Quiet", "come_back", "3 weeks quiet"]]);
  assert.match(text, /^Saved\.\n\nSEND THIS, word for word, as one message:\nMonday, 9:00 AM\n\nLeads: none today\n\nMembers: 5 to do\n🔲 Payments: Bo \$426, Ada \$112\n🔲 Di: 3 weeks quiet\n/);
});

test("anything that doesn't fit is refused in words it can act on, and nothing is saved", async () => {
  for (const [picks, why] of [
    [[pick("3"), pick("4")], /exactly 4 of the cards, and you passed 2/],
    [[pick("3"), pick("3"), pick("4"), pick("5")], /on it twice/],
    [[pick("2"), pick("3"), pick("4"), pick("5")], /Bo Owes owes money and is on the payments line already/],
    [[pick("3"), pick("4"), pick("99")], /member 99 isn't on any card/],
    [[pick("3"), pick("4"), pick("7")], /Gus Wrote wrote back on 2026-12-28, so they are off the list/],
    [[pick("3"), pick("4"), pick("6"), pick("5", "came every week until the first of December")], /at most 4 words a line/],
  ] as const) {
    const { text, isError } = await ask("member_picks", { picks });
    assert.equal(isError, true, text);
    assert.match(text, /Nothing was saved/);
    assert.match(text, why);
  }
  assert.deepEqual(saved, []);
});

test("once a day: a second choice changes nothing", async () => {
  await ask("member_picks", { picks: [pick("3"), pick("4"), pick("5"), pick("8")] });
  const { text } = await ask("member_picks", { picks: [pick("6"), pick("4"), pick("5"), pick("8")] });
  assert.match(text, /^Today's members were picked already, so yours weren't saved/);
  assert.match(text, /🔲 Cy: 3 weeks quiet/);
  assert.equal(saved.length, 1);
  assert.match((await ask("member_cards")).text, /^TODAY'S MEMBERS ARE PICKED ALREADY/);
});

test("fewer than four, only payments, or nobody at all", async () => {
  members = [ALL[0]!, ALL[2]!];
  assert.equal((await ask("member_picks", { picks: [pick("3")] })).isError, false);
  there = [];
  members = [ALL[0]!];
  assert.match((await ask("member_cards")).text, /nobody to choose and nothing to save\. Send what call_list gives you/);
  assert.match((await ask("member_picks", { picks: [] })).text, /there is nobody to choose today/);
});

test("a story says when somebody isn't a member any more", async () => {
  assert.match((await ask("member_story", { who: "Ada Owes" })).text, /^Ada Owes \(member 1\)\nUNPAID NOW: \$112/);
  assert.match((await ask("member_story", { who: "Ada" })).text, /^NOT A CURRENT MEMBER\n/);
});

test("what it is told: only looks, except the one that saves; and no founder is named", async () => {
  const tools = await list();
  assert.deepEqual(tools.map((t) => [t.name, t.annotations.readOnlyHint]), [["member_cards", true], ["member_story", true], ["member_picks", false]]);
  assert.doesNotMatch(JSON.stringify(tools), /David|Richie|Tony/);
});
