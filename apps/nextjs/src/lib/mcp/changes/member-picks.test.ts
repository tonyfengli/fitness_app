/**
 * Picking the members for the list, and taking one off it, through the real door, on made-up members (no network, no database).
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/mcp/changes/member-picks.test.ts
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";

import type { MemberFacts, MemberPick, TakenOff } from "../../member-list/facts";
import type { Json, Read } from "../look-ups/read";
import { cardText, moneyLine } from "../../member-list/cards";
import { PICKS, placesOf, sortOut } from "../../member-list/facts";
import { at, member, owing, says, talk } from "../../member-list/test-members";
import { MemberAskError, toPutBack } from "../../member-list/views";
import { memberListLookUps } from "../look-ups/member-list";
import { missing } from "../look-ups/read";
import { salesLookUps } from "../look-ups/sales";
import { memberOffTools } from "./member-off";
import { memberPickTools } from "./member-picks";
import { FOUNDERS, testDoor } from "./test-door";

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
let off: TakenOff[] = [];
let done: string[] = [];
const places = () => placesOf(there, off);
const onLine = (m: MemberFacts) => ({ ...m, label: m.name.split(" ")[0], owes: m.owes?.total ?? 0, contact: null, contactsFrom: "2026-12-23", text: moneyLine(m) });
const sorted = () => sortOut(members, NOW.getTime(), places());
const read: Read = (page, query = {}) => {
  if (page === "tasks/today") return Promise.resolve({ asOf: NOW.toISOString(), day: "2026-12-28", people: [] }); // nobody's tasks are on it
  const s = sorted();
  const pages: Record<string, Json> = {
    list: { view: "list", asOf: NOW.toISOString(), columns: [{ title: "Day 1", total: 0, left: 0, allCalled: true, leads: [] }] },
    today: { view: "today", asOf: NOW.toISOString(), day: "2026-12-28", pick: there.length ? "done" : "yet", unreadable: null, nobody: false, toPick: s.toPick, off: off.map((m) => ({ ...m, since: m.since.toISOString(), owes: members.find((x) => x.memberId === m.memberId)?.owes?.total ?? null })), payments: s.money.filter((m) => m.flag === "owes").map(onLine), notCharged: s.money.filter((m) => m.flag === "not_charged").map(onLine), cleared: [], clearedSince: "2026-12-27", picks: places().picks.map((p) => ({ ...p, label: p.name.split(" ")[0], done: null, tried: null, booked: null })), reached: null, replies: [], alsoWrote: [], silent: [], talked: [] },
    cards: { view: "cards", asOf: NOW.toISOString(), day: "2026-12-28", picked: places().picks, unreadable: null, toPick: s.toPick, money: s.money.map((m) => ({ ...m, text: moneyLine(m) })), cards: s.others.map((m) => ({ ...m, text: cardText(m, NOW) })), resting: s.resting.map((r) => ({ name: r.member.name, why: r.why })) },
    story: { view: "story", asOf: NOW.toISOString(), name: "Ada Owes", memberId: "1", isCurrent: query.who === "Ada Owes", text: "Ada Owes (member 1)\nUNPAID NOW: $112" },
  };
  const data = pages[String(query.view)] as unknown;
  assert.deepEqual(missing(page, data), [], String(query.view));
  return Promise.resolve(data);
};
const { ask, list } = testDoor([
  ...salesLookUps(read).filter((t) => t.name === "call_list"),
  ...memberListLookUps(read),
  ...memberPickTools({
    read,
    sortedNow: () => Promise.resolve({ ...sorted(), off: places().off, isPicked: there.length > 0 }),
    savePicks: (day, picks, by, gone = []) => {
      const free = there.length ? there.filter((p) => gone.includes(p.memberId)).map((p) => p.place) : Array.from({ length: PICKS }, (_, i) => i + 1);
      if (!picks.length || picks.length > free.length) return Promise.resolve({ saved: false });
      const made = picks.map((p, i) => ({ ...p, place: free[i]!, pickedAt: NOW }));
      saved.push({ day, by, picks: made.map((p) => [p.place, p.name, p.reason, p.line]) });
      there = [...there.filter((p) => !made.some((m) => m.place === p.place)), ...made].sort((a, b) => a.place - b.place);
      return Promise.resolve({ saved: true });
    },
  }),
  ...memberOffTools({
    founders: () => Promise.resolve(FOUNDERS),
    recordActivity: (a) => (done.push(...[a].flat().map((x) => `${x.userId} ${x.kind} ${x.subjectId}: ${x.summary}`)), Promise.resolve()),
    toTakeOff: (who) => {
      const found = members.filter((m) => m.memberId === who || m.name.toLowerCase().startsWith(who.toLowerCase()));
      if (found.length !== 1) return Promise.reject(new MemberAskError(found.length ? `${found.length} people fit "${who}". Ask which one, then use the member number.` : `Nobody in GymMaster is called "${who}".`));
      const [m] = found as [MemberFacts];
      return Promise.resolve({ memberId: m.memberId, name: m.name, isCurrent: m.plan !== null, owes: m.owes?.total ?? null, flag: m.flag, isPicked: places().picks.some((p) => p.memberId === m.memberId) });
    },
    toPutBack,
    offNow: () => Promise.resolve(off),
    takeOff: ({ memberId, name }, reason, by) => {
      const is = off.find((m) => m.memberId === memberId);
      if (is) {
        if (reason) off = off.map((m) => (m === is ? { ...is, reason } : m));
        return Promise.resolve({ ...is, reason: reason ?? is.reason, isNew: false });
      }
      const made = { memberId, name, reason, since: NOW };
      off = [...off, made];
      done.push(`off ${memberId} by ${by}`);
      return Promise.resolve({ ...made, isNew: true });
    },
    putBack: (memberId) => {
      const was = off.length;
      off = off.filter((m) => m.memberId !== memberId);
      return Promise.resolve(off.length < was);
    },
  }),
]);
const pick = (id: string, line = "3 weeks quiet") => ({ member: id, line, why: "Came twice a week until Dec 7" });

beforeEach(() => {
  members = ALL;
  there = [];
  saved = [];
  off = [];
  done = [];
});

test("the cards: who is on it by the rule, how many to choose, and who isn't up for it", async () => {
  const { text } = await ask("member_cards");
  assert.match(text, /ON THE PAYMENTS LINES, by a fixed rule[^\n]*\n- Bo Owes \(member 2\) owes \$426[^\n]*\n- Ada Owes \(member 1\) owes \$112/);
  assert.match(text, /CHOOSE EXACTLY 4 of these 5\./);
  assert.match(text, /## Flo New \(member 6\)[\s\S]*## Cy Quiet \(member 3\)/);
  assert.match(text, /NOT TODAY, and why\n- Gus Wrote: wrote back on 2026-12-28/);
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
    [[pick("3"), pick("4"), pick("7")], /Gus Wrote wrote back on 2026-12-28\. Choose somebody else/],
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

const theFour = () => ask("member_picks", { picks: [pick("3"), pick("4"), pick("5"), pick("8")] });
/** What is to be sent */
const message = (text: string) => /SEND THIS[^\n]*:\n([\s\S]*?)\n\n(?=[A-Z]{3})/.exec(text)![1]!;
const sent = async () => message((await ask("call_list")).text);

test("somebody taken off the payments line is off it until they are put back, owes nowhere else either, and is told under the list", async () => {
  await theFour();
  const { text } = await ask("member_off", { who: "2", action: "take_off", reason: "leaving\n in January" });
  assert.match(text, /^Off the list: Bo Owes \(member 2\), until somebody puts them back\. \$426 is unpaid, and they don't count as owing any more, on the sales list or on the Payments tab\.\nAnswer in one short line[^\n]*$/); // they said why: nothing to ask
  assert.deepEqual(done, ["off 2 by u-tony", "u-tony member_list_changed 2: Took Bo Owes off the sales list (through Grok)"]);
  assert.match(await sent(), /\n🔲 Payments: Ada \$112\n🔲 Cy:/);
  assert.match((await ask("call_list")).text, /TAKEN OFF THE LIST[^\n]*\n- Bo Owes \(member 2\), since Mon, Dec 28, \$426 unpaid\. In their words: leaving in January\n/);
  assert.match((await ask("member_off", { who: "bo", action: "take_off" })).text, /^Nothing to change: Bo Owes \(member 2\) has been off the list since Mon, Dec 28\. Answer in one short line[^\n]*$/);
  assert.match((await ask("member_off", { who: "Bo", action: "put_back" })).text, /^Back: Bo Owes \(member 2\)\. With a bill that isn't paid they are on the payments line again, and on the Payments tab\./);
  assert.equal(done.at(-1), "u-tony member_list_changed 2: Put Bo Owes back on the sales list (through Grok)");
  assert.match(await sent(), /\n🔲 Payments: Bo \$426, Ada \$112\n/);
});

test("taken off without a reason although something is unpaid: it is asked for once, and kept when it is told later", async () => {
  members = [...ALL, member("9", "Ivy Unsigned", { flag: "not_charged" })];
  const asks = /\nWith it ask why, once and in a few words: it is what the Payments tab will say about them\. When they tell you, call this again with the same member, take_off and the reason\./;
  assert.match((await ask("member_off", { who: "1", action: "take_off" })).text, asks);
  assert.match((await ask("member_off", { who: "1", action: "take_off" })).text, /^Nothing to change: [^]*With it ask why/); // off already, and nobody knows why
  const noted = await ask("member_off", { who: "1", action: "take_off", reason: " cancels at the\n desk " });
  assert.match(noted.text, /^Noted: Ada Owes \(member 1\) has been off the list since Mon, Dec 28\. Why: cancels at the desk\. Answer in one short line[^\n]*$/);
  assert.deepEqual(done, ["off 1 by u-tony", "u-tony member_list_changed 1: Took Ada Owes off the sales list (through Grok)", "u-tony member_list_changed 1: Noted why Ada Owes is off the sales list (through Grok)"]);
  assert.match((await ask("call_list")).text, /\n- Ada Owes \(member 1\), since Mon, Dec 28, \$112 unpaid\. In their words: cancels at the desk\n/);
  assert.doesNotMatch((await ask("member_off", { who: "1", action: "take_off" })).text, /ask why/); // it is known now
  const unsigned = (await ask("member_off", { who: "9", action: "take_off" })).text;
  assert.match(unsigned, /^Off the list: Ivy Unsigned \(member 9\), until somebody puts them back\. Their sign-up in GymMaster is still unfinished, and neither the sales list nor the Payments tab says so any more\./);
  assert.match(unsigned, asks);
});

test("whoever isn't being charged has a line of their own and can't be chosen", async () => {
  members = [...ALL, member("9", "Ivy Unsigned", { flag: "not_charged", quiet: { days: 21, last: null } })];
  await theFour();
  assert.match(await sent(), /\n🔲 Payments: Bo \$426, Ada \$112\n🔲 Not being charged: Ivy\n🔲 Cy:/);
  there = [];
  assert.match((await ask("member_picks", { picks: [pick("9"), pick("3"), pick("4"), pick("5")] })).text, /Ivy Unsigned isn't being charged and is on the line for that already\. Choose somebody else/);
});

test("one of the four taken off: the assistant fills the place at once, and the other three stay where they are", async () => {
  await theFour();
  const { text } = await ask("member_off", { who: "4", action: "take_off" });
  assert.match(text, /^Off the list: Di Quiet \(member 4\), until somebody puts them back\.\n\nDON'T ANSWER YET\. One of today's four was taken off the list, so a place is free\.[\s\S]*member_cards[\s\S]*member_picks/);
  // Asked for the list before the place is filled: that comes first
  assert.match((await ask("call_list")).text, /^DON'T ANSWER YET\.[\s\S]*Only if that fails[\s\S]*\nMembers: 4 to do\n/);
  const cards = (await ask("member_cards")).text;
  assert.match(cards, /ON IT TODAY ALREADY: Cy Quiet \(3 weeks quiet\); Ed Quiet \(3 weeks quiet\); Hal Quiet \(3 weeks quiet\)\. Somebody was taken off, so a place is free\.\n\nCHOOSE EXACTLY 1 of these 1\./);
  assert.match(cards, /\n- Di Quiet: was taken off the list by a founder/);
  for (const [picks, why] of [
    [[pick("4")], /Di Quiet was taken off the list by a founder\. Choose somebody else/],
    [[pick("3")], /Cy Quiet is on today's list already\. Choose somebody else/],
    [[pick("6"), pick("3"), pick("5"), pick("8")], /Choose somebody else/],
  ] as const) assert.match((await ask("member_picks", { picks })).text, why);
  const filled = (await ask("member_picks", { picks: [pick("6", "welcome, joined Dec 24")] })).text;
  assert.match(filled, /^Saved: Flo New, "welcome, joined Dec 24" has the free place\.\n[^\n]*two short lines[\s\S]*Don't send the whole list then\.\nIf the list itself was due or asked for:\n\nSEND THIS/);
  assert.match(message(filled), /\nMembers: 5 to do\n🔲 Payments: [^\n]*\n🔲 Cy: 3 weeks quiet\n🔲 Flo: welcome, joined Dec 24\n🔲 Ed: 3 weeks quiet\n🔲 Hal: 3 weeks quiet\n/);
  assert.equal(saved.length, 2);
  // Back the same day: the place is taken, so they wait for tomorrow
  await ask("member_off", { who: "Di Quiet", action: "put_back" });
  assert.doesNotMatch(await sent(), /Di:/);
  assert.match((await ask("member_picks", { picks: [pick("4")] })).text, /^Today's members were picked already/);
});

test("back before anybody got the place: they are one of the four again", async () => {
  await theFour();
  await ask("member_off", { who: "4", action: "take_off" });
  await ask("member_off", { who: "4", action: "put_back" });
  assert.match(await sent(), /\n🔲 Cy: 3 weeks quiet\n🔲 Di: 3 weeks quiet\n/);
});

test("nobody left for the free place: the list goes out with three", async () => {
  members = ALL.filter((m) => m.memberId !== "6");
  await theFour();
  await ask("member_off", { who: "4", action: "take_off" });
  assert.match((await ask("call_list")).text, /^SEND THIS, word for word/);
  assert.match(await sent(), /\nMembers: 4 to do\n/);
});

test("whoever is off isn't there to choose in the morning either", async () => {
  off = [{ memberId: "3", name: "Cy Quiet", reason: null, since: NOW }];
  assert.match((await ask("member_cards")).text, /CHOOSE EXACTLY 4 of these 4\.[\s\S]*\n- Cy Quiet: was taken off the list by a founder/);
  assert.match((await ask("member_picks", { picks: [pick("3"), pick("4"), pick("5"), pick("6")] })).text, /Cy Quiet was taken off the list by a founder/);
  assert.equal((await ask("member_picks", { picks: [pick("8"), pick("4"), pick("5"), pick("6")] })).isError, false);
});

test("not sure who is meant, or nobody there: nothing is changed, and it says so", async () => {
  members = [...ALL, member("9", "Ada Other"), member("10", "Old Member", { plan: null })];
  for (const [args, why] of [
    [{ who: "Ada", action: "take_off" }, /2 people fit "Ada"\. Ask which one/],
    [{ who: "Zed", action: "take_off" }, /called "Zed"\. A lead can't be taken off here: that is their card in Kilo/],
    [{ who: "10", action: "take_off" }, /isn't a current member/],
    [{ who: "Bo", action: "put_back" }, /"Bo" isn't off the list\. Nobody is\./],
  ] as const) {
    const { text, isError } = await ask("member_off", args);
    assert.equal(isError, true, text);
    assert.match(text, /^Nothing was changed: /);
    assert.match(text, why);
  }
  off = [{ memberId: "1", name: "Ada Owes", reason: null, since: NOW }, { memberId: "9", name: "Ada Other", reason: null, since: NOW }];
  assert.match((await ask("member_off", { who: "Ada", action: "put_back" })).text, /more than one of them fits "Ada"[^\n]*Off it now: Ada Owes \(member 1\); Ada Other \(member 9\)\./);
  assert.deepEqual(done, []);
});

test("a story says when somebody isn't a member any more", async () => {
  assert.match((await ask("member_story", { who: "Ada Owes" })).text, /^Ada Owes \(member 1\)\nUNPAID NOW: \$112/);
  assert.match((await ask("member_story", { who: "Ada" })).text, /^NOT A CURRENT MEMBER\n/);
});

test("what it is told: only looks, except the one that saves; and no founder is named", async () => {
  const tools = await list();
  assert.deepEqual(tools.map((t) => [t.name, t.annotations.readOnlyHint]), [["call_list", true], ["member_cards", true], ["member_story", true], ["member_picks", false], ["member_off", false]]);
  assert.doesNotMatch(JSON.stringify(tools), /David|Richie|Tony/);
});
