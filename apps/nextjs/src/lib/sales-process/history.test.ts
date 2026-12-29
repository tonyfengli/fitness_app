/**
 * The sales list over time: the rule by itself, and from a made-up Kilo to what the assistant gets, through the real page
 * and the real tool (no network, no database). Everyone here is invented.
 *   NODE_OPTIONS=--conditions=react-server GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/sales-process/history.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import { db } from "@acme/db/client";

import type { KiloMessage } from "../kilo-leads-core";
import type { BoardCard } from "../kilo-leads";
import type { CardMove, Touch } from "../lead-record/facts";
import type { LeadRow } from "../lead-record/store";
import type { Carded } from "./history";
import { ptDay } from "../kilo-leads-core";
import { EMPTY_BESIDE, EMPTY_LOG, readLog } from "../lead-record/facts";
import { upToNow } from "../lead-record/fresh";
import { testDoor } from "../mcp/changes/test-door";
import { readPage } from "../mcp/look-ups/read";
import { salesLookUps } from "../mcp/look-ups/sales";
import { countsAt, stepsOf, stretch } from "./history";

const [D1, D2, D3, HUMAN, D4, TALKS, BOOKED] = ["Day 1 · New Lead · Call Needed", "Day 2 · Call Needed", "Day 3 · Call Needed", "Needs Human Today", "Day 4", "In Communication (Auto)", "Booking Confirmed"] as const;
const at = (when: string) => new Date(`2026-12-${when.replace(" ", "T")}:00-08:00`).toISOString();
const t = (when: string) => Date.parse(at(when));
const move = (when: string, from: string | null, to: string, status = "open", card = "c1"): CardMove => ({ at: at(when), card, from, to, status });
const we = (when: string, more: Partial<Touch> = {}): Touch => ({ at: at(when), by: "us", how: "call", ...more }) as Touch;
const lead = (kiloId: string, moves: CardMove[], more: Partial<Carded> = {}): Carded => ({ kiloId, moves, touches: [], goneAt: null, ...more });
const counts = (all: Carded[], when: string) => countsAt(all, t(when)).map((c) => c.count).join("/");
const day = (all: Carded[], d: string, until = "23:59") => stretch(all, t(`${d} 00:00`), t(`${d} ${until}`), ptDay);

test("the board at any moment: a card stands where its last move put it", () => {
  const all = [lead("a", [move("27 13:00", D2, D3), move("28 12:03", D3, TALKS)]), lead("b", [move("28 07:55", null, D1), move("28 09:30", D1, HUMAN)]), lead("c", [move("26 10:00", D1, D4)])];
  assert.equal(counts(all, "28 07:54"), "0/0/1/0");
  assert.equal(counts(all, "28 07:55"), "1/0/1/0"); // on it from that very moment
  assert.equal(counts(all, "28 12:02"), "0/0/1/1");
  assert.equal(counts(all, "28 12:03"), "0/0/0/1");
  assert.equal(counts(all, "26 09:59"), "1/1/0/0"); // before the first thing written down: where it came from
  assert.equal(counts(all, "20 00:00"), "1/1/0/0"); // but a card that was new then isn't there yet
});

test("an abandoned, lost or won card is off the list though it stays in its column, and back when it is opened again", () => {
  const all = [lead("a", [move("20 10:00", null, HUMAN), move("28 15:17", null, HUMAN, "abandoned"), move("28 16:00", null, HUMAN, "open")])];
  assert.deepEqual([counts(all, "28 15:16"), counts(all, "28 15:17"), counts(all, "28 16:00")], ["0/0/0/1", "0/0/0/0", "0/0/0/1"]);
  const before = day(all, "28", "15:30");
  assert.deepEqual([before.atStart, before.left, before.atEnd, before.leftTo], [1, 1, 0, [{ to: "marked Abandoned", count: 1 }]]);
  const after = day(all, "28");
  assert.deepEqual([after.atStart, after.cameOn, after.left, after.atEnd], [1, 0, 0, 1]);
});

test("the counts always add up, whoever goes back and forth", () => {
  const all = [
    lead("stays", [move("22 10:00", null, HUMAN)]),
    lead("inside", [move("28 09:00", null, D1), move("28 12:00", D1, TALKS)]),
    lead("again", [move("22 10:00", null, D2), move("28 09:00", D2, TALKS), move("28 16:00", TALKS, HUMAN)]),
    lead("between", [move("22 10:00", null, D2), move("28 13:00", D2, D3)]),
    lead("never", [move("22 10:00", null, TALKS), move("28 13:00", TALKS, BOOKED)]),
  ];
  const s = day(all, "28");
  assert.equal(s.atStart + s.cameOn - s.left, s.atEnd);
  assert.deepEqual([s.atStart, s.cameOn, s.left, s.atEnd], [3, 1, 1, 3]);
  const who = new Map(s.people.map((p) => [p.kiloId, p]));
  assert.equal(who.has("never"), false);
  assert.deepEqual(who.get("between")!.path.map((p) => p.to), ["Day 3"]);
  assert.deepEqual(who.get("again")!.path.map((p) => [p.to, p.onList]), [[TALKS, false], ["Needs human today", true]]);
  assert.equal(who.get("again")!.left, null);
  assert.equal(who.get("stays")!.since, at("22 10:00"));
});

test("whether anybody was in touch: that day, and in all the time they were on it", () => {
  const steps = [move("26 13:00", TALKS, D2), move("28 09:15", D2, D4)];
  const of = (touches: Touch[]) => { const [p] = day([lead("a", steps, { touches })], "28").people; return [p!.touchedThatDay, p!.touchedAtAll]; };
  assert.deepEqual(of([]), [false, false]);
  assert.deepEqual(of([we("25 10:00")]), [false, false]); // before they came onto it
  assert.deepEqual(of([we("26 09:00")]), [false, true]); // the day they came onto it
  assert.deepEqual(of([we("28 17:00")]), [true, true]); // the same day, after the card was moved
  assert.deepEqual(of([we("28 08:00", { by: "them" })]), [false, false]); // they called and nobody picked up
  assert.deepEqual(of([we("28 08:00", { by: "them", spoke: true, asks: "no" })]), [true, true]);
  assert.deepEqual(of([we("28 08:00", { by: "them", spoke: true, asks: "yes" })]), [false, false]); // a voicemail
  const { work } = day([lead("a", steps, { touches: [we("26 09:00")] }), lead("b", steps)], "28");
  assert.deepEqual([work.leftUntouched, work.neverTouched, work.calls], [2, 1, 0]);
});

test("two cards of one person: on the list as long as one of them is", () => {
  const steps = stepsOf(lead("a", [move("22 10:00", null, D2, "open", "old"), move("23 10:00", null, HUMAN, "open", "new"), move("24 10:00", null, D2, "abandoned", "old")]));
  assert.deepEqual(steps.map((s) => s.line), ["Day 2", "Needs human today", "Needs human today"]);
});

test("a card taken off the board leaves the list when that was seen", () => {
  const { left, leftTo } = day([lead("a", [move("22 10:00", null, D2)], { goneAt: at("28 10:15") })], "28");
  assert.deepEqual([left, leftTo], [1, [{ to: "card taken off the board", count: 1 }]]);
});

const event = (when: string, data: object): KiloMessage => ({ id: when, dateAdded: at(when), messageType: "TYPE_ACTIVITY_OPPORTUNITY", direction: "outbound", activity: { data } }) as KiloMessage;
test("the moves come out of a lead's log as Kilo writes them, only those of the board for leads", () => {
  const { moves } = readLog(
    [
      event("28 15:17", { id: "c1", pipeline: "S2C", status: "abandoned", stage: { newStageName: HUMAN } }),
      event("22 10:00", { id: "c1", pipeline: "S2C", status: "open", stage: { newStageName: D1 } }),
      event("23 10:00", { id: "c1", pipeline: "S2C", status: "open", stage: { newStageName: HUMAN, oldStageName: D1 } }),
      event("24 10:00", { id: "x9", pipeline: "Member Retention", status: "open", stage: { newStageName: "Day 1 of something else" } }),
    ],
    () => null,
  );
  assert.deepEqual(moves, [move("22 10:00", null, D1), move("23 10:00", D1, HUMAN), move("28 15:17", null, HUMAN, "abandoned")]);
});

test("the board has the last word when the log is a moment behind", () => {
  const card = { id: "c1", contactId: "a", status: "open", changedAt: at("28 14:00") } as BoardCard;
  const log = [move("22 10:00", null, D2)];
  assert.equal(upToNow(log, card, D2), log);
  assert.deepEqual(upToNow(log, card, TALKS).at(-1), move("28 14:00", D2, TALKS));
  assert.deepEqual(upToNow([], card, D2), [move("28 14:00", null, D2)]);
});

// ---------------------------------------------------------------------------
// From Kilo and the lead record to the assistant

Object.assign(process.env, { KILO_API_TOKEN: "made-up", KILO_LOCATION_ID: "gym", OPENCLAW_API_KEY: "x".repeat(40) }); // eslint-disable-line no-restricted-properties -- made up, for this test alone

const STAGES = [D1, D2, D3, HUMAN, D4, TALKS, BOOKED].map((name) => ({ id: `s-${name}`, name }));
interface Someone { id: string; name: string; column: string; status?: string; changed: string; messages: KiloMessage[]; saved?: Partial<LeadRow> | null }
const said = (when: string, direction: "inbound" | "outbound", body: string): KiloMessage => ({ id: `${when} ${body}`, dateAdded: at(when), messageType: "TYPE_SMS", direction, body, userId: direction === "outbound" ? "u1" : undefined, source: direction === "outbound" ? "app" : undefined }) as KiloMessage;
const rang = (when: string, seconds: number): KiloMessage => ({ id: `${when} call`, dateAdded: at(when), messageType: "TYPE_CALL", direction: "outbound", userId: "u1", meta: { call: { status: seconds ? "completed" : "no-answer", duration: seconds } } }) as KiloMessage;
let people: Someone[] = [];
let broken = "";
let logsRead: string[] = [];
const savedRow = (p: Someone): LeadRow =>
  ({
    id: `row-${p.id}`, kiloId: p.id, name: p.name, cameInAt: new Date(at("20 09:00")), loaded: false, leftOut: null, source: "Website", wants: "open_gym", owner: null, card: p.column, cardStatus: p.status ?? "open",
    reachedOutAt: null, reachedOutBy: null, talkedAt: null, bookedOn: null, showedOn: null, joinedOn: null, joinedPlan: null, listed: null, noShowOn: null, nextVisitOn: null, unmarkedOn: null, lastWordAt: null, lastWordBy: null,
    optedOut: false, memberId: null, matchedBy: null, seen: "", checkedAt: new Date(at("27 21:15")), log: { ...EMPTY_LOG, ...EMPTY_BESIDE, canCall: true, conversationId: `conv-${p.id}` }, ...p.saved,
  }) as unknown as LeadRow;
Object.assign(db, {
  select: () => ({ from: () => ({ where: () => Promise.resolve(people.filter((p) => p.saved !== null).map(savedRow)) }) }),
  selectDistinctOn: () => ({ from: () => ({ where: () => ({ orderBy: () => Promise.resolve([]) }) }) }),
});
globalThis.fetch = (input) => {
  const { pathname, searchParams } = new URL(input instanceof Request ? input.url : String(input));
  const log = /conversations\/conv-([^/]+)\/messages$/.exec(pathname)?.[1];
  if (log) {
    logsRead.push(log);
    if (log === broken) return Promise.resolve(new Response("down", { status: 500 }));
    return Promise.resolve(Response.json({ messages: { messages: [...people.find((p) => p.id === log)!.messages].sort((a, b) => b.dateAdded.localeCompare(a.dateAdded)), nextPage: false } }));
  }
  if (pathname.endsWith("/pipelines")) return Promise.resolve(Response.json({ pipelines: [{ id: "s2c", name: "S2C", stages: STAGES }] }));
  if (pathname.endsWith("/users/")) return Promise.resolve(Response.json({ users: [{ id: "u1", firstName: "Dana", lastName: "Sample" }] }));
  if (pathname.endsWith("/conversations/search")) {
    const contactId = searchParams.get("contactId");
    return Promise.resolve(Response.json({ conversations: people.filter((p) => !contactId || p.id === contactId).map((p) => ({ id: `conv-${p.id}`, contactId: p.id, lastMessageDate: Math.max(...p.messages.map((m) => Date.parse(m.dateAdded))) })) }));
  }
  assert.match(pathname, /opportunities\/search$/);
  const cards = people.map((p) => ({ id: `card-${p.id}`, contactId: p.id, name: p.name, contact: { name: p.name }, pipelineStageId: `s-${p.column}`, status: p.status ?? "open", createdAt: at("20 09:00"), lastStageChangeAt: at(p.changed) }));
  return Promise.resolve(Response.json({ opportunities: cards, meta: { total: cards.length, nextPage: "" } }));
};
const { ask } = testDoor(salesLookUps(readPage));
const moved = (id: string, when: string, from: string | null, to: string, status = "open") => event(when, { id: `card-${id}`, pipeline: "S2C", status, stage: { newStageName: to, ...(from ? { oldStageName: from } : {}) } });

test("asked how a day went: the snapshots, who left and what was done, each lead with what is known", async () => {
  people = [
    { id: "ada", name: "Ada Two", column: BOOKED, changed: "23 14:30", messages: [moved("ada", "22 13:00", null, D2), rang("23 10:15", 240), said("23 10:20", "outbound", "See you Saturday"), moved("ada", "23 14:30", D2, BOOKED)], saved: { wants: "classes", nextVisitOn: "2027-01-02" } },
    { id: "ben", name: "Ben Three", column: D4, changed: "23 09:15", messages: [moved("ben", "21 13:00", null, D3), moved("ben", "23 09:15", D3, D4)] },
    { id: "cal", name: "Cal Human", column: HUMAN, changed: "23 11:00", messages: [said("23 11:00", "inbound", "What does open gym cost?"), moved("cal", "23 11:00", D4, HUMAN)], saved: null },
    { id: "dee", name: "Dee Early", column: TALKS, changed: "20 10:00", messages: [moved("dee", "20 10:00", null, TALKS)] },
  ];
  const { text, isError } = await ask("call_list_history", { day: "2026-12-23" });
  assert.equal(isError, false, text);
  assert.match(text, /^THE SALES LIST, Wed, Dec 23\n/);
  assert.match(text, /In short: 2 on it at the start, 1 came on, 2 left it, 1 still on it at the end\./);
  assert.match(text, /Where they went: Booking Confirmed 1; Day 4 1\./);
  assert.match(text, /1 of the 2 left without a call or message from us that day, 1 of them without one in all the time they were on it\./);
  assert.ok(text.includes("Wednesday, 9:00 AM: 2 to do\n\n✅ Day 1: clear\n🔲 Day 2: 1 lead\n🔲 Day 3: 1 lead\n✅ Needs human today: clear\n"), text);
  assert.ok(text.includes("Wednesday, 4:00 PM: 1 to do\n\n✅ Day 1: clear\n✅ Day 2: clear\n✅ Day 3: clear\n🔲 Needs human today: 1 lead\n"), text);
  assert.match(text, /\n- Ada Two \| Day 2 → Booking Confirmed 2:30 PM \| on the list since Tue, Dec 22 \| 10:15 AM we called, talked, 10:20 AM we wrote \(text\) \| came in Sun, Dec 20, Website \|.*wants classes \| next visit Sat, Jan 2/);
  assert.match(text, /\n- Ben Three \| Day 3 → Day 4 9:15 AM \|.*LEFT WITHOUT A CALL OR MESSAGE FROM US IN ALL THE TIME THEY WERE ON IT/);
  assert.match(text, /\n- Cal Human \| not on it → Needs human today 11:00 AM \| 11:00 AM they wrote \(text\) \| came in within the last hour/);
  assert.doesNotMatch(text, /Dee|What does open gym cost|undefined|null|NaN/); // never their words, never who wasn't on it
});

test("a lead whose moves are kept and who is quiet since isn't read again; one Kilo won't show is said", async () => {
  const kept = [move("21 13:00", null, D3, "open", "card-eve"), move("23 09:15", D3, D4, "open", "card-eve")];
  people = [
    { id: "eve", name: "Eve Kept", column: D4, changed: "23 09:15", messages: [said("23 09:00", "inbound", "ok")], saved: { log: { ...EMPTY_LOG, ...EMPTY_BESIDE, conversationId: "conv-eve", moves: kept } } },
    { id: "fay", name: "Fay Broken", column: HUMAN, changed: "23 11:30", messages: [moved("fay", "23 11:30", null, HUMAN)] },
  ];
  logsRead = [];
  broken = "fay";
  const { text } = await ask("call_list_history", { from: "2026-12-22", to: "2026-12-24", times: ["09:00"] });
  broken = "";
  assert.equal(logsRead.includes("eve"), false);
  assert.match(text, /The log of 1 lead couldn't be read just now/);
  assert.match(text, /DAY BY DAY\n- Tue, Dec 22: 1 on it at the start, 0 came on, 0 left it, 1 still.*\n- Wed, Dec 23: 1 on it at the start, 1 came on, 1 left it, 1 still on it at the end \(Day 4 1\)/);
  assert.match(text, /- Tue, Dec 22 9:00 AM: Day 1 0 \| Day 2 0 \| Day 3 1 \| Needs human today 0\n- Wed, Dec 23 9:00 AM/);
  assert.match(text, /- Fay Broken \| not on it → Needs human today Wed, Dec 23 11:30 AM/); // the board itself still says where they are
});

test("what can't be asked is said, and nothing else", async () => {
  for (const [args, says] of [
    [{ day: "2026-12-20" }, /history begins on 2026-12-21/],
    [{ day: "2099-01-01" }, /neither can be in the future/],
    [{ from: "2026-12-24", to: "2026-12-22" }, /on or before/],
    [{ day: "2026-12-22", from: "2026-12-21" }, /not both/],
    [{ times: ["9am"] }, /times/],
  ] as const) {
    const { text, isError } = await ask("call_list_history", args as unknown as Record<string, unknown>);
    assert.equal(isError, true, JSON.stringify(args));
    assert.match(text, says);
    assert.doesNotMatch(text, /SNAPSHOTS/);
  }
});
