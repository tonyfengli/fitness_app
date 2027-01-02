/**
 * For the texting tests: a made-up gym. People in Kilo, what the lead record and the member pages say about
 * them, a Kilo that takes a text, refuses it or doesn't answer, and a record of texts with the same rules as
 * store.ts (which is tested on a real database by hand: docs/TEXTING.md). Nobody in it is real, and nothing
 * leaves this file.
 */

import type { Texting } from "../mcp/changes/texts";
import type { KiloContact } from "../kilo";
import type { Board } from "../kilo-leads";
import type { KiloMessage } from "../kilo-leads-core";
import type { Sources } from "./people";
import type { TextRow } from "./store";
import { KiloError } from "../kilo";
import { SECOND_CONTACT } from "../lead-record/facts";
import { FOUNDERS } from "../mcp/changes/test-door";
import { at, lead, them, us, visit } from "../sales-process/test-leads";
import { GYM_NUMBER } from "./kilo-text";
import { loadPeople } from "./people";
import { mayHaveGone } from "./store";

const STAGES = ["Day 1", "Day 2", "Booking Confirmed", "Needs Human Today", "In Communication"].map((name) => ({ id: `stage ${name}`, name }));

let phones = 0;
const contact = (id: string, first: string, last: string, over: Partial<KiloContact> = {}): KiloContact => ({
  id, firstName: first.toLowerCase(), lastName: last.toLowerCase(), firstNameRaw: first, lastNameRaw: last, phone: `+1714555${String(1000 + ++phones)}`, tags: [], ...over,
});
const off = (message: string) => ({ dnd: false, dndSettings: { SMS: { status: "active", message } } });

export const CONTACTS: KiloContact[] = [
  // The founders: Tony has two contacts, and only the one with his phone number is really his
  contact("kTonyEmpty", "Tony", "Example", { phone: null }),
  contact("kTony", "tony", "example", { phone: "+17145550001", email: "Tony@gym.example" }),
  contact("kTonyOther", "Tony", "Baker"),
  contact("kDana", "Dana", "Sample", { phone: "+17145550002" }),
  // Leads
  contact("kRobin", "robin", "vale", { assignedTo: "kilo-dana", tags: ["trial"] }),
  contact("kAlex1", "Alex", "Moss"),
  contact("kAlex2", "Alex", "Moss"),
  contact("kPatEmpty", "Pat", "Reed", { phone: null }),
  contact("kPat", "Pat", "Reed"),
  contact("kStop", "Morgan", "Stop", off("STOP")),
  contact("kNo", "Casey", "No"),
  contact("kJamie", "JAMIE", "LONG"),
  contact("kQuinn", "Quinn", "Park"),
  contact("kQuinnInsta", "quinn_fit", "", { phone: null }),
  contact("kKay", "Kay", "Lane"),
  contact("kAndy", "Andy", "North"),
  contact("kNoName", "", "", {}),
  contact("kPitch", "Rich", "Seller"),
  // Members
  contact("kLee", "Lee", "Strong"),
  contact("kLeeTwo", "Lee", "Strong", { phone: null }),
  contact("kMax", "🔥 Max", "Open"),
  contact("kMaxOld", "max", "open"),
  contact("kNia", "Nia", "Risk"),
  contact("kOwen", "Owen", "Owes"),
  contact("kPia", "Pia", "New"),
  contact("kRae", "Rae", "Nophone", { phone: null }),
  contact("kGus", "Gus", "Former"),
];

const member = (id: string, kiloId: string, over: Parameters<typeof lead>[1] = {}) => lead("10-01 08:00", { kiloId, name: kiloId, memberId: id, listed: "now", leftOut: "already a member", cardStatus: null, card: null, ...over });
export const LEADS = [
  lead("12-01 08:00", { kiloId: "kTony", name: "Tony Example", leftOut: "test contact", card: null, cardStatus: null }),
  lead("12-18 08:00", { kiloId: "kRobin", name: "Robin Vale", source: "Instagram ads", wants: "open_gym", owner: "Dana", touches: [us("12-26 09:00")] }),
  lead("12-10 08:00", { kiloId: "kAlex1", name: "Alex Moss", source: "Google" }),
  lead("12-12 08:00", { kiloId: "kAlex2", name: "Alex Moss" }),
  lead("12-12 08:00", { kiloId: "kPat", name: "Pat Reed" }),
  lead("12-12 08:00", { kiloId: "kStop", name: "Morgan Stop", touches: [us("12-20 09:00"), them("12-20 10:00", "text", { asks: "no" })] }),
  lead("12-12 08:00", { kiloId: "kNo", name: "Casey No", log: { saidNo: true } }),
  lead("12-14 08:00", { kiloId: "kJamie", name: "Jamie Long", touches: [us("12-20 09:00"), them("12-23 10:00")] }),
  // One person with two contacts: the visit is on the one without a phone number, which the lead record counts
  lead("12-05 08:00", { kiloId: "kQuinnInsta", name: "quinn_fit", memberId: "201", visits: [visit("12-15 17:00", "came")], card: null, cardStatus: null }),
  lead("12-10 08:00", { kiloId: "kQuinn", name: "Quinn Park", memberId: "201", leftOut: SECOND_CONTACT }),
  lead("12-20 08:00", { kiloId: "kKay", name: "Kay Lane", visits: [visit("12-28 17:00", "ahead")] }),
  lead("12-21 08:00", { kiloId: "kAndy", name: "Andy North", visits: [visit("2027-01-04 17:30", "ahead")] }),
  lead("12-21 08:00", { kiloId: "kPitch", name: "Rich Seller", leftOut: "sales pitch: ads" }),
  member("101", "kLee", { touches: [us("12-20 09:00")] }),
  member("101", "kLeeTwo", { touches: [us("12-27 09:00")] }),
  // A member since February who was put into Kilo this month: the record has their first payment since then
  member("102", "kMax", { touches: [us("12-20 09:00")], joinedOn: "2026-12-20" }),
  member("102", "kMaxOld"),
  member("103", "kNia", { touches: [them("12-24 10:00")] }),
  member("104", "kOwen"),
  member("105", "kPia"),
  member("107", "kRae"),
  member("108", "kGus", { listed: "left" }),
].map((l) => ({ ...l, checkedAt: new Date(at("12-28 09:00")) }));

export const PAGES = {
  members: {
    live: true,
    members: [["101", "Lee Strong", "Founders Special - Unlimited Classes"], ["102", "Max Open", "Open Gym"], ["103", "Nia Risk", "2x Week Limited Classes"], ["104", "Owen Owes", "One on One PT"], ["105", "Pia New", "Unlimited Classes"], ["106", "Una Nokilo", "Open Gym"], ["107", "Rae Nophone", "Open Gym"]]
      .map(([memberId, name, plan]) => ({ memberId, name, plan })),
  },
  "at-risk": { status: "live", atRiskMembers: [{ memberId: "103" }], _meta: { bookingsQueried: 800 } },
  payments: {
    status: "ok",
    _meta: { live: true },
    members: ["101", "102", "103", "104", "105", "106", "107"].map((memberId) => {
      const owed = { "102": 64, "104": 80 }[memberId] ?? 0;
      return { memberId, cardCheckFailed: false, flag: owed ? "owes" : null, owed, refused: memberId === "102" ? { date: "2026-12-26", reason: "card declined" } : null };
    }),
  },
};

/** GymMaster's own list */
export const FIRST_DAYS: Record<string, string> = { "101": "2025-03-01", "102": "2026-02-05", "103": "2026-08-25", "104": "2026-11-11", "105": "2026-12-09", "106": "2026-12-10", "107": "2026-01-05", "108": "2026-08-01" };

/** "Dec 9 2026", the way GymMaster writes a day */
const asGymMaster = (day: string) => new Intl.DateTimeFormat("en-US", { timeZone: "UTC", month: "short", day: "numeric", year: "numeric" }).format(new Date(day)).replace(",", "");

const board = (): Board => {
  const card = (contactId: string, stage: string) => ({ id: `card ${contactId}`, contactId, contactName: null, cardName: null, stageId: `stage ${stage}`, status: "open", since: null, changedAt: null });
  return {
    stages: STAGES,
    cards: [card("kRobin", "Day 2"), card("kAlex1", "Day 1"), card("kAlex2", "Day 1"), card("kPat", "Day 1"), card("kStop", "Day 1"), card("kNo", "Day 2"), card("kJamie", "Needs Human Today"), card("kQuinn", "Needs Human Today"), card("kKay", "Booking Confirmed"), card("kAndy", "Booking Confirmed")],
  };
};

/** How Kilo takes the next texts to someone, one after the other; the usual way when there is nothing here */
export interface Way {
  /** It says no, with this status */
  refuses?: number;
  /** In these words */
  says?: string;
  /** It doesn't answer, and the text went out all the same, or shows up only a minute later, or never got there */
  silent?: "sent" | "late" | "lost";
  /** A line of Kilo's own behind the words */
  adds?: string;
  /** The number it left from; null: Kilo doesn't say */
  from?: string | null;
  status?: string;
}

export interface Gym extends Texting {
  /** What really went out: to whom, which words */
  sent: { id: string; to: string; words: string; at: number }[];
  rows: TextRow[];
  recorded: Record<string, unknown>[];
  /** Work that goes on after the answer */
  later: Promise<unknown>[];
}

export function madeUpGym(when = "12-28 10:00", { ways = {}, moves = {}, talks = {}, openTo = "everyone", leads = LEADS, contacts = CONTACTS, pages = {}, firstDays = FIRST_DAYS, hidden = [], impatient = false }: {
  ways?: Record<string, Way[]>;
  /** Whose card Kilo moves 8 seconds after a text, and to which column */
  moves?: Record<string, string>;
  /** Conversations with something new, by contact, newest message first */
  talks?: Record<string, Partial<KiloMessage>[]>;
  openTo?: string;
  leads?: typeof LEADS;
  contacts?: KiloContact[];
  /** What the member pages say instead */
  pages?: Record<string, unknown>;
  firstDays?: Record<string, string>;
  /** Whose conversation Kilo won't show */
  hidden?: string[];
  /** Answer at once, and let the sending go on after it */
  impatient?: boolean;
} = {}) {
  let clock = Date.parse(at(when));
  const now = () => new Date(clock);
  const sent: Gym["sent"] = [];
  const rows: TextRow[] = [];
  const recorded: Gym["recorded"] = [];
  const later: Promise<unknown>[] = [];
  const how = new Map(Object.entries(ways).map(([id, list]) => [id, [...list]]));
  const wayOf = new Map<string, Way>();

  const boardNow = () => {
    const there = board();
    const cards = there.cards.map((c) => {
      const text = sent.find((s) => s.to === c.contactId);
      return moves[c.contactId] && text && clock >= text.at + 8_000 ? { ...c, stageId: `stage ${moves[c.contactId]}` } : c;
    });
    return Promise.resolve({ ...there, cards });
  };
  const conversations = Object.entries(talks).map(([contactId, messages]) => {
    const last = messages[0]!;
    return { id: `talk ${contactId}`, contactId, lastMessageDate: Date.parse(last.dateAdded!), lastMessageDirection: last.direction };
  });
  const conversationsSince = ((since: number) => Promise.resolve(conversations.filter((c) => c.lastMessageDate >= since))) as unknown as Texting["conversationsSince"];
  const messagesOf = ((id: string) => (hidden.includes(id.replace("talk ", "")) ? Promise.reject(new KiloError("Kilo is down", 500)) : Promise.resolve((talks[id.replace("talk ", "")] ?? []).map((m, i) => ({ id: `${id} ${i}`, messageType: "TYPE_SMS", ...m }))))) as unknown as Texting["messagesOf"];
  const staff = (() => {
    const persons = [{ key: "dana sample", name: "Dana", userIds: ["kilo-dana"] }, { key: "tony example", name: "Tony E.", userIds: ["kilo-tony"] }];
    return Promise.resolve({ persons, byUserId: new Map(persons.flatMap((p) => p.userIds.map((id) => [id, p]))) });
  }) as unknown as Texting["staff"];
  const reads: string[] = [];
  const sources: Sources = {
    listKiloContacts: () => Promise.resolve(contacts),
    savedLeads: () => Promise.resolve(leads),
    ourTextsEach: () => Promise.resolve(new Map()),
    teamAddresses: () => Promise.resolve([{ userId: "u-tony", name: "Tony Example", email: "tony@gym.example", phone: null }, { userId: "u-dana", name: "Dana Sample", email: "dana@gym.example", phone: "(714) 555-0002" }, { userId: "u-sam", name: "Sam Sample", email: "sam@gym.example", phone: null }]),
    staff,
    boardNow,
    conversationsSince,
    messagesOf,
    eventsBetween: (() => Promise.resolve([
      { id: "e1", contactId: "kKay", startTime: at("12-28 17:00"), appointmentStatus: "confirmed" },
      { id: "e5", contactId: "kKay", startTime: at("2027-01-06 17:00"), appointmentStatus: "confirmed" },
      { id: "e2", contactId: "kAndy", startTime: at("2027-01-04 17:30"), appointmentStatus: "confirmed" },
      { id: "e3", contactId: "kQuinn", startTime: at("12-29 17:00"), appointmentStatus: "cancelled" },
      { id: "e4", contactId: "kRobin", startTime: at("12-28 08:00"), appointmentStatus: "confirmed" },
    ])) as unknown as Sources["eventsBetween"],
    recordedDays: (() => Promise.resolve([{ day: "2026-12-27", members: new Map([["101", { daysGone: 1 }], ["102", { daysGone: 0 }], ["103", { daysGone: 17 }]]) }])) as unknown as Sources["recordedDays"],
    report: (() => Promise.resolve(Object.entries(firstDays).map(([id, day]) => ({ "Member ID": id, "Membership Start Date": "Dec 1 2026", _memberSince: asGymMaster(day) })))) as unknown as Sources["report"],
    read: ((page: string) => (reads.push(page), Promise.resolve({ ...PAGES, ...pages }[page]))) as unknown as Sources["read"],
  };

  const gym: Gym = {
    sent,
    rows,
    recorded,
    later,
    founders: () => Promise.resolve(FOUNDERS),
    staff,
    recordActivity: ((a: Record<string, unknown>) => (recorded.push(a), Promise.resolve())) as unknown as Texting["recordActivity"],
    people: (needs, at) => loadPeople(sources, needs, at),
    boardNow,
    conversationsSince,
    messagesOf,
    openTo: () => openTo,
    keepGoing: (work) => void later.push(work),
    now,
    // The wait for the answer itself is the long one: it never ends, unless the test wants the answer before the work is done
    pause: (ms) => {
      if (ms > 20_000) return impatient ? Promise.resolve() : new Promise(() => undefined);
      clock += ms;
      return Promise.resolve();
    },
    kilo: {
      sendText: (to, words) => {
        const way = how.get(to)?.shift() ?? {};
        if (way.refuses) return Promise.reject(new KiloError(`Kilo POST conversations/messages: ${way.refuses} {"statusCode":${way.refuses},"message":"${way.says ?? "Not possible for this contact"}"}`, way.refuses));
        const id = `text ${sent.length + 1}`;
        if (way.silent !== "lost") {
          sent.push({ id, to, words: words + (way.adds ?? ""), at: clock + (way.silent === "late" ? 60_000 : 0) });
          wayOf.set(id, way);
        }
        return way.silent ? Promise.reject(new Error("The operation was aborted due to timeout")) : Promise.resolve({ messageId: id });
      },
      textNow: (id) => Promise.resolve({ status: wayOf.get(id)?.status ?? "delivered", from: wayOf.get(id)?.from === undefined ? GYM_NUMBER : wayOf.get(id)!.from! }),
      findText: (to, words, since) => Promise.resolve(sent.find((s) => s.to === to && s.at <= clock && s.at >= since.getTime() - 60_000 && (typeof words === "string" ? s.words.startsWith(words) : words(s.words)))?.id ?? null),
    },
    // The rules of store.ts, without a database
    texts: {
      textsSince: (since) => Promise.resolve(rows.filter((r) => r.startedAt >= since).sort((a, b) => b.startedAt.getTime() - a.startedAt.getTime()).map((r) => ({ ...r }))),
      textsOfSend: (send) => Promise.resolve(rows.filter((r) => r.send === send).sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ ...r }))),
      beginSend: (send, people, sameSince) => {
        const used = rows.filter((r) => r.send === send.send);
        if (used.length) return Promise.resolve({ used });
        const same = rows.filter((r) => r.startedAt >= sameSince && mayHaveGone(r, clock) && people.some((p) => p.kiloId === r.kiloId && p.wordsHash === r.wordsHash));
        if (same.length) return Promise.resolve({ same });
        const added = people.map((p, i): TextRow => ({ id: `row ${rows.length + i + 1}`, businessId: "b", ...p, ...send, state: "waiting", why: null, messageId: null, delivery: null, leftFrom: null, cardMovedTo: null, cardCheckedAt: null, startedAt: now(), settledAt: null }));
        rows.push(...added);
        return Promise.resolve({ rows: added.map((r) => ({ ...r })) });
      },
      takeTurn: (id) => {
        const row = rows.find((r) => r.id === id && r.state === "waiting");
        if (row) Object.assign(row, { state: "sending", startedAt: now() });
        return Promise.resolve(!!row);
      },
      settle: (id, how) => (Object.assign(rows.find((r) => r.id === id)!, { why: null, ...how, settledAt: now() }), Promise.resolve()),
      noteAfter: (ids, seen) => (rows.filter((r) => ids.includes(r.id)).forEach((r) => Object.assign(r, seen)), Promise.resolve()),
      skipRest: (send, why) => {
        for (const r of rows) if (r.send === send && r.state === "waiting") Object.assign(r, { state: "skipped", why, settledAt: now() });
        return Promise.resolve();
      },
    },
  };
  return { gym, sources, reads, wait: (ms: number) => void (clock += ms), now };
}
