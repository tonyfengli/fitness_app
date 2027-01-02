/**
 * What really happened to a lead, worked out from records nobody has to keep tidy: Kilo's message log
 * and calendar, GymMaster's visits and payments, and the member lists the founders finalize each month.
 * A salesperson's card is only read to compare it with the rest. Pure rules: no network, no database
 * (facts.test.ts). Why it is counted this way: docs/GYM-HISTORY.md.
 */

import type { KiloContact } from "../kilo";
import type { KiloMessage } from "../kilo-leads-core";
import type { Closing, NoteMark } from "./notes";
import type { Asks, Before, Topic } from "./words";
import { paymentKind } from "~/app/kpi/lib/plan-categories";
import { VALID_ATTENDANCE } from "../class-attendance";
import { phoneKey } from "../kilo";
import { addDays, channelName, isAutomated, isConnectedCall, kindOf, MEMBER_TAG, notLeadReason, ptDay, ptInstant } from "../kilo-leads-core";
import { markOf, reasonIn } from "./notes";
import { ownWords } from "./own-words";
import { readWords } from "./words";

/** Changing a rule here, in words.ts or notes.ts, or one taken from kilo-leads-core.ts, changes this number: every lead is then read again, back to the first */
export const RULES = 5;

/** A visit or a first payment up to this long before Kilo got them is still theirs: the desk adds people after they walk in */
export const GRACE_DAYS = 14;
/** This many contacts inside ten minutes is a list put in at once, not people coming in */
const LIST_SIZE = 15;
const LIST_MS = 10 * 60 * 1000;
/** An appointment still not marked this long after it started was forgotten */
const UNMARKED_MS = 24 * 3600 * 1000;

const LEAD_BOARD = "S2C";
/** An entry of Kilo's own about a card on the board for leads */
const isLeadCard = ({ messageType, activity }: KiloMessage) => (messageType ?? "").includes("OPPORTUNITY") && (!activity?.data?.pipeline || activity.data.pipeline === LEAD_BOARD);

/** Not a lead, but someone rang and nobody has rung back: a call to return */
export const UNKNOWN_CALLER = "unknown caller";
/** Deleted in Kilo, or merged into another contact there */
export const GONE = "no longer in Kilo";
/** One person with two contacts in Kilo counts once */
export const SECOND_CONTACT = "second contact of the same person";
/** Someone new whose messages Kilo wouldn't show: what they are is known after the next run */
export const UNREAD = "messages couldn't be read yet";
/** A person closed the card in Kilo with that reason */
export const NOT_A_REAL_LEAD = "closed in Kilo as not a real lead";

export const WANTS = ["classes", "open_gym", "personal_training"] as const;
export type Want = (typeof WANTS)[number];

// ---------------------------------------------------------------------------
// Their messages and calls

/** One time someone got in touch, automatic messages aside: enough to see who got back to whom and when, without the words */
export interface Touch {
  at: string;
  by: "them" | "us";
  how: string; // "call", "text", "Instagram", "email"
  /** Of a call: two people spoke, or they left a voicemail */
  spoke?: true;
  /** Of theirs: whether it needs an answer. A call nobody took does. */
  asks?: Asks;
  /** Of theirs: it says no, and that is that */
  refused?: true;
  /** Of a text of ours: it never arrived */
  lost?: true;
  /** Of a call of theirs we didn't talk on: it reached our voicemail, or somebody picked up and it was over in less than half a minute. Without it, it rang out. */
  ended?: "voicemail" | "short";
}

/** One thing that happened to their card on the board for leads, as Kilo wrote it down: how it stood from then on */
export interface CardMove {
  at: string;
  /** Kilo's id of the card: someone can have had more than one */
  card: string;
  /** The column it came from; null when it was new, or only its status changed */
  from: string | null;
  to: string;
  status: string; // "open" | "won" | "lost" | "abandoned"
}

/** What one lead's log shows. Kept with the lead, so a quiet one isn't read again. */
export interface LogFacts {
  conversationId: string | null;
  reachedOutAt: string | null;
  reachedOutBy: string | null;
  talkedAt: string | null;
  /** Who got in touch first, automatic messages aside, and how */
  firstBy: "them" | "us" | null;
  firstHow: string | null; // "call", "text", "Instagram", "email"
  lastWordAt: string | null;
  lastWordBy: "them" | "us" | null;
  theirMessages: number;
  /** When they last wrote */
  theirLastAt: string | null;
  ourMessages: number;
  automatic: number;
  /** The last text we sent, by hand or by itself, didn't arrive: only a call or an email reaches them */
  undelivered: boolean;
  connectedCalls: number;
  /** Nobody ever wrote anything, on either side: only calls, and maybe automatic texts */
  onlyCalls: boolean;
  /** Something went back or forth on Instagram or Facebook, but nobody wrote a word or called: a shared story, a picture, a heart */
  wordless: boolean;
  /** They called, nobody picked up, and nobody has been in touch since */
  missedCallAt: string | null;
  /** They said no, and haven't asked for anything or rung us since */
  saidNo: boolean;
  /**
   * What still needs an answer from us since we were last in touch: when it began, and the last of it.
   * "maybe": it may be a no, like a bare "no": it takes a person to tell.
   */
  owed: { at: string; last: string; how: string; asks: "yes" | "maybe" } | null;
  /** Every time either side got in touch, oldest first */
  touches: Touch[];
  /** The kinds of training they named in their own words */
  named: Want[];
  /** What they brought up, and when they last did */
  broughtUp: Partial<Record<Topic, string>>;
  /** What we wrote down as a comment in the conversation, oldest first */
  comments: NoteMark[];
  /** Their first message reads like someone selling, or like a machine */
  opening: string | null;
  hadCard: boolean;
  /** Every move of their card, oldest first: the board as it was at any time (sales-process/history.ts) */
  moves: CardMove[];
  /** The first time their card said so, whatever happened to it since */
  cardBookedAt: string | null;
  cardShowedAt: string | null;
  cardWonAt: string | null;
}

export const EMPTY_LOG: LogFacts = {
  conversationId: null, reachedOutAt: null, reachedOutBy: null, talkedAt: null, firstBy: null, firstHow: null, lastWordAt: null, lastWordBy: null,
  theirMessages: 0, theirLastAt: null, ourMessages: 0, automatic: 0, undelivered: false, connectedCalls: 0, onlyCalls: false, wordless: false, missedCallAt: null, saidNo: false, owed: null, touches: [], named: [], broughtUp: {}, comments: [], opening: null, hadCard: false, moves: [], cardBookedAt: null, cardShowedAt: null, cardWonAt: null,
};

const callStatus = (m: KiloMessage) => `${m.meta?.call?.status ?? ""} ${m.status ?? ""}`; // now and then only one of the two says it was a voicemail
/** A call where two people spoke: 30 seconds or more (as in lead_followup), and not a phone that kept ringing or a voicemail */
export const answered = (m: KiloMessage) => isConnectedCall(m) && !/no-answer|busy|failed|cancel|voicemail/i.test(callStatus(m));
const onVoicemail = (m: KiloMessage) => /voicemail/i.test(callStatus(m));
/** They left us a message: half a minute or more on our voicemail. A phone that rang as long isn't one. */
export const leftVoicemail = (m: KiloMessage) => m.direction === "inbound" && isConnectedCall(m) && onVoicemail(m);
/** How a call of theirs ended that nobody talked on */
export const endedAs = (m: KiloMessage): Touch["ended"] => (onVoicemail(m) ? "voicemail" : /completed/i.test(callStatus(m)) && m.meta?.call?.duration ? "short" : undefined);

/**
 * What we write when nobody picked up: "I just tried giving you a call", "I just gave you a call", "call me
 * back when you can", "what time is good to connect?", "our call got disconnected". Checked against what we
 * wrote after 251 calls nobody answered and after 31 long talks.
 */
const NOT_REACHED = new RegExp(
  [
    /\b(tried|trying) (to )?(giv(e|ing) (you|u) a\b[^.!?]{0,12}\b(call|ring)\b|(call|ring|phon)(e|ing)?\b|(reach|contact)(ing)?( out)?( to)? (you|u)\b|get(ting)? (a ?hold of|in touch with) (you|u)\b)/,
    /\btried reaching out\b/,
    /\bgave (you|u) a\b[^.!?]{0,12}\b(call|ring)\b/,
    /\b(called|rang|phoned)\b[^.!?]{0,30}\bmissed (you|u)\b/,
    /\bleft (you|u) (a )?((quick|short|brief) )?(voice ?mail|message)\b/,
    /\b(give (me|us) a (call|ring)|call (me|us)) back\b/,
    /\b(what|when)\b[^.!?]{0,30}\b(good|best|better)\b[^.!?]{0,20}\bto (connect|talk|chat|speak|call)\b/,
    /\bdo you have a (moment|minute|second) to (connect|talk|chat|speak)\b/,
    /\bcall (got|was) (disconnected|dropped|cut off)\b/,
    /\bte (llam[eé]|marqu[eé])(?![a-zé])/,
  ]
    .map((r) => r.source)
    .join("|"),
  "i",
);
const TALKED = /\b(nice|good|great|pleasure) (talking|speaking|chatting|connecting)\b|\b(thanks|thank you) for (talking|speaking|chatting|taking (my|our|the) call)\b/i;
const RIGHT_AFTER_MS = 30 * 60_000;
const VOICEMAIL_SECONDS = 120; // nobody leaves a longer one, so that was a talk whatever we wrote after it
/**
 * Our calls that only a voicemail heard: right after it we wrote as one does when nobody picked up.
 * Kilo itself has the same word for both. It is about the last call before that text, unless they were in
 * touch in between.
 */
export function onlyTried(entries: KiloMessage[]): Set<string> {
  const tried = new Set<string>();
  let last: KiloMessage | null = null;
  for (const m of entries) {
    const kind = kindOf(m);
    if (!kind || kind === "note") continue;
    if (m.direction === "inbound") last = null;
    else if (kind === "call") last = byHand(m) ? m : last;
    else if (last && (last.meta?.call?.duration ?? 0) < VOICEMAIL_SECONDS && byHand(m) && Date.parse(m.dateAdded) - Date.parse(last.dateAdded) < RIGHT_AFTER_MS && NOT_REACHED.test(ownWords(m.body)) && !TALKED.test(ownWords(m.body))) tried.add(last.id);
  }
  return tried;
}

const NOT_DELIVERED = /^(undelivered|failed)$/i;
/** Kilo turns texts off by itself when one doesn't arrive, as for a landline. Twilio's 21610 is someone who texted STOP. */
const OFF_BY_ITSELF = /^(updated from workflow|twilio_error_code:(?! ?21610))/i;
/** They don't want texts, as far as Kilo knows. Someone who only unsubscribed from emails can be texted. */
function wantsNoTexts(c: Pick<KiloContact, "dnd" | "dndSettings">, log: Pick<LogFacts, "undelivered">): boolean {
  const texts = c.dndSettings?.SMS;
  return c.dnd === true || (/^(active|permanent)$/.test(texts?.status ?? "") && !(log.undelivered && OFF_BY_ITSELF.test(texts?.message ?? "")));
}

const TYPED_THERE = ["Instagram", "Facebook"];
/**
 * Someone on our side wrote or called: signed by a Kilo login, or typed in Instagram or Facebook itself,
 * where Kilo has no name for it. A text without a name is one Kilo sent by itself.
 */
export function byHand(m: KiloMessage): boolean {
  const kind = kindOf(m);
  if (!kind || kind === "note" || m.direction !== "outbound" || isAutomated(m)) return false;
  return !!m.userId || (m.source === "app" && TYPED_THERE.includes(channelName(m.messageType)));
}

/** What the card's column and status say. Each later step includes the ones before it. */
export function cardSays(stage: string | null | undefined, status: string | null | undefined) {
  const at = stage ?? "";
  const won = status === "won" || /^won\b/i.test(at);
  const showed = won || /^(showed|follow[- ]up \(imm|follow[- ]up 15)/i.test(at);
  const booked = showed || /^(booking confirmed|no show|reschedule)/i.test(at);
  return { booked, showed, won };
}

/** What still needs an answer and whether they said no, going by who got in touch when */
export function standing(touches: Touch[]): Pick<LogFacts, "owed" | "saidNo"> {
  const now: Pick<LogFacts, "owed" | "saidNo"> = { owed: null, saidNo: false };
  for (const { at, by, how, asks, refused } of touches) {
    const spokeToUs = by === "them" && how === "call" && asks === "no";
    if (by === "us" || spokeToUs) now.owed = null;
    if (by === "us") continue;
    if (refused) Object.assign(now, { saidNo: true, owed: null }); // whatever they had asked before, they don't want it any more
    else if (asks === "yes" || spokeToUs) now.saidNo = false; // a "thanks" or a "maybe later" after a no takes nothing back; whoever asks or rings does
    if (!now.saidNo && asks && asks !== "no") now.owed = { at: now.owed?.at ?? at, last: at, how, asks: now.owed?.asks === "yes" ? "yes" : asks };
  }
  return now;
}

const LINKS = /\bhttps?:\/\/\S+/gi;
const hasWords = (said: string) => /[\p{L}\p{N}]/u.test(said.replace(LINKS, ""));

export function readLog(messages: KiloMessage[], nameOf: (userId?: string | null) => string | null): LogFacts {
  const log: LogFacts = { ...EMPTY_LOG, touches: [], named: [], broughtUp: {}, comments: [], moves: [] };
  const entries = [...new Map(messages.map((m) => [m.id, m])).values()].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
  const ours: Before[] = [];
  const tried = onlyTried(entries);
  let theirFirst: string | null = null;
  let calls = 0;
  let written = 0; // by either side, texts and emails or anything with a word in it
  const word = (m: KiloMessage, by: "them" | "us") => {
    log.lastWordAt = m.dateAdded;
    log.lastWordBy = by;
  };
  const started = (m: KiloMessage, by: "them" | "us") => {
    log.firstBy ??= by;
    if (by === "them") log.firstHow ??= channelName(m.messageType);
  };
  const reached = (m: KiloMessage) => {
    if (!log.reachedOutAt) [log.reachedOutAt, log.reachedOutBy] = [m.dateAdded, nameOf(m.userId)];
    log.missedCallAt = null;
  };
  const touch = (m: KiloMessage, by: "them" | "us", more: Partial<Touch> = {}) => log.touches.push({ at: m.dateAdded, by, how: channelName(m.messageType), ...more });

  for (const m of entries) {
    const kind = kindOf(m);
    if (!kind) {
      const card = m.activity?.data;
      if (!isLeadCard(m)) continue;
      log.hadCard = true;
      const to = card?.stage?.newStageName ?? log.moves.at(-1)?.to;
      if (to) log.moves.push({ at: m.dateAdded, card: card?.id ?? "", from: card?.stage?.oldStageName ?? null, to, status: card?.status ?? "open" });
      const says = cardSays(card?.stage?.newStageName, card?.status);
      if (says.booked) log.cardBookedAt ??= m.dateAdded;
      if (says.showed) log.cardShowedAt ??= m.dateAdded;
      if (says.won) log.cardWonAt ??= m.dateAdded;
      continue;
    }
    if (kind === "note") {
      const mark = markOf(m, nameOf);
      if (mark) log.comments.push(mark);
      continue;
    }
    if (kind === "call") {
      calls++;
      const spoke = answered(m) && !tried.has(m.id);
      if (spoke) {
        log.connectedCalls++;
        log.talkedAt ??= m.dateAdded;
      }
      if (m.direction === "inbound") {
        started(m, "them");
        const voicemail = leftVoicemail(m);
        if (voicemail) log.talkedAt ??= m.dateAdded;
        if (spoke) reached(m);
        else log.missedCallAt ??= m.dateAdded;
        const ended = spoke ? undefined : endedAs(m);
        touch(m, "them", { ...((spoke || voicemail) && { spoke: true }), asks: spoke ? "no" : "yes", ...(ended && { ended }) });
        word(m, spoke ? "us" : "them"); // once we have spoken, nobody is waiting on us
      } else if (byHand(m)) {
        started(m, "us");
        reached(m);
        touch(m, "us", spoke ? { spoke: true } : {});
        word(m, "us");
      }
      continue;
    }
    const said = ownWords(m.body);
    if ((kind !== "social" || hasWords(said)) && (m.direction === "inbound" || byHand(m))) written++;
    if (m.direction === "inbound") {
      started(m, "them");
      log.talkedAt ??= m.dateAdded;
      log.theirMessages++;
      log.theirLastAt = m.dateAdded;
      theirFirst ??= m.body ?? "";
      const { asks, refused, wants, topics } = readWords(said, kind === "social", ours);
      for (const want of wants) if (!log.named.includes(want)) log.named.push(want);
      for (const topic of topics) log.broughtUp[topic] = m.dateAdded;
      touch(m, "them", { asks, ...(refused && { refused }) });
      word(m, "them");
      continue;
    }
    ours.push({ body: said });
    const lost = kind === "text" && NOT_DELIVERED.test(m.status ?? "");
    if (kind === "text") log.undelivered = lost;
    if (byHand(m)) {
      started(m, "us");
      reached(m);
      log.ourMessages++;
      touch(m, "us", lost ? { lost } : {});
      word(m, "us");
    } else log.automatic++;
  }
  Object.assign(log, standing(log.touches));
  log.onlyCalls = calls > 0 && !log.theirMessages && !log.ourMessages;
  log.wordless = !calls && !written && log.theirMessages + log.ourMessages > 0;
  log.opening = notLeadReason({ name: "", said: theirFirst ?? "", hasLeadCard: false });
  return log;
}

// ---------------------------------------------------------------------------
// GymMaster: visits and membership payments, by person

export interface GymVisit {
  day: string;
  /** When it starts; null when the row has no time */
  at: string | null;
  /** The class, or what it was booked as */
  what: string;
  /** Marked "Showed": someone checked them in. "Showed late" and "Booking" also stand on bookings nobody looked at. */
  checkedIn: boolean;
  /** Still to come. A class of today is, until someone marks it or the day is over. */
  ahead: boolean;
  attended: boolean;
  /** Still only "Booking" after the day: nobody marked it */
  unmarked: boolean;
  missed: boolean;
  cancelled: boolean;
}
export interface GymRecord {
  memberId: string;
  name: string;
  visits: GymVisit[]; // oldest first
  payments: { day: string; plan: Want | null }[]; // membership payments, oldest first
}
export interface GymIndex {
  records: Map<string, GymRecord>;
  /** The member numbers with a phone, an email or a full name: a family can share one, and two people can have the same name */
  phone: Map<string, string[]>;
  email: Map<string, string[]>;
  name: Map<string, string[]>;
}

export interface GymPerson {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
}

type Row = Record<string, unknown>;
const text = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).trim() : "");
const nameKey = (name: string) => name.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const fullName = (key: string) => key.includes(" ");
const byDay = (a: { day: string }, b: { day: string }) => a.day.localeCompare(b.day);
const NOT_A_MEMBERSHIP = /add-on|free trial|staff/i; // as in live-roster.ts
const PLAN: Record<string, Want | undefined> = { group: "classes", open_gym: "open_gym", pt: "personal_training" };

/** GymMaster writes "Nov 12 2026" */
export function gymDay(raw: unknown): string | null {
  const d = new Date(text(raw));
  if (!text(raw) || isNaN(d.getTime())) return null;
  return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
}

/** GymMaster writes "5:00:00 pm" */
function gymTime(day: string, raw: unknown): string | null {
  const m = /^(\d{1,2}):(\d{2})(?::\d{2})? ?([ap])m$/i.exec(text(raw));
  return m ? new Date(ptInstant(day, (Number(m[1]) % 12) + (m[3]!.toLowerCase() === "p" ? 12 : 0)) + Number(m[2]) * 60_000).toISOString() : null;
}

/** Everyone GymMaster knows, with their bookings (report 9) and membership payments (report 103) from both accounts */
export function gymIndex(people: GymPerson[], bookings: Row[], payments: Row[], today: string): GymIndex {
  const records = new Map<string, GymRecord>();
  const known = new Map(people.map((p) => [p.id, p]));
  const idsByName = new Map<string, Set<string>>();
  for (const p of people) {
    const key = nameKey(p.name);
    if (fullName(key)) idsByName.set(key, (idsByName.get(key) ?? new Set()).add(p.id));
    records.set(p.id, { memberId: p.id, name: p.name, visits: [], payments: [] });
  }
  // Someone from the old account who was entered again in the new one, and never linked, is one person
  const recordFor = (row: Row): GymRecord | null => {
    const id = text(row["Member ID"]);
    if (!id) return null;
    const name = text(row.Name) || text(row["Member Name"]);
    const again = known.has(id) ? undefined : idsByName.get(nameKey(name));
    const as = again?.size === 1 ? [...again][0]! : id;
    const record = records.get(as) ?? { memberId: as, name, visits: [], payments: [] };
    records.set(as, record);
    return record;
  };

  for (const b of bookings) {
    const day = gymDay(b["Booking Date"]);
    const record = day && !text(b["Class Name"]).includes("(Historic)") ? recordFor(b) : null;
    if (!day || !record) continue;
    const result = text(b["Booking Result"]);
    const ahead = day > today || (day === today && result === "Booking");
    record.visits.push({
      day,
      at: gymTime(day, b["Booking Start Time"]),
      what: text(b["Class Name"]) || text(b["Resource Name"]) || text(b.Service) || "Class",
      ahead,
      attended: !ahead && VALID_ATTENDANCE.includes(result),
      checkedIn: result === "Showed",
      unmarked: !ahead && result === "Booking",
      missed: /no show/i.test(result),
      cancelled: /cancel/i.test(result),
    });
  }
  for (const p of payments) {
    const kind = paymentKind(p);
    if (kind.kind !== "membership" || !kind.member || NOT_A_MEMBERSHIP.test(text(p["Membership-Type Name"]))) continue;
    if (!(parseFloat(text(p["Payment Amount"]).replace(/[^0-9.-]/g, "")) > 0)) continue;
    const day = gymDay(p._paidOn) ?? gymDay(p["Payment Date"]); // _paidOn: the real day, for the ones the KPIs count on Nov 1
    const record = day ? recordFor(p) : null;
    if (day && record) record.payments.push({ day, plan: PLAN[kind.bucket] ?? null });
  }

  const index: GymIndex = { records, phone: new Map(), email: new Map(), name: new Map() };
  const add = (to: Map<string, string[]>, key: string | null | undefined, id: string) => key && to.set(key, [...(to.get(key) ?? []), id]);
  for (const p of people) {
    add(index.phone, phoneKey(p.phone), p.id);
    add(index.email, p.email?.trim().toLowerCase(), p.id);
  }
  for (const r of records.values()) {
    r.visits.sort(byDay);
    r.payments.sort(byDay);
    const key = nameKey(r.name);
    if (fullName(key)) add(index.name, key, r.memberId);
  }
  return index;
}

const firstName = (key: string) => key.split(" ")[0];
const byUse = (a: GymRecord, b: GymRecord) => b.payments.length - a.payments.length || b.visits.length - a.visits.length;

/** The person in GymMaster: by the number Kilo has for them, then phone, then email, then a full name only one person has */
export function findInGym(c: KiloContact, memberNumber: string | null, gym: GymIndex): { record: GymRecord; matchedBy: "number" | "phone" | "email" | "name" } | null {
  const name = nameKey(nameOf(c));
  const recordsOf = (ids: string[] = []) => ids.flatMap((id) => gym.records.get(id) ?? []);
  // A family can share a phone or an email: then it's the one with their name, or at least their first name.
  // Two profiles with the same name are one person entered twice: the one that was used.
  const theirs = (ids?: string[]) => {
    const all = recordsOf(ids);
    if (all.length < 2) return all[0];
    const named = all.filter((r) => nameKey(r.name) === name);
    if (named.length) return named.sort(byUse)[0];
    const called = all.filter((r) => name && firstName(nameKey(r.name)) === firstName(name));
    return called.length === 1 ? called[0] : undefined;
  };
  const sameName = recordsOf(gym.name.get(name));
  const tries = [
    ["number", memberNumber ? gym.records.get(memberNumber) : undefined],
    ["phone", theirs(gym.phone.get(phoneKey(c.phone) ?? ""))],
    ["email", theirs(gym.email.get((c.email ?? "").trim().toLowerCase()))],
    ["name", sameName.length === 1 ? sameName[0] : undefined],
  ] as const;
  for (const [matchedBy, record] of tries) if (record) return { record, matchedBy };
  return null;
}

// ---------------------------------------------------------------------------
// The contact itself

/** Their name, or "" when Kilo has a number or an address in its place: those are never kept */
export const nameOf = (c: Pick<KiloContact, "firstName" | "lastName">) => {
  const name = [c.firstName, c.lastName].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
  return /\p{L}/u.test(name) && !/@|\d{3}\D{0,2}\d{3}\D?\d{4}/.test(name) ? name : "";
};

/** What they answered on a form, by the question's words */
export function formAnswers(c: KiloContact, question: (id: string) => string | undefined) {
  const said = (about: RegExp) =>
    (c.customFields ?? [])
      .filter((f) => about.test(question(f.id) ?? ""))
      .map((f) => (Array.isArray(f.value) ? f.value.map(text).join(", ") : text(f.value)))
      .filter(Boolean);
  return { location: said(/location are you interested/i), wants: said(/membership are you interested|free trial|prefer to workout|what are you interested in/i), heard: said(/where did you hear/i) };
}
export type FormAnswers = ReturnType<typeof formAnswers>;

/** The one thing a text asks for; null when it names none or more than one */
export function wantIn(said: string): Want | null {
  const hits = ([[/personal|\bpt\b|one on one/i, "personal_training"], [/open gym/i, "open_gym"], [/small group|class/i, "classes"]] as const).filter(([re]) => re.test(said)).map(([, w]) => w);
  return hits.length === 1 ? hits[0]! : null;
}
const WANT_TAGS: Record<string, Want | undefined> = { ptlead: "personal_training", opengymlead: "open_gym", smallgrplead: "classes" };

const FROM_COSTA_MESA = "from elev8 cm"; // the tag on people their ads and their Kilo sent over
const SOURCES: [RegExp, string][] = [
  [/\b(ig|instagram|meta|facebook|fb) ad/i, "Instagram ads"],
  [/instagram|\big\b/i, "Instagram"],
  [/facebook|\bfb\b/i, "Facebook"],
  [/google/i, "Google"],
  [/referr|friend|family|word of mouth/i, "Referral"],
  [/walk|drove|driving|passing|sign\b(?![- ]?up)/i, "Walked or drove by"],
  [/pre-?opening/i, "Pre-opening form"],
  [/gymmaster|waiver/i, "Signed up on their own"],
  [/website|squarespace|online|open gym tour/i, "Website"],
  [/easy leads/i, "Easy Leads"],
];
const grouped = (said: string) => SOURCES.find(([re]) => re.test(said))?.[1] ?? "Other";
const FIRST_CONTACT: Record<string, string | undefined> = { call: "Called us", text: "Texted us", Instagram: "Instagram", Facebook: "Facebook", Google: "Google", email: "Emailed us", "web chat": "Website" };

export function sourceOf(c: KiloContact, answers: FormAnswers, log: LogFacts): { source: string; sourceFrom: "kilo" | "form" | "first_contact" | "none" } {
  const tags = (c.tags ?? []).map((t) => t.toLowerCase());
  const ad = tags.includes("ig ads") || grouped(c.source ?? "") === "Instagram ads";
  if (tags.includes(FROM_COSTA_MESA) || /costa mesa/i.test(c.source ?? "")) return { source: ad ? "Costa Mesa's Instagram ads" : "Passed on by Costa Mesa", sourceFrom: "kilo" };
  if (ad) return { source: "Instagram ads", sourceFrom: "kilo" };
  if (c.source?.trim()) return { source: grouped(c.source), sourceFrom: "kilo" };
  const tagged = tags.find((t) => /^(google( paid)?|instagram|facebook|referral)$/.test(t));
  if (tagged) return { source: grouped(tagged), sourceFrom: "kilo" };
  if (answers.heard[0]) return { source: grouped(answers.heard[0]), sourceFrom: "form" };
  const social = { instagram: "Instagram", facebook: "Facebook" }[c.attributions?.[0]?.medium?.toLowerCase() ?? ""];
  const first = social ?? (log.firstBy === "them" ? FIRST_CONTACT[log.firstHow ?? ""] : undefined);
  return first ? { source: first, sourceFrom: "first_contact" } : { source: "Not recorded", sourceFrom: "none" };
}

/** A member the gym app put into Kilo itself (lib/kilo-members.ts) */
const fromGymApp = (c: Pick<KiloContact, "source">) => /dashboard sync/i.test(c.source ?? "");

/** The contacts that were put into Kilo as a whole list at once. The gym app's own don't count: whoever came in while it worked did come in. */
export function loadedAtOnce(contacts: Pick<KiloContact, "id" | "dateAdded" | "source">[]): Set<string> {
  const at = contacts.filter((c) => !fromGymApp(c)).map((c) => ({ id: c.id, t: Date.parse(c.dateAdded ?? "") })).filter((c) => Number.isFinite(c.t)).sort((a, b) => a.t - b.t);
  const loaded = new Set<string>();
  for (let from = 0, to = 0; from < at.length; from++) {
    while (to < at.length && at[to]!.t < at[from]!.t + LIST_MS) to++;
    if (to - from >= LIST_SIZE) for (const c of at.slice(from, to)) loaded.add(c.id);
  }
  return loaded;
}

// ---------------------------------------------------------------------------
// All of it together

export interface Card {
  stage: string;
  status: string | null;
  /** When it came into this column */
  movedAt?: string | null;
  /** When its status last changed, and the reason picked in Kilo when it was closed */
  closedAt?: string | null;
  reason?: string | null;
}
/** Where someone is on the gym's member list */
export interface Listed {
  /** On it today: the last finalized month brought up to now */
  now: boolean;
  /** The finalized months they were on it, "2026-11", oldest first */
  months: string[];
  /** The last month that is finalized; null when none is */
  finalized: string | null;
  /** Paid, on no list since, and GymMaster runs no plan for them: a pass that ended, not a plan that starts later */
  ended?: boolean;
  /** Signed up since and hasn't paid yet: a member everywhere else, and a lead here until the first payment, the day they join */
  signedUp?: boolean;
}
export interface Appointment {
  startTime: string | number;
  dateAdded?: string | number | null;
  /** The last time anything about it changed: for one that was cancelled or marked, when that was */
  changedAt?: string | number | null;
  status: string;
  calendar: string;
}

/** A visit they booked: an appointment in Kilo, a class in GymMaster, or both */
export interface Visit {
  at: string;
  what: string;
  /** "unmarked": it is over, and nobody wrote down whether they came */
  result: "came" | "missed" | "cancelled" | "unmarked" | "ahead";
  /** When it was made; null when only GymMaster has it, which doesn't say */
  bookedAt: string | null;
  /** When Kilo was told how it went, or that it was off */
  settledAt: string | null;
}

/** What the table has no column for, kept beside the log. Worked out again every time. */
export interface Beside {
  /** Kilo has a phone number */
  canCall: boolean;
  /** Starred in Kilo: someone wants to keep an eye on them */
  starred: boolean;
  /** When the sales card came into its column */
  cardMovedAt: string | null;
  /** Every visit they booked, oldest first, up to the day they joined */
  visits: Visit[];
  /** Open tasks on them in Kilo */
  tasks: { id: string; due: string }[];
  /** The last day a task of theirs is or was for, done or not */
  lastTaskDue: string | null;
  /** The notes on their Notes tab, and when it was last looked at. Null when it never was: then nobody knows if there is one. */
  tab: { readAt: string; notes: NoteMark[] } | null;
  /** How their card was closed; null while it is open, or won */
  closed: Closing | null;
  /** When their card was first found gone from the board, deleted: Kilo writes nothing down about that. Its last move, when it was gone before anybody looked. */
  cardGoneAt: string | null;
}
export type SavedLog = LogFacts & Beside;
export const EMPTY_BESIDE: Beside = { canCall: false, starred: false, cardMovedAt: null, visits: [], tasks: [], lastTaskDue: null, tab: null, closed: null, cardGoneAt: null };

/** One lead as it is saved (table `lead`) */
export interface LeadFacts {
  kiloId: string;
  name: string;
  cameInAt: Date;
  loaded: boolean;
  leftOut: string | null;
  source: string;
  sourceFrom: string;
  wants: Want | null;
  owner: string | null;
  card: string | null;
  cardStatus: string | null;
  reachedOutAt: Date | null;
  reachedOutBy: string | null;
  talkedAt: Date | null;
  bookedOn: string | null;
  showedOn: string | null;
  joinedOn: string | null;
  joinedPlan: Want | null;
  listed: "now" | "left" | null;
  noShowOn: string | null;
  nextVisitOn: string | null;
  unmarkedOn: string | null;
  lastWordAt: Date | null;
  lastWordBy: "them" | "us" | null;
  optedOut: boolean;
  memberId: string | null;
  matchedBy: string | null;
  log: SavedLog;
}

const earliest = (days: (string | null | undefined)[]) => days.filter((d): d is string => !!d).sort()[0] ?? null;
const latest = (days: string[]) => days.sort().at(-1) ?? null;
const monthEnd = (month: string) => addDays(`${addDays(`${month}-01`, 31).slice(0, 7)}-01`, -1);
/** The month before the one a day (or a month) is in */
const monthBefore = (day: string) => addDays(`${day.slice(0, 7)}-01`, -1).slice(0, 7);
const tagged = (c: KiloContact, tag: string) => (c.tags ?? []).some((t) => t.toLowerCase() === tag);
const NAME = 200; // characters that fit the table
export const NO_NAME = "No name";
const at = (iso: string | null) => (iso ? new Date(iso) : null);

/**
 * Were they a member already when they came in? By the finalized lists from before that day, and what
 * they paid between those and their two weeks. Someone off the list again by the time they came in had
 * left: a lead like any other.
 */
function memberBefore(list: Listed, payments: { day: string }[], from: string, cameInOn: string): boolean {
  const finalized = list.finalized ?? "";
  const before = monthBefore(from);
  const arrived = monthBefore(cameInOn);
  const known = finalized && finalized < before ? finalized : before;
  const paidSince = payments.some((p) => p.day > monthEnd(known) && p.day < from);
  if (!paidSince && !list.months.includes(known)) return false;
  // Their two weeks began the month before: the list from the end of it says whether they were still on it
  if (arrived > before && arrived <= finalized) return list.months.includes(arrived);
  return paidSince || arrived === known || list.now; // not finalized that far yet: today's list has to tell
}

const SAME_VISIT_MS = 45 * 60_000; // Kilo's appointment and GymMaster's class are the same visit when they start this close together
const iso = (at: string | number | null | undefined) => (at ? new Date(at).toISOString() : null);

const rank = (v: GymVisit) => (v.checkedIn ? 0 : v.cancelled ? 5 : v.missed ? 2 : v.ahead ? 3 : v.unmarked ? 4 : 1);
/** GymMaster has a new row when somebody books the same class again: the one that says most about how it went */
function onceEach(classes: GymVisit[]): GymVisit[] {
  const best = new Map<string, GymVisit>();
  for (const v of classes) {
    const key = v.at ?? `${v.day} ${v.what}`;
    const other = best.get(key);
    if (!other || rank(v) < rank(other)) best.set(key, v);
  }
  return [...best.values()];
}

/**
 * Kilo's appointments and GymMaster's classes as one list. A visit both have is one: how it went is what
 * someone marked in Kilo, because GymMaster also says "Showed late" about people who cancelled or never
 * came. Only its own check-in at the door ("Showed") is stronger. When Kilo's was never marked,
 * GymMaster's word counts, unless that is a bare booking nobody marked either. GymMaster has a class of
 * today as still to come until the day is over; whoever calls about it goes by the hour (duties.ts).
 */
export function visitsOf(appointments: Appointment[], classes: GymVisit[], now: Date): Visit[] {
  const starts = appointments.map((a) => new Date(a.startTime).getTime());
  const booked = onceEach(classes);
  // The two that are both on or both off belong together, then the nearest: somebody who gave up the 5 PM came at 5:30
  const pairs = booked
    .flatMap((v) => appointments.map((a, i) => ({ v, i, off: (a.status === "cancelled") !== v.cancelled, apart: v.at ? Math.abs(Date.parse(v.at) - starts[i]!) : 0 })))
    .filter((p) => p.v.day === ptDay(starts[p.i]!) && p.apart <= SAME_VISIT_MS)
    .sort((a, b) => Number(a.off) - Number(b.off) || a.apart - b.apart);
  const classOf = new Map<number, GymVisit>();
  const left = new Set(booked);
  for (const { v, i } of pairs) {
    if (!left.has(v) || classOf.has(i)) continue;
    classOf.set(i, v);
    left.delete(v);
  }

  const visits = appointments.map((a, i): Visit => {
    const same = classOf.get(i);
    const marked = ({ showed: "came", noshow: "missed", cancelled: "cancelled" } as const)[a.status];
    const inGym = same && (same.cancelled ? "cancelled" : same.missed ? "missed" : same.attended && !same.unmarked ? "came" : null);
    const result = same?.checkedIn ? "came" : (marked ?? inGym ?? (starts[i]! > now.getTime() || same?.ahead ? "ahead" : "unmarked"));
    return { at: new Date(starts[i]!).toISOString(), what: a.calendar, result, bookedAt: iso(a.dateAdded), settledAt: marked ? iso(a.changedAt) : null };
  });
  for (const v of left) visits.push({ at: v.at ?? new Date(ptInstant(v.day, 12)).toISOString(), what: v.what, result: v.cancelled ? "cancelled" : v.missed ? "missed" : v.ahead ? "ahead" : v.attended ? "came" : "unmarked", bookedAt: null, settledAt: null });
  return visits.sort((a, b) => a.at.localeCompare(b.at));
}

export function leadFacts(given: {
  contact: KiloContact;
  answers: FormAnswers;
  loaded: boolean;
  starred?: boolean;
  owner: string | null;
  card: Card | null;
  closed?: Closing | null;
  appointments: Appointment[];
  log: LogFacts;
  gym: ReturnType<typeof findInGym>;
  list: Listed;
  now: Date;
}): LeadFacts {
  const { contact: c, answers, loaded, card, log, gym, list, now } = given;
  const today = ptDay(now);
  const cameInAt = new Date(c.dateAdded ?? now);
  const cameInOn = ptDay(cameInAt);
  const from = addDays(cameInOn, -GRACE_DAYS);

  // Visits: Kilo's calendar and GymMaster's class bookings
  const appointments = given.appointments.filter((a) => a.status !== "invalid").map((a) => ({ ...a, start: new Date(a.startTime), day: ptDay(new Date(a.startTime)) }));
  const classes = (gym?.record.visits ?? []).filter((v) => v.day >= from);
  const visits = visitsOf(appointments, classes, now);
  const daysOf = (result: Visit["result"]) => visits.filter((v) => v.result === result).map((v) => ptDay(v.at));
  const showedOn = earliest(daysOf("came"));
  const madeOn = earliest([
    ...appointments.map((a) => (a.dateAdded ? ptDay(new Date(a.dateAdded)) : a.day)),
    ...classes.map((v) => v.day),
    showedOn,
  ]);
  const stillOpen = (status: string) => status === "confirmed" || status === "new";
  const latestAppointment = [...appointments].sort((a, b) => b.start.getTime() - a.start.getTime());

  // Joining: the first membership payment. Someone another member pays for has none of their own: they
  // joined the month they came onto the finalized list, also when they had been on it once before.
  const payments = gym?.record.payments ?? [];
  const paid = payments.find((p) => p.day >= from);
  const listedIn = list.months.find((m) => m >= from.slice(0, 7) && !list.months.includes(monthBefore(m)));
  const joinedOn = paid?.day ?? (listedIn ? earliest([monthEnd(listedIn), today]) : null);
  // Off the list since they joined, or never on it and their plan is over. Someone whose plan starts later hasn't left.
  const until = list.months.at(-1);
  const left = !list.now && (joinedOn ? !!list.ended || (until ?? "") >= joinedOn.slice(0, 7) : !!until);
  const taggedMember = !left && tagged(c, MEMBER_TAG); // nobody takes the tag off someone who left

  const name = nameOf(c);
  const tags = c.tags ?? [];
  const places = answers.location.join(", ");
  // What someone wrote or ticked first says little once they have come or paid
  const came = !!showedOn || !!joinedOn;
  const opening = (card || came) && log.opening?.startsWith("sales pitch") ? null : log.opening;
  const leftOut = /\btest\b/i.test(`${name} ${c.source ?? ""}`)
    ? "test contact"
    : fromGymApp(c)
      ? "member put into Kilo by the gym app"
      : (notLeadReason({ name, said: "", hasLeadCard: !!card, tags }) ??
        opening ??
        (!came && /costa mesa/i.test(places) && !/anaheim/i.test(places)
          ? "wants the Costa Mesa gym"
          : memberBefore(list, payments, from, cameInOn) || (!joinedOn && !list.signedUp && (list.now || taggedMember))
            ? "already a member"
            : !name && !c.source && !card && log.onlyCalls
              ? UNKNOWN_CALLER
              : log.wordless && !card && !madeOn && !joinedOn
                ? "only shared a story or a picture"
                : !joinedOn && reasonIn(given.closed?.reason) === "not_a_lead"
                  ? NOT_A_REAL_LEAD
                  : null));

  const wantTags = [...new Set(tags.flatMap((t) => WANT_TAGS[t.toLowerCase()] ?? []))];
  return {
    kiloId: c.id,
    name: name.slice(0, NAME) || NO_NAME,
    cameInAt,
    loaded,
    leftOut,
    ...sourceOf(c, answers, log),
    wants: latestAppointment.map((a) => wantIn(a.calendar)).find(Boolean) ?? answers.wants.map(wantIn).find(Boolean) ?? (log.named.length === 1 ? log.named[0]! : wantTags.length === 1 && (!log.named.length || log.named.includes(wantTags[0]!)) ? wantTags[0]! : null),
    owner: given.owner,
    card: card?.stage ?? null,
    cardStatus: card?.status ?? null,
    reachedOutAt: at(log.reachedOutAt),
    reachedOutBy: log.reachedOutBy,
    talkedAt: at(log.talkedAt),
    bookedOn: madeOn && madeOn > today ? today : madeOn, // a class still to come is booked by now
    showedOn,
    joinedOn,
    joinedPlan: paid?.plan ?? null,
    listed: list.now ? "now" : left ? "left" : null,
    noShowOn: latest(daysOf("missed")),
    nextVisitOn: earliest(daysOf("ahead")),
    unmarkedOn: earliest(appointments.filter((a) => stillOpen(a.status) && a.start.getTime() < now.getTime() - UNMARKED_MS).map((a) => a.day)),
    lastWordAt: at(log.lastWordAt),
    lastWordBy: log.lastWordBy,
    optedOut: wantsNoTexts(c, log),
    memberId: gym?.record.memberId ?? null,
    matchedBy: gym?.matchedBy ?? null,
    log: {
      ...log,
      canCall: !!c.phone?.trim(),
      starred: !!given.starred,
      cardMovedAt: iso(card?.movedAt),
      visits: joinedOn ? visits.filter((v) => ptDay(v.at) <= joinedOn) : visits,
      tasks: [],
      lastTaskDue: null,
      tab: null,
      closed: given.closed ?? null,
      cardGoneAt: null,
    },
  };
}

type Counted = Pick<LeadFacts, "name" | "cameInAt"> & Partial<Pick<LeadFacts, "memberId" | "loaded" | "leftOut">>;

/**
 * One person can have two contacts in Kilo, one from Instagram and one from the website. Only one counts:
 * the first that came in by itself, else the one from the old list. Two people on one phone keep their own.
 */
export function oncePerPerson<T extends Counted>(rows: T[]): T[] {
  const rank = (r: T) => (r.leftOut ? 2 : r.loaded ? 1 : 0);
  const counts = new Map<string, T>();
  const second = new Set<T>();
  for (const r of [...rows].sort((a, b) => rank(a) - rank(b) || a.cameInAt.getTime() - b.cameInAt.getTime())) {
    if (!r.memberId || r.leftOut) continue;
    const other = counts.get(r.memberId);
    if (!other) counts.set(r.memberId, r);
    else if ([r.name, other.name].includes(NO_NAME) || nameKey(r.name) === nameKey(other.name)) second.add(r);
  }
  return rows.map((r) => (second.has(r) ? { ...r, leftOut: SECOND_CONTACT } : r));
}
