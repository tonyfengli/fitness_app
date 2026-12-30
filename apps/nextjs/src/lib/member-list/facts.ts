/**
 * The members on the sales list (Tony, December 28, 2026). First payments, one line with everybody who owes money right now;
 * then four the assistant picks once in the morning from the cards (cards.ts). During the day the same four are only ticked
 * off, and everybody who wrote back is told. This file has what is known about a member and the fixed rules: who owes, who
 * can be picked, when one of the four is done, what counts as writing back. No network, no database (facts.test.ts). Why: docs/SALES-PROCESS.md.
 */

import type { KiloMessage } from "../kilo-leads-core";
import type { LogFacts } from "../lead-record/facts";
import type { MemberBilling, UnpaidCharge } from "../member-billing";
import { addDays, channelName, kindOf, ptDay, ptInstant } from "../kilo-leads-core";
import { answered, byHand, endedAs, leftVoicemail, onlyTried, readLog } from "../lead-record/facts";
import { ownWords } from "../lead-record/own-words";
import { workdayBefore } from "../sales-process/half-days";

/** Picked each day beside the payments line, or everybody there is when there are fewer */
export const PICKS = 4;
/** What is picked is for a working day: who asks in the middle of the night doesn't pick tomorrow's */
export const PICKED_FROM_HOUR = 7;
/** Someone who wrote back or talked to us is nobody to reach out to for this many days */
export const REPLY_RESTS_DAYS = 7;
/** No word from them for this many days after we got in touch: Wrote back lets go of them, and they can be picked again. By the same number their card on Kilo's Member Retention board goes to No Reply. */
export const SILENT_DAYS = 5;
/** Someone is new for this long */
export const NEW_DAYS = 30;
/** Kilo's log begins with it */
export const LOG_BEGINS = "2026-10-01";
/** The last list of the day goes out then: what comes in later is told the next morning */
const LAST_LIST_HOUR = 16;

/** A name to compare: no accents, no capitals, no dots */
export const plainName = (name: string) => name.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Plans that don't make anybody a member. (Costa Mesa's members carry an add-on here.) */
export const NO_MEMBER_PLAN = /add-on|trial|staff/i;

// ---------------------------------------------------------------------------
// What is known about one member

export interface Named {
  memberId: string;
  name: string;
}
export interface Booked {
  day: string;
  time: string | null; // "17:00"
  what: string;
}
export interface TeamNote {
  at: string;
  by: string | null;
  text: string;
}
export interface Task {
  title: string;
  due: string | null;
  done: boolean;
}
export interface Habit {
  total: number;
  best: number; // visits a week, over their best four weeks
  lately: number; // a week, over the last four
  classes: string[];
  weekdays: string[];
  time: string | null;
  last: string | null;
  breaks: { from: string; to: string; days: number }[];
  noShows: number;
}
export interface MemberFacts extends Named {
  plan: string | null;
  price: string | null;
  since: string | null;
  /** The plan starts on a day still to come */
  startsOn: string | null;
  signupUnfinished: boolean;
  /** On hold, or it is about to begin */
  hold: { from: string | null; until: string | null } | null;
  /** Signed up within the last NEW_DAYS and not marked as welcomed on the Retention tab */
  newSince: string | null;
  /** On the at-risk list: days since their last class, or since they joined when they had none in 60 days */
  quiet: { days: number; last: string | null } | null;
  owes: Owes | null;
  /** The last try of their card failed, and nothing was paid since */
  cardFailed: { day: string; reason: string | null } | null;
  paysFor: Named[];
  /** And what that one owes */
  paidBy: (Named & { owes: number | null }) | null;
  habit: Habit | null;
  /** Still to come; null when GymMaster didn't answer */
  booked: Booked[] | null;
  talk: Talk;
  tasks: Task[];
  /** Written down by the team: Kilo's Notes tab, comments in the conversation, and what a founder logged about them */
  notes: TeamNote[];
  asLead: { cameIn: string; source: string; wants: string | null; broughtUp: string[]; read: string | null } | null;
  /** Days they were on the list before */
  pickedOn: string[];
  /** Their contact in Kilo, or none */
  url: string | null;
}

// ---------------------------------------------------------------------------
// Money

export interface Owes {
  total: number;
  charges: UnpaidCharge[];
}
/**
 * What they owe: the charges that aren't paid, up to today. GymMaster's own balance says $0 as long as a sign-up was never
 * finished, however much was charged. The old account doesn't count: it raises bills it never sends. A charge of today only
 * counts once the card was refused: GymMaster writes it down before it asks the card.
 */
export function owesOf(bill: Pick<MemberBilling, "unpaidCharges" | "failedAttempts">, today: string): Owes | null {
  const charges = bill.unpaidCharges.filter((c) => c.date < today || (c.date === today && bill.failedAttempts.some((a) => a.date === today)));
  const total = Math.round(charges.reduce((sum, c) => sum + c.amount, 0) * 100) / 100;
  return total > 0 ? { total, charges } : null;
}
/** "$112", "$112.27" */
export const dollars = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
export const owesLine = (total: number) => `owes ${dollars(total)}`;

/** Why their card was refused last, unless a payment came in on that day or later */
export function cardFailedOf(bill: Pick<MemberBilling, "failedAttempts" | "payments">): MemberFacts["cardFailed"] {
  const last = bill.failedAttempts.at(-1);
  if (!last || bill.payments.some((p) => p.amount > 0 && p.date >= last.date)) return null;
  return { day: last.date, reason: last.reason };
}

// ---------------------------------------------------------------------------
// What was said, in Kilo

export interface Said {
  at: string;
  by: "them" | "us";
  who: string | null;
  how: string; // "text", "Instagram", "call"
  /** Their or our words; of a call, how it went */
  text: string;
  call?: "talked" | "voicemail" | "missed";
  /** Only a heart, a picture or a shared story: nobody said anything */
  wordless?: true;
}
export interface Talk {
  said: Said[]; // oldest first
  comments: TeamNote[];
  /** Sent by Kilo itself */
  automatic: number;
  /** Something of theirs still needs an answer from us */
  owed: LogFacts["owed"];
}
export const NO_TALK: Talk = { said: [], comments: [], automatic: 0, owed: null };

/** What an iPhone sends for a reaction: 'Loved “see you tomorrow”', "Liked an image" */
const REACTION = /^(loved|liked|disliked|laughed at|emphasized|questioned|reacted \S+ to|removed an? \w+ from) (an? (image|photo|video|movie|attachment|link|message)|["“”'‘].*)$/i;
/** A link is told by where it goes: ours can log somebody in */
const withoutLinks = (words: string) => words.replace(/https?:\/\/([\w.-]+)\S*/gi, "[link to $1]");

const minutes = (m: KiloMessage) => Math.max(1, Math.round((m.meta?.call?.duration ?? 0) / 60));
/** An email of ours is never a person writing to them: Kilo's own ones are signed with somebody's login too */
const isOurEmail = (m: KiloMessage) => kindOf(m) === "email" && m.direction !== "inbound";

/** The words of both sides without what Kilo sends by itself, and apart from them what the team wrote down in between */
export function talkOf(messages: KiloMessage[], nameOf: (userId?: string | null) => string | null): Talk {
  const entries = [...new Map(messages.map((m) => [m.id, m])).values()].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
  const read = entries.filter((m) => !isOurEmail(m));
  const tried = onlyTried(read);
  const talk: Talk = { said: [], comments: [], automatic: entries.length - read.length, owed: readLog(read, nameOf).owed };
  for (const m of read) {
    const kind = kindOf(m);
    if (!kind) continue;
    const who = m.direction === "inbound" ? null : nameOf(m.userId);
    if (kind === "note") {
      const text = withoutLinks(ownWords(m.body));
      if (text) talk.comments.push({ at: m.dateAdded, by: nameOf(m.userId), text });
      continue;
    }
    const by = m.direction === "inbound" ? "them" : "us";
    if (by === "us" && !byHand(m)) {
      talk.automatic++;
      continue;
    }
    const line = { at: m.dateAdded, by, who, how: channelName(m.messageType) } as const;
    if (kind !== "call") {
      const words = withoutLinks(ownWords(m.body));
      talk.said.push({ ...line, text: words || "(a picture or a link, without words)", ...((!words || REACTION.test(words)) && { wordless: true }) });
      continue;
    }
    const talked = answered(m) && !tried.has(m.id);
    const voicemail = leftVoicemail(m) || endedAs(m) === "voicemail";
    talk.said.push({
      ...line,
      call: talked ? "talked" : voicemail ? "voicemail" : "missed",
      text: talked ? `talked on the phone, ${minutes(m)} min` : voicemail ? (leftVoicemail(m) ? "left a voicemail" : "rang, reached a voicemail") : "rang, nobody picked up",
    });
  }
  return talk;
}

const theirs = (s: Said) => s.by === "them" && s.call !== "talked" && !s.wordless;
/** They wrote, rang or left a message at `from` or later. A heart isn't an answer. */
export const wroteSince = (talk: Talk, from: number) => talk.said.filter((s) => theirs(s) && Date.parse(s.at) >= from);
export const talkedSince = (talk: Talk, from: number) => talk.said.filter((s) => s.call === "talked" && Date.parse(s.at) >= from);
/** Any word of theirs, written or on the phone, the oldest first */
export const heardSince = (talk: Talk, from: number) => talk.said.filter((s) => (theirs(s) || s.call === "talked") && Date.parse(s.at) >= from);
export const oursSince = (talk: Talk, from: number) => talk.said.filter((s) => s.by === "us" && !s.wordless && Date.parse(s.at) >= from);

/** When the last list of the working day before went out: what came in since is news this morning */
const lastListBefore = (day: string) => ptInstant(workdayBefore(day), LAST_LIST_HOUR);
/**
 * From when on a reply is told on the list: yesterday's and today's (Tony, December 29, 2026). After a weekend or a holiday
 * from the last working day on, or what came in on a Friday evening would never be told.
 */
export const repliesFrom = (now: number): number => ptInstant(workdayBefore(ptDay(now)));

// ---------------------------------------------------------------------------
// Getting in touch with somebody who owes money

/** This long it stands behind their name on the payments line, today included: a weekday then means one day only */
export const CONTACT_SHOWN_DAYS = 7;
/** What a founder said they did. Their word is enough: a text from their own phone never shows in Kilo (Tony, December 30, 2026). */
export interface LoggedContact {
  /** The day it happened, and when they told us */
  day: string;
  savedAt: string;
  how: Contact["how"];
  by: string | null;
}
export interface Contact {
  how: "texted" | "called" | "talked" | "emailed";
  at: string;
  /** Told on a later day, so nobody knows the hour */
  isDayOnly: boolean;
  by: string | null;
  /** Read in Kilo, or told by a founder */
  from: "kilo" | "founder";
}
/** The last time one of us got in touch with them since they owe it, in Kilo or by a founder's word, or null when that is over a week ago */
export function lastContact({ talk, owes, logged }: { talk: Talk; owes: Owes; logged: LoggedContact[] }, now: number): Contact | null {
  const owedSince = owes.charges.map((c) => c.date).sort()[0] ?? "";
  const weekAgo = addDays(ptDay(now), 1 - CONTACT_SHOWN_DAYS);
  const from = ptInstant(owedSince > weekAgo ? owedSince : weekAgo); // what we wrote before that was about something else
  const inKilo = oursSince(talk, from).map((s): Contact => ({ how: s.call === "talked" ? "talked" : s.call ? "called" : "texted", at: s.at, isDayOnly: false, by: s.who, from: "kilo" }));
  const told = logged.map(({ day, savedAt, how, by }): Contact => {
    const isDayOnly = day !== ptDay(savedAt);
    return { how, at: isDayOnly ? new Date(ptInstant(addDays(day, 1)) - 1).toISOString() : savedAt, isDayOnly, by, from: "founder" };
  });
  return [...inKilo, ...told].filter((c) => Date.parse(c.at) >= from).sort((a, b) => Date.parse(a.at) - Date.parse(b.at)).at(-1) ?? null;
}

// ---------------------------------------------------------------------------
// Who is on it

/**
 * From when on somebody's words keep them off the list. Whoever owes money is off it for the day their reply is news, and back
 * the next as long as it isn't paid; everybody else rests for a week.
 */
export const restsFrom = (owes: boolean, now: number) => (owes ? lastListBefore(ptDay(now)) : Math.min(lastListBefore(ptDay(now)), ptInstant(addDays(ptDay(now), -REPLY_RESTS_DAYS))));
/** Why nobody reaches out to them today, or null */
export function restsBecause(m: Pick<MemberFacts, "talk" | "owes" | "quiet">, now: number): string | null {
  const last = heardSince(m.talk, restsFrom(!!m.owes, now)).at(-1);
  if (last) return last.call === "talked" ? `talked to us on the phone on ${ptDay(last.at)}` : `${last.call ? "rang" : "wrote back"} on ${ptDay(last.at)}`;
  // Somebody new who got no hello yet can be picked all the same, and whoever owes money stays on the payments line
  const ours = m.quiet && !m.owes ? reachedOut(m.talk, now) : null;
  return ours && !ours.answered ? `was ${ours.by} on ${ptDay(ours.last)} and hasn't answered yet` : null;
}

// ---------------------------------------------------------------------------
// Reaching out to somebody quiet, and who hasn't answered

export interface ReachedOut {
  /** Our first try in that time, and the last */
  first: string;
  last: string;
  by: "texted" | "called";
  /** They wrote, rang or talked to us since the first */
  answered: boolean;
}
/** How we got in touch within the last SILENT_DAYS, or null. Our answer to something they said in the week before isn't reaching out. */
export function reachedOut(talk: Talk, now: number): ReachedOut | null {
  const ours = oursSince(talk, ptInstant(addDays(ptDay(now), 1 - SILENT_DAYS)));
  const first = ours.find((o) => !heardSince(talk, ptInstant(addDays(ptDay(o.at), -REPLY_RESTS_DAYS))).some((s) => s.at < o.at));
  if (!first) return null;
  const tries = ours.filter((o) => o.at >= first.at);
  return { first: first.at, last: tries.at(-1)!.at, by: tries.some((o) => !o.call) ? "texted" : "called", answered: heardSince(talk, Date.parse(first.at)).length > 0 };
}

/**
 * What became of the ones we got in touch with, for Wrote back. What was sent today counts from tomorrow on: nobody has to
 * answer within the hour, and until then the four of today say it on their own lines. `cameBack`: the day they were in class
 * again; what we wrote after it was to no one quiet.
 */
export function outcomeOf<T extends { talk: Talk; cameBack?: string }>(people: T[], now: number) {
  const reached = people.flatMap((person) => {
    const ours = reachedOut(person.talk, now);
    if (!ours || ptDay(ours.first) >= ptDay(now) || (person.cameBack && person.cameBack < ptDay(ours.first))) return [];
    return [{ ...person, ours }];
  });
  const days = reached.map((r) => ptDay(r.ours.first)).sort();
  const by = new Set(reached.map((r) => r.ours.by));
  return {
    reached: days[0] ? { of: reached.length, answered: reached.filter((r) => r.ours.answered).length, by: by.size === 1 ? [...by][0]! : ("reached" as const), since: days[0], sameDay: days[0] === days.at(-1) } : null,
    silent: reached.filter((r) => !r.ours.answered),
  };
}

export interface Sorted {
  /** The payments line, by the rule: everybody who owes money, the most first */
  money: MemberFacts[];
  /** The assistant picks from these */
  others: MemberFacts[];
  /** Not today, and why: "wrote back on 2026-12-28", "was taken off the list by a founder" */
  resting: { member: MemberFacts; why: string }[];
  /** How many it has to pick */
  toPick: number;
}
/** Somebody a founder took off the list: not on it until they are put back */
export interface TakenOff extends Named {
  reason: string | null;
  since: Date;
}
/** What today's list has already */
export interface Places {
  /** Today's picks who are still on it */
  picks: MemberPick[];
  /** Places for the assistant to fill: all of them as long as nobody is picked, later those of whoever was taken off */
  free: number;
  off: string[];
}
export function placesOf(picked: MemberPick[], takenOff: TakenOff[]): Places {
  const off = takenOff.map((m) => m.memberId);
  const picks = picked.filter((p) => !off.includes(p.memberId));
  return { picks, free: picked.length ? picked.length - picks.length : PICKS, off };
}

export function sortOut(members: MemberFacts[], now: number, { picks, free, off }: Places = placesOf([], [])): Sorted {
  const resting: Sorted["resting"] = [];
  const up: MemberFacts[] = [];
  for (const member of members) {
    const isPicked = picks.some((p) => p.memberId === member.memberId);
    const why = off.includes(member.memberId) ? "was taken off the list by a founder" : isPicked ? "is on today's list already" : restsBecause(member, now);
    if (why) resting.push({ member, why });
    else up.push(member);
  }
  const owing = up.filter((m) => m.owes).sort((a, b) => b.owes!.total - a.owes!.total || a.name.localeCompare(b.name));
  // New ones first, the newest on top; then whoever is quiet, the shortest first
  const others = up.filter((m) => !m.owes).sort((a, b) => (b.newSince ?? "").localeCompare(a.newSince ?? "") || (a.quiet?.days ?? 0) - (b.quiet?.days ?? 0) || a.name.localeCompare(b.name));
  return { money: owing, others, resting, toPick: Math.min(free, others.length) };
}

// ---------------------------------------------------------------------------
// When one of the four is done

/** welcome = say hello to somebody new; come_back = get them into a class */
export const REASONS = ["welcome", "come_back"] as const;
export type Reason = (typeof REASONS)[number];

export interface MemberPick extends Named {
  place: number;
  reason: Reason;
  /** What the list says behind the name */
  line: string;
  why: string;
  pickedAt: Date;
}
/** What happened since the pick */
export interface Since {
  talk: Talk;
  /** The classes they came to and the ones still to come */
  came: boolean;
  next: Booked | null;
}

/** What ticks them off, in a few words, or null as long as they are still to do. A class booked ahead is only told: they haven't come yet. */
export function doneBy(pick: MemberPick, since: Since): string | null {
  const from = pick.pickedAt.getTime();
  const wrote = wroteSince(since.talk, from).at(-1);
  if (wrote) return wrote.call ? "called us" : "wrote back";
  if (talkedSince(since.talk, from).length) return "talked on the phone";
  if (since.came) return "came to class";
  if (pick.reason === "welcome" && oursSince(since.talk, from).some((s) => s.call !== "missed")) return "welcomed"; // a call nobody picked up is no hello
  return null;
}
/** Somebody of ours wrote or rang since then: whoever is next doesn't do it twice */
export function triedSince(talk: Talk, from: number): string | null {
  const last = oursSince(talk, from).at(-1);
  return last ? (last.call ? "called" : "texted") : null;
}
