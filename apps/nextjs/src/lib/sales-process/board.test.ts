/**
 * The sales list, from a made-up board in Kilo to what the assistant gets, through the real page and the real tool (no
 * network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/sales-process/board.test.ts
 */

import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import sharp from "sharp";

import type { Json, Read } from "../mcp/look-ups/read";
import { testDoor } from "../mcp/changes/test-door";
import { readPage } from "../mcp/look-ups/read";
import { salesLookUps } from "../mcp/look-ups/sales";
import { asksToSee, columnsOf, labelOf, listText } from "./board";
import { drawBoard } from "./board-picture";

Object.assign(process.env, { KILO_API_TOKEN: "made-up", KILO_LOCATION_ID: "gym", OPENCLAW_API_KEY: "x".repeat(40) }); // eslint-disable-line no-restricted-properties -- made up, for this test alone

const STAGES = ["Day 1 · New Lead · Call Needed", "Day 2 · Call Needed", "Day 3 · Call Needed", "Awaiting Manual Response", "Needs Human Today", "In Communication (Auto)", "Day 4", "Day 11"].map((name) => ({ id: `s-${name}`, name }));
const stage = (begins: string) => STAGES.find((s) => s.name.startsWith(begins))!.id;

interface Card {
  id: string;
  contactId: string;
  name: string;
  contact: { name: string };
  pipelineStageId: string;
  status: string;
  lastStageChangeAt: string;
}
let cards: Card[] = [];
let kilo: { status: number; hides: number } = { status: 200, hides: 0 };
let asked: string[] = [];
const put = (column: string, name: string, more: Partial<Card> = {}) => {
  const id = `c${cards.length + 1}`;
  cards.push({ id, contactId: `k-${id}`, name, contact: { name }, pipelineStageId: stage(column), status: "open", lastStageChangeAt: `2026-12-${String(10 + (cards.length % 15)).padStart(2, "0")}T18:00:00.000Z`, ...more });
};
/** Kilo, with the board as it is that second. It sends abandoned cards too when nobody asks for the open ones. */
globalThis.fetch = (input) => {
  const url = new URL(input instanceof Request ? input.url : String(input));
  asked.push(url.pathname);
  if (kilo.status !== 200) return Promise.resolve(new Response("down", { status: kilo.status }));
  if (url.pathname.endsWith("/pipelines")) return Promise.resolve(Response.json({ pipelines: [{ id: "other", name: "Member Retention", stages: [{ id: "x", name: "Day 1 of something else" }] }, { id: "s2c", name: "S2C", stages: STAGES }] }));
  assert.equal(url.searchParams.get("pipeline_id"), "s2c");
  const page = Number(url.searchParams.get("page"));
  const wanted = cards.filter((c) => url.searchParams.get("status") !== "open" || c.status === "open");
  const sent = wanted.slice(0, wanted.length - kilo.hides).slice((page - 1) * 100, page * 100);
  return Promise.resolve(Response.json({ opportunities: sent, meta: { total: wanted.length, nextPage: page * 100 < wanted.length ? page + 1 : "" } }));
};
/** The members beside the leads, as their page sends them (member-list/list.test.ts); an error when they can't be read */
const NOBODY = { view: "today", asOf: "2026-12-28T17:00:00Z", day: "2026-12-28", pick: "yet", unreadable: null, nobody: true, payments: [], picks: [], repliesFrom: "2026-12-28T08:00:00Z", replies: [], talked: [] };
let members: Json = NOBODY;
let memberReads = 0;
const read: Read = (page, query, id) => {
  if (page !== "member-list") return readPage(page, query, id);
  memberReads++;
  return members instanceof Error ? Promise.reject(members) : Promise.resolve(members as unknown);
};
const { ask } = testDoor(salesLookUps(read));
/** What is to be sent, without what only the assistant reads */
const message = (text: string) => /SEND THIS[^\n]*:\n([\s\S]*?)\n\n(?=[A-Z]{3}|The members)/.exec(text)![1]!;
/** The leads' part of it */
const lines = (text: string) => message(text).split("\n\n")[1]!.split("\n");

beforeEach(() => {
  cards = [];
  asked = [];
  kilo = { status: 200, hides: 0 };
  members = NOBODY;
  memberReads = 0;
});

test("the list is the open cards in the four columns, and nobody else", async () => {
  put("Day 2", "Ada Two");
  put("Day 3", "Ben Three");
  put("Day 3", "Cal Three");
  put("Needs Human", "Dee Human");
  put("Day 3", "Gone Lead", { status: "abandoned" });
  put("Day 1 ", "Lost Lead", { status: "lost" });
  put("Day 11", "Eleven Lead");
  put("Day 4", "Four Lead");
  put("Awaiting", "Waits Lead");
  put("In Communication", "Talks Lead");
  const { text, pictures, isError } = await ask("call_list", { they_wrote: "what's left?" });
  assert.equal(isError, false);
  assert.deepEqual(pictures, []);
  assert.match(message(text), /^(Mon|Tues|Wednes|Thurs|Fri|Satur|Sun)day, \d{1,2}:\d\d [AP]M\n\n[\s\S]*\n\nMembers: all done\n✅ Payments: clear$/);
  assert.deepEqual(lines(text), ["✅ Day 1: clear", "🔲 Day 2: 1 lead", "🔲 Day 3: 2 leads", "🔲 Needs human today: 1 lead"]);
  assert.match(text, /\nDay 1 \(nobody\)\nDay 2 \(1\)\n- Ada Two \| in it since Thu, Dec 10 \| https:\/\/kilo\S+k-c1\nDay 3 \(2\)\n- Ben Three .*\n- Cal Three /);
  assert.doesNotMatch(text, /Gone|Lost|Eleven|Four Lead|Waits|Talks|undefined|null/);
});

test("a card that moves is off the list the next time somebody asks, however soon", async () => {
  put("Day 3", "Ben Three");
  put("Day 3", "Cal Three");
  assert.equal(lines((await ask("call_list")).text)[2], "🔲 Day 3: 2 leads");
  cards[0]!.pipelineStageId = stage("In Communication");
  cards[1]!.pipelineStageId = stage("Needs Human");
  put("Day 1 ", "New Lead");
  assert.deepEqual(lines((await ask("call_list")).text), ["🔲 Day 1: 1 lead", "✅ Day 2: clear", "✅ Day 3: clear", "🔲 Needs human today: 1 lead"]);
  cards = [];
  const { text } = await ask("call_list");
  assert.match(message(text), / [AP]M\n\n✅ Day 1: clear\n✅ Day 2: clear\n✅ Day 3: clear\n✅ Needs human today: clear\n\nMembers: all done\n✅ Payments: clear$/);
});

test("no answer or half an answer from Kilo is no list, never an older or a shorter one", async () => {
  for (let i = 0; i < 12; i++) put("Day 3", `Lead Number${"abcdefghijkl"[i]}`);
  await ask("call_list");
  kilo.hides = 5;
  const half = await ask("call_list");
  assert.equal(half.isError, true);
  assert.match(half.text, /Kilo sent only 7 of 12 open cards/);
  kilo = { status: 500, hides: 0 };
  const down = await ask("call_list", { picture: true });
  assert.equal(down.isError, true);
  assert.deepEqual(down.pictures, []);
  for (const { text } of [half, down]) assert.doesNotMatch(text, /SEND|🔲|✅|clear/);
});

test("a column that was renamed is said, not called clear", () => {
  const stages = STAGES.map((s) => (s.name.startsWith("Day 2") ? { ...s, name: "Second try" } : s));
  assert.throws(() => columnsOf({ stages, cards: [] }), /no column called "Day 2" any more/);
});

test("more than a page of open cards: all of them are counted", async () => {
  for (let i = 0; i < 130; i++) put(i % 2 ? "Day 4" : "Day 3", `Lead ${"abcdefghijklmnopqrstuvwxyz"[i % 26]}x`);
  assert.equal(lines((await ask("call_list")).text)[2], "🔲 Day 3: 65 leads");
  assert.equal(asked.filter((p) => p.endsWith("/search")).length, 2);
});

test("names as people say them; a number or a mail address never gets out", async () => {
  put("Day 1 ", "sam ONE");
  put("Day 1 ", "Sam Two");
  put("Day 2", "𝒦𝒶𝓇𝓁𝒶 Sample karla.sample@mail.example");
  put("Day 3", "(714) 555-0142");
  put("Day 3", "7145550199", { contact: { name: "Rae Written" } });
  put("Needs Human", "Rob Tan");
  put("Needs Human", "Rob Teal");
  put("Needs Human", "");
  const { text } = await ask("call_list");
  for (const name of ["- sam ONE |", "- Karla Sample |", "- Number …0142 |", "- Rae Written |", "- No name |"]) assert.ok(text.includes(`\n${name}`), `${name}\n${text}`);
  assert.doesNotMatch(text, /555|@/);
  const board = columnsOf({ stages: STAGES, cards: cards.map((c) => ({ contactId: c.contactId, contactName: c.contact.name, cardName: c.name, stageId: c.pipelineStageId, since: c.lastStageChangeAt })) });
  assert.deepEqual(board.map((c) => c.leads.map((l) => l.label)), [["Sam O.", "Sam T."], ["Karla S."], [null, "Rae W."], ["Rob Tan", "Rob Teal", null]]);
});

test("a name is the first one in full and a letter of the last one; all of it only when two people would read the same", () => {
  const all = ["ADA OWES", "Bo", "Cy Anna Lee Moss", "Di (Dee) Rang", "Ed Poe Jr", "Flo New-Old", "Gus Tan", "Gus Teal"];
  assert.deepEqual(all.map((n) => labelOf(n, all)), ["Ada O.", "Bo", "Cy M.", "Di R.", "Ed P.", "Flo N.", "Gus Tan", "Gus Teal"]);
  assert.equal(labelOf("Ada Owes", ["Ada Owes", "ada owes"]), "Ada O."); // the same person twice
});

test("asked to see the list it is a picture with the names, also when the assistant doesn't say so", async () => {
  put("Day 3", "Ben Three");
  put("Needs Human", "(714) 555-0142");
  for (const args of [{ picture: true }, { they_wrote: "Show me the new list now for the sales reminders" }, { picture: false, they_wrote: "what's the updated list as of now?" }]) {
    const { text, pictures } = await ask("call_list", args);
    assert.equal(pictures.length, 1, JSON.stringify(args));
    assert.match(text, /^SEND THE PICTURE that comes with this, as it is and by itself\./);
    assert.doesNotMatch(text, /SEND THIS|🔲/);
    assert.match(text, /\n- Ben Three \|/); // for who asks about somebody next
    const { width, format } = await sharp(Buffer.from(pictures[0]!.data!, "base64")).metadata();
    assert.deepEqual([width, format], [1080, "jpeg"]);
  }
});

test("any board can be drawn: nobody, one, and more names than there is room for", async () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ({ kiloId: String(i), name: `Person ${i}`, label: i % 9 ? `Person${i}` : null, since: null }));
  const at = new Date("2026-12-30T01:05:00Z"); // still Tuesday in Anaheim
  const heights = await Promise.all([0, 1, 60].map(async (n) => (await sharp(await drawBoard(["Day 1", "Day 2", "Day 3", "Needs human today"].map((title) => ({ title, leads: many(n) })), at)).metadata()).height));
  assert.ok(heights[0]! <= heights[1]! + 1 && heights[1]! < heights[2]! && heights[2]! < 1300, heights.join());
  assert.equal(listText([{ title: "Day 1", leads: many(1) }], at), "Tuesday, 5:05 PM\n\n🔲 Day 1: 1 lead");
});

const PICKED = {
  ...NOBODY,
  pick: "done",
  nobody: false,
  picks: [
    { memberId: "6", name: "Flo New", label: "Flo", line: "welcome, joined Dec 24", why: "New", done: null, tried: null, booked: null },
    { memberId: "2", name: "Bo Quiet", label: "Bo", line: "3 weeks quiet", why: "Strong habit", done: "came to class", tried: null, booked: null },
  ],
  payments: [{ memberId: "1", name: "Ada Owes", label: "Ada", owes: 112, tried: "texted", text: "- Ada Owes (member 1) owes $112: Thu, Dec 3 Plan $112" }],
  paymentsResting: [{ memberId: "7", name: "Gus Pays", owes: 48, why: "wrote back on 2026-12-28" }],
  replies: [
    { memberId: "3", name: "Cy Wrote", label: "Cy", waiting: true, answered: false, before: { at: "2026-12-28T17:00:00Z", by: "us", who: "Sam", how: "text", text: "All good?" }, theirs: [{ at: "2026-12-28T19:00:00Z", by: "them", who: null, how: "text", text: "Me duele el pie" }] },
    { memberId: "4", name: "Di Rang", label: "Di", waiting: true, answered: false, before: null, theirs: [{ at: "2026-12-28T18:00:00Z", by: "them", who: null, how: "call", text: "rang, nobody picked up", call: "missed" }] },
  ],
  talked: [{ memberId: "5", name: "Ed Spoke", calls: [{ at: "2026-12-28T18:30:00Z", by: "us", who: "Sam", how: "call", text: "talked on the phone, 4 min", call: "talked" }] }],
};
test("the members under the leads: ticked off, and what they said for the assistant to put into words", async () => {
  put("Day 3", "Ben Three");
  members = PICKED;
  const { text } = await ask("call_list");
  assert.match(text, /^SEND THIS as one message, word for word, with what they said in place of each \[ \]:\n/);
  assert.match(message(text), /🔲 Day 3: 1 lead\n✅ Needs human today: clear\n\nMembers: 2 to do\n🔲 Payments: Ada \$112 \(texted\)\n🔲 Flo: welcome, joined Dec 24\n✅ Bo: came to class\n\nWrote back today\n💬 Cy: \[ \]\n💬 Di: called, nobody picked up$/);
  assert.match(text, /\nCy \(Cy Wrote, member 3\): we haven't answered yet\n {2}Mon, Dec 28, 9:00 AM, Sam \(text\): All good\?\n {2}Mon, Dec 28, 11:00 AM, THEM \(text\): Me duele el pie\n/);
  assert.match(text, /\n- Bo Quiet \(member 2\): came to class\. Picked because: Strong habit\n/);
  assert.match(text, /PAYMENTS, what is unpaid[^\n]*\n- Ada Owes \(member 1\) owes \$112: Thu, Dec 3 Plan \$112\. texted today\n/);
  assert.match(text, /off the payments line today\n- Gus Pays \(member 7\) owes \$48: wrote back/);
  assert.match(text, /\n- Ed Spoke: Mon, Dec 28, 10:30 AM, talked on the phone, 4 min\n/);
  assert.doesNotMatch(text, /Di Rang|undefined|null/); // nothing of hers to put into words
  const seen = await ask("call_list", { picture: true });
  assert.equal(seen.pictures.length, 1);
  assert.doesNotMatch(seen.text, /🔲|\[ \]/);
  assert.match(seen.text, /Me duele el pie/); // for who asks what somebody wrote
});

test("nobody picked today: the assistant does that first, and sends nothing before", async () => {
  members = { ...PICKED, pick: "yet", picks: [], replies: [] };
  for (const args of [{}, { picture: true }]) {
    const { text, pictures } = await ask("call_list", args);
    assert.match(text, /^DON'T SEND ANYTHING YET\.[\s\S]*member_cards[\s\S]*member_picks[\s\S]*Only if one of the two fails[\s\S]*\nMembers: not picked yet today\n🔲 Payments: Ada/);
    assert.equal(pictures.length, 0);
  }
  for (const pick of ["early", "unreadable"]) {
    members = { ...PICKED, pick, unreadable: "the table isn't there", picks: [], replies: [] };
    assert.match((await ask("call_list")).text, /^SEND THIS, word for word/, pick);
  }
});

test("when the members can't be read the leads go out all the same", async () => {
  put("Day 3", "Ben Three");
  members = new Error("GymMaster didn't send the classes");
  const { text, isError } = await ask("call_list");
  assert.equal(isError, false);
  assert.match(message(text), /🔲 Day 3: 1 lead\n✅ Needs human today: clear\n\nMembers: couldn't be read$/);
  assert.match(text, /GymMaster didn't send the classes\. Send the message as it is/);
  assert.equal(memberReads, 2); // once more when it failed at once
  assert.equal((await ask("call_list", { picture: true })).pictures.length, 1);
});

test("what counts as asking to see the list", () => {
  for (const yes of ["show me my list", "Show me the new list now for the sales reminders", "list?", "send me the picture", "what’s the list", "can I see today's list", "updated list pls", "pull up the sales list"]) assert.equal(asksToSee(yes), true, yes);
  for (const no of ["what's left?", "who is in day 3", "how many need a human", "anyone new?", "take Sam off", ""]) assert.equal(asksToSee(no), false, no);
});
