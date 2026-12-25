/**
 * What the hourly job makes of Kilo and GymMaster (no network, no database). Everybody here is invented.
 *   GYM_BUSINESS_ID=x POSTGRES_URL=postgres://u:p@localhost/x npx tsx --test --tsconfig tsconfig.json src/lib/lead-record/sync.test.ts
 */

import assert from "node:assert/strict";
import { test } from "node:test";

import type { KiloContact } from "../kilo";
import type { KiloMessage } from "../kilo-leads-core";
import type { Before, KiloRecords } from "./sync";
import { EMPTY_BESIDE, EMPTY_LOG, gymIndex, RULES, UNREAD } from "./facts";
import { logOf } from "./funnel";
import { withTasks, workOut } from "./sync";

const NOW = new Date("2026-12-24T20:00:00Z");
const at = (when: string) => new Date(`2026-${when.replace(" ", "T")}:00-08:00`).toISOString();
const contact = (id: string, over: Partial<KiloContact> = {}): KiloContact => ({ id, firstName: "Robin", lastName: id, phone: "+17145550101", email: `${id}@example.com`, tags: [], customFields: [], dateAdded: at("12-20 09:00"), source: "Website", ...over });
const asked = (when: string): KiloMessage => ({ id: `m ${when}`, dateAdded: at(when), messageType: "TYPE_SMS", direction: "inbound", body: "How much is it?" });

function run(given: { contacts: KiloContact[]; moved?: string; before?: Record<string, Partial<Before>>; bookings?: Record<string, unknown>[]; read?: (id: string, moved: string) => Promise<KiloMessage[]>; now?: Date }) {
  const kilo: KiloRecords = {
    contacts: given.contacts,
    cards: new Map(),
    conversations: new Map(given.contacts.map((c) => [c.id, { id: `conv ${c.id}`, moved: given.moved ?? "1" }])),
    appointments: new Map(),
    starred: new Set(),
    question: () => undefined,
    memberNumber: () => null,
    nameOf: () => null,
  };
  const people = given.contacts.map((c) => ({ id: `9${c.id}`, name: `Robin ${c.id}`, phone: null, email: c.email ?? null }));
  const before = new Map(Object.entries(given.before ?? {}).map(([id, b]) => [id, { seen: "", log: { ...EMPTY_LOG, ...EMPTY_BESIDE }, bookedOn: null, ...b }]));
  return workOut({ kilo, gym: gymIndex(people, given.bookings ?? [], [], "2026-12-24"), listed: () => ({ now: false, months: [], finalized: "2026-11" }), before, read: given.read ?? (() => Promise.resolve([asked("12-21 09:00")])), now: given.now ?? NOW });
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
});
