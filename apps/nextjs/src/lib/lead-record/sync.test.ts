/**
 * What the hourly job makes of Kilo and GymMaster (no network, no database). Everybody here is invented.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/lead-record/sync.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { KiloContact } from "../kilo";
import type { KiloMessage } from "../kilo-leads-core";
import type { Card } from "./facts";
import type { Before, KiloRecords } from "./sync";
import { EMPTY_BESIDE, EMPTY_LOG, gymIndex, NOT_A_REAL_LEAD, RULES, UNREAD } from "./facts";
import { logOf } from "./funnel";
import { readWork, withTasks, workOut } from "./sync";

const NOW = new Date("2026-12-24T20:00:00Z");
const at = (when: string) => new Date(`2026-${when.replace(" ", "T")}:00-08:00`).toISOString();
const contact = (id: string, over: Partial<KiloContact> = {}): KiloContact => ({ id, firstName: "Robin", lastName: id, phone: "+17145550101", email: `${id}@example.com`, tags: [], customFields: [], dateAdded: at("12-20 09:00"), source: "Website", ...over });
const asked = (when: string): KiloMessage => ({ id: `m ${when}`, dateAdded: at(when), messageType: "TYPE_SMS", direction: "inbound", body: "How much is it?" });

function run(given: { contacts: KiloContact[]; moved?: string; before?: Record<string, Partial<Before>>; bookings?: Record<string, unknown>[]; read?: (id: string, moved: string) => Promise<KiloMessage[]>; now?: Date; texts?: Map<string, number>; cards?: Record<string, Card> }) {
  const kilo: KiloRecords = {
    contacts: given.contacts,
    cards: new Map(Object.entries(given.cards ?? {}).map(([id, c]) => [id, { ...c, owner: null, moved: "1" }])),
    conversations: new Map(given.contacts.map((c) => [c.id, { id: `conv ${c.id}`, moved: given.moved ?? "1" }])),
    appointments: new Map(),
    starred: new Set(),
    question: () => undefined,
    memberNumber: () => null,
    nameOf: () => null,
  };
  const people = given.contacts.map((c) => ({ id: `9${c.id}`, name: `Robin ${c.id}`, phone: null, email: c.email ?? null }));
  const before = new Map(Object.entries(given.before ?? {}).map(([id, b]) => [id, { seen: "", log: { ...EMPTY_LOG, ...EMPTY_BESIDE }, bookedOn: null, ...b }]));
  return workOut({ kilo, gym: gymIndex(people, given.bookings ?? [], [], "2026-12-24"), listed: () => ({ now: false, months: [], finalized: "2026-11" }), before, read: given.read ?? (() => Promise.resolve([asked("12-21 09:00")])), texts: given.texts, now: given.now ?? NOW });
}

test("a conversation is read again only when it moved, and whoever reads it is told how it stands", async () => {
  const told: string[][] = [];
  const read = (...said: string[]) => (told.push(said), Promise.resolve([asked("12-21 09:00")]));
  const first = await run({ contacts: [contact("a")], read });
  assert.deepEqual([told, first.read, first.rows[0]!.talkedAt?.toISOString()], [[["conv a", "1"]], 1, at("12-21 09:00")]);
  const kept = { a: { seen: first.rows[0]!.seen, log: logOf(first.rows[0]!) } };
  const again = await run({ contacts: [contact("a")], before: kept, read });
  assert.deepEqual([told.length, again.read, again.rows[0]!.talkedAt?.toISOString()], [1, 0, at("12-21 09:00")]);
  await run({ contacts: [contact("a")], before: kept, read, moved: "2" });
  assert.deepEqual(told.at(-1), ["conv a", "2"]);
});

test("a conversation is read again when one more of our own texts in it is known", async () => {
  let reads = 0;
  const read = () => (reads++, Promise.resolve([asked("12-21 09:00")]));
  const texts = (n: number) => ({ contacts: [contact("a"), contact("b")], read, texts: new Map([["a", n]]) });
  const { rows } = await run({ ...texts(0) });
  const kept = (these: typeof rows) => Object.fromEntries(these.map((r) => [r.kiloId, { seen: r.seen, log: logOf(r) }]));
  assert.equal(rows[0]!.seen, (await run({ contacts: [contact("a")], read })).rows[0]!.seen, "without any, nothing changes for anybody");
  reads = 0;
  const one = await run({ ...texts(1), before: kept(rows) });
  assert.deepEqual([reads, one.rows[0]!.talkedAt?.toISOString()], [1, at("12-21 09:00")]);
  await run({ ...texts(1), before: kept(one.rows) });
  assert.equal(reads, 1, "and not again after that");
});

test("a conversation Kilo won't show: someone new isn't counted yet, someone known stays as they were, and both are read again", async () => {
  const read = () => Promise.reject(new Error("busy"));
  const { rows, unreadable } = await run({ contacts: [contact("new"), contact("known")], before: { known: { seen: "old", log: { ...EMPTY_LOG, ...EMPTY_BESIDE, talkedAt: at("12-21 09:00"), theirMessages: 1 } } }, read });
  const [fresh, known] = rows;
  assert.deepEqual([unreadable, fresh!.leftOut, known!.leftOut, known!.talkedAt?.toISOString(), known!.seen], [2, UNREAD, null, at("12-21 09:00"), "old"]);
  const next = await run({ contacts: [contact("new")], before: { new: { seen: fresh!.seen, log: logOf(fresh!) } } });
  assert.deepEqual([next.read, next.rows[0]!.leftOut], [1, null]);
  // Under other rules since: still not counted while it can't be read
  const later = await run({ contacts: [contact("new")], before: { new: { seen: `${RULES - 1}|unread`, log: logOf(fresh!) } }, read });
  assert.equal(later.rows[0]!.leftOut, UNREAD);
});

test("a class still to come was booked on the day it was first seen, whatever the rules are since", async () => {
  const bookings = [{ "Member ID": "9a", Name: "Robin a", "Booking Date": "Dec 28 2026", "Booking Result": "Booking", "Class Name": "Strength Training" }];
  const booked = async (bookedOn: string | null, seen: string, now = NOW) => (await run({ contacts: [contact("a")], bookings, before: { a: { seen, bookedOn } }, now })).rows[0]!.bookedOn;
  assert.equal(await booked(null, ""), "2026-12-24", "GymMaster doesn't say when");
  for (const seen of [`${RULES}|conv a|1|`, "1|conv a|1|"]) assert.equal(await booked("2026-12-22", seen), "2026-12-22", seen);
});

test("tasks are looked up for whoever somebody works on first, and not for who joined, opted out or isn't a lead", async () => {
  const { rows } = await run({ contacts: ["silent", "talked", "booked", "joined", "out", "old", "seller"].map((id) => contact(id)) });
  const own = rows.map((l) => ({ ...l, talkedAt: null as Date | null, bookedOn: null as string | null, lastWordAt: null as Date | null }));
  const set = (name: string, over: Partial<(typeof own)[number]>) => Object.assign(own.find((l) => l.kiloId === name)!, over);
  set("talked", { talkedAt: new Date(at("12-02 09:00")), lastWordAt: new Date(at("12-02 09:00")) });
  set("booked", { bookedOn: "2026-12-22", lastWordAt: new Date(at("12-22 09:00")) });
  set("joined", { joinedOn: "2026-12-22" });
  set("out", { optedOut: true });
  set("old", { loaded: true });
  set("seller", { leftOut: "sales pitch" });
  assert.deepEqual(withTasks(own).map((l) => l.kiloId), ["booked", "talked", "silent"]);
  set("seller", { leftOut: NOT_A_REAL_LEAD });
  assert.deepEqual(withTasks(own).map((l) => l.kiloId), ["booked", "talked", "silent", "seller"], "a later note may say something else");
});

test("tasks and notes: what Kilo has now, when it was looked at, and for who it won't answer what was known", async () => {
  const { rows } = await run({ contacts: ["talked", "silent", "busy"].map((id) => contact(id)) });
  const known = { readAt: at("12-23 09:00"), notes: [{ at: at("12-22 09:00"), by: "Sam" }] };
  for (const l of rows) l.talkedAt = l.kiloId === "silent" ? null : new Date(at("12-21 09:00"));
  rows.find((l) => l.kiloId === "busy")!.log = { ...logOf(rows.find((l) => l.kiloId === "busy")!), tab: known };
  const asked: string[] = [];
  const { looked, unread } = await readWork(rows, (id) => (id === "u-sam" ? "Sam" : null), {
    tasksOn: (id) => (id === "busy" ? Promise.reject(new Error("429")) : Promise.resolve([{ id: "done", completed: true, dueDate: at("12-23 09:00") }, { id: "open", completed: false, dueDate: at("12-22 09:00") }, { id: "no day", completed: false }])),
    notesOn: (id) => (asked.push(id), Promise.resolve([{ id: "2", body: "<p>Not right now. Call back in March</p>", userId: "u-sam", dateAdded: at("12-22 09:00") }, { id: "1", body: "Likes classes", userId: "u-sam", dateAdded: at("12-21 09:00") }, { id: "0", body: "Transferred from the other gym", userId: "u-sam", dateAdded: at("12-20 09:00") }])),
  });
  assert.deepEqual([asked, unread, looked.map((l) => l.kiloId).sort()], [["talked"], 1, ["silent", "talked"]], "nobody has talked to the silent one, so there is nothing to have noted");
  const talked = logOf(looked.find((l) => l.kiloId === "talked")!);
  assert.deepEqual([talked.tasks, talked.lastTaskDue], [[{ id: "open", due: at("12-22 09:00") }], at("12-23 09:00")]);
  assert.deepEqual(talked.tab!.notes, [{ at: at("12-21 09:00"), by: "Sam" }, { at: at("12-22 09:00"), by: "Sam", promises: true, reason: "not_now" }], "oldest first, without their words");
  assert.ok(Date.now() - Date.parse(talked.tab!.readAt) < 60_000);
  assert.equal(logOf(looked.find((l) => l.kiloId === "silent")!).tab, null);
  // The next run keeps what is known of the tab, and reads the reason for closing in it
  const next = await run({ contacts: [contact("talked")], before: { talked: { log: talked } }, cards: { talked: { stage: "Day 11", status: "abandoned", closedAt: at("12-22 10:00") } } });
  assert.deepEqual([logOf(next.rows[0]!).tab, logOf(next.rows[0]!).closed], [talked.tab, { at: at("12-22 10:00"), reason: "Not right now" }]);
  assert.equal(next.rows[0]!.leftOut, null);
});

test("a reason written on the tab counts from the run that reads it, and a later note puts right what an earlier one said", async () => {
  const cards = { a: { stage: "Day 11", status: "abandoned", closedAt: at("12-22 19:00") } };
  const readTab = async (rows: Awaited<ReturnType<typeof run>>["rows"], notes: { body: string; when: string }[]) => {
    for (const l of rows) l.talkedAt = new Date(at("12-21 09:00"));
    return (await readWork(rows, () => "Sam", { tasksOn: () => Promise.resolve([]), notesOn: () => Promise.resolve(notes.map((n, i) => ({ id: String(i), body: n.body, userId: "u-sam", dateAdded: at(n.when) }))) })).looked[0]!;
  };
  const wrong = { body: "Not a real lead", when: "12-22 19:05" };
  const first = await readTab((await run({ contacts: [contact("a")], cards })).rows, [wrong]);
  assert.equal(logOf(first).closed?.reason, "Not a real lead");
  const out = (await run({ contacts: [contact("a")], before: { a: { log: logOf(first) } }, cards })).rows;
  assert.equal(out[0]!.leftOut, NOT_A_REAL_LEAD);
  const second = await readTab(out, [wrong, { body: "Price. Is a real one after all", when: "12-23 09:00" }]);
  const back = (await run({ contacts: [contact("a")], before: { a: { log: logOf(second) } }, cards })).rows[0]!;
  assert.deepEqual([back.leftOut, logOf(back).closed?.reason], [null, "Price"]);
});

test("a card closed as not a real lead takes them out, and opening it again puts them back", async () => {
  const closed = async (status: string, reason: string) => (await run({ contacts: [contact("a")], cards: { a: { stage: "Day 11", status, closedAt: at("12-22 10:00"), reason } } })).rows[0]!.leftOut;
  assert.equal(await closed("abandoned", "Not a real lead"), NOT_A_REAL_LEAD);
  assert.equal(await closed("abandoned", "Price"), null);
  assert.equal(await closed("open", "Not a real lead"), null);
});

test("a card that is gone from the board: the first time it was missed is kept, until there is one again", async () => {
  const carded: KiloMessage = { id: "m card", dateAdded: at("12-21 09:00"), messageType: "TYPE_ACTIVITY_OPPORTUNITY", direction: "outbound", activity: { data: { id: "c1", pipeline: "S2C", status: "open", stage: { newStageName: "Day 1" } } } };
  const read = () => Promise.resolve([carded]);
  const card = { stage: "Day 1", status: "open" } as Card;
  const first = await run({ contacts: [contact("a")], read, cards: { a: card } });
  assert.deepEqual([logOf(first.rows[0]!).moves.length, logOf(first.rows[0]!).cardGoneAt], [1, null]);
  const kept = (r: typeof first) => ({ a: { seen: r.rows[0]!.seen, log: logOf(r.rows[0]!) } });
  const gone = await run({ contacts: [contact("a")], read, before: kept(first) });
  assert.equal(logOf(gone.rows[0]!).cardGoneAt, NOW.toISOString());
  const later = await run({ contacts: [contact("a")], read, before: kept(gone), now: new Date("2026-12-24T23:00:00Z") });
  assert.equal(logOf(later.rows[0]!).cardGoneAt, NOW.toISOString());
  const back = await run({ contacts: [contact("a")], read, before: kept(later), cards: { a: card } });
  assert.equal(logOf(back.rows[0]!).cardGoneAt, null);
  const longAgo = await run({ contacts: [contact("a")], read, before: { a: { seen: `${RULES - 1}|conv a|1|`, log: { ...EMPTY_LOG, ...EMPTY_BESIDE } } } }); // already gone at the last look
  assert.equal(logOf(longAgo.rows[0]!).cardGoneAt, at("12-21 09:00"));
  const never = await run({ contacts: [contact("b")] }); // someone who never had a card
  assert.equal(logOf(never.rows[0]!).cardGoneAt, null);
});
