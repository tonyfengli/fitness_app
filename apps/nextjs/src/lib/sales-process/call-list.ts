/**
 * Who to call or answer in a half-day, in the order the founders agreed in December 2026
 * (docs/SALES-PROCESS.md). Everyone is on it once, at the first spot that fits them, with the reason.
 * It is worked out from the lead record by fixed rules: no AI, and nothing is written or sent. Nobody
 * who joined or isn't a lead is on it. Somebody who said no only when they came in, rang or asked for
 * something after it, when their card was put in a column for a person after it, or for a task in Kilo;
 * somebody who opted out only when they rang. No network; tests in call-list.test.ts.
 */

import type { Visit } from "../lead-record/facts";
import type { LeadRow } from "../lead-record/store";
import type { HalfDay } from "./half-days";
import type { NoteKind } from "./notes-due";
import { SECOND_CONTACT, UNKNOWN_CALLER } from "../lead-record/facts";
import { logOf, owedTo, saidNoAt } from "../lead-record/funnel";
import { addDays, ptDay, ptInstant } from "../kilo-leads-core";
import { aboutFrom, CALL_DAYS, callAbout, dutiesOf, firstHalfDays, nextBooked, overAt, saidNoBy, tellsMore, VISIT_DAYS } from "./duties";
import { after, daysBetween, endOf, halfOf, isBefore, isSame } from "./half-days";
import { noteMissing } from "./notes-due";
import { callsTo } from "./scorecard";

/** What to work through, first to last. To change the order, move a line. */
export const SPOTS = {
  new: "New leads",
  waiting: "Waiting on us",
  visit: "Visits to follow up",
  not_reached: "Visits of the past week, not reached yet",
  starred: "Starred in Kilo",
  task: "Tasks that are due",
} as const;
export type Spot = keyof typeof SPOTS;
const ORDER = Object.keys(SPOTS) as Spot[];

const WAITING_DAYS = 14; // somebody we never answered, and who hasn't tried again for longer than this, is counted and not listed
const OPTIONAL_DAYS = 3; // working days after the third in which another call is up to the caller
/** Kilo's columns for a lead that needs a person. The automatic messages stop there. */
const NEEDS_A_PERSON = /^(awaiting manual response|needs human)/i;
/** Kilo moves a card there by itself right after somebody writes. After a no, only a later move is a person's doing. */
const BY_ITSELF_MS = 3600 * 1000;

/** What the list needs of a lead: a saved row, or one just worked out */
export type Listable = Pick<LeadRow, "kiloId" | "name" | "cameInAt" | "loaded" | "leftOut" | "source" | "wants" | "owner" | "card" | "cardStatus" | "joinedOn" | "optedOut" | "talkedAt" | "showedOn" | "nextVisitOn" | "log">;

/** The facts behind a place on the list. Which ones there are depends on the spot. */
export interface Reason {
  /** When they came in, last wrote or rang, had their visit, were last spoken to, or the task was due */
  at: string;
  /** new: which of the three days, the half-days so far with this one, and the calls made */
  day?: number;
  halfDays?: number;
  calls?: number;
  /** waiting: how they got in touch, since when it waits, or the column their card has been in since `at` with nobody in touch */
  how?: string;
  since?: string;
  column?: string;
  /** waiting: what they wrote may be a no. Read it before calling. */
  maybeNo?: boolean;
  /** waiting: a call of theirs reached our voicemail. Listen to it before calling. */
  voicemail?: boolean;
  /** visit, not_reached */
  visit?: Pick<Visit, "at" | "what" | "result"> & { /** From when a call is about it */ from: string };
  /** task: its id in Kilo */
  task?: string;
}
export interface OnList {
  kiloId: string;
  name: string;
  spot: Spot;
  /** Of their spot, and of every later one that fits them too */
  reasons: Partial<Record<Spot, Reason>>;
  source: string;
  wants: string | null;
  owner: string | null;
  /** Kilo has a number. Without one they can only be written to. */
  canCall: boolean;
  /** They don't want texts. They are on the list because they rang. */
  optedOut: boolean;
  /** The last text we sent them didn't arrive */
  undelivered: boolean;
  lastContact: { by: "them" | "us"; how: string; at: string } | null;
  conversationId: string | null;
  theirLastAt: string | null;
  /** When somebody last commented on them in the conversation. What is on their Notes tab is looked up. */
  commentAt: string | null;
}
export interface CallList {
  for: HalfDay;
  people: OnList[];
  /** Visits still to come today and tomorrow. A call to confirm is up to the caller. */
  visitsAhead: { kiloId: string; name: string; at: string; what: string }[];
  /** New leads whose three days ended without a word: the automatic texts go on, another call is up to the caller */
  optional: { kiloId: string; name: string; calls: number }[];
  /** Who wrote or rang more than two weeks ago and never got an answer: leads, and callers who aren't one yet */
  neverAnswered: { leads: number; callers: number };
  /** Cards still in a column for a person, though someone has been in touch since or they said no: to move on in Kilo */
  toMoveOn: { kiloId: string; name: string; column: string }[];
  /** Tasks past their day, though someone has been in touch since: to tick off in Kilo */
  toTickOff: { kiloId: string; name: string }[];
  /** Who spoke with us or came, and nobody has written it down: the last time it happened */
  noNote: { kiloId: string; name: string; kind: NoteKind; at: string }[];
}

const ms = (iso: string) => Date.parse(iso);

export function callList(everyone: Listable[], now: Date, asked: HalfDay): CallList {
  const list: CallList = { for: asked, people: [], visitsAhead: [], optional: [], neverAnswered: { leads: 0, callers: 0 }, toMoveOn: [], toTickOff: [], noNote: [] };
  const at = now.getTime();
  const tonight = endOf({ day: asked.day, half: "afternoon" });

  for (const l of everyone) {
    // Someone who writes from a second contact of theirs waits as much as anyone. Nothing else is asked for there.
    const onlyWaits = l.leftOut === UNKNOWN_CALLER || l.leftOut === SECOND_CONTACT;
    const owed = owedTo(l);
    if ((l.leftOut && !onlyWaits) || l.joinedOn || (l.optedOut && !owed)) continue;
    const log = logOf(l);
    const unwritten = l.leftOut ? null : noteMissing(l, now);
    if (unwritten) list.noNote.push({ kiloId: l.kiloId, name: l.name, kind: unwritten.kind, at: unwritten.from });
    const no = saidNoAt(l);
    const mine = log.touches.filter((t) => t.by === "us" || (t.spoke && t.asks === "no")); // a voicemail they left is no contact of ours
    const touchedSince = (when: number) => mine.some((t) => ms(t.at) >= when);
    const touchedToday = mine.some((t) => ptDay(t.at) === asked.day);
    const reasons: Partial<Record<Spot, Reason>> = {};

    if (owed) {
      if (daysBetween(ptDay(owed.last), asked.day) <= WAITING_DAYS) reasons.waiting = { at: owed.last, since: owed.at, how: owed.how, maybeNo: owed.asks === "maybe", ...(log.touches.some((t) => t.ended === "voicemail" && t.at >= owed.at) && { voicemail: true }) };
      else if (l.leftOut !== SECOND_CONTACT && owed.asks === "yes") list.neverAnswered[l.leftOut ? "callers" : "leads"]++;
    }
    if (onlyWaits || l.optedOut) {
      if (reasons.waiting) list.people.push(entry(l, "waiting", reasons));
      continue;
    }

    // One half-day further, for someone who just came in: they are called right away, not only when it starts to count
    const duties = dutiesOf(l, now, after(asked));
    const calls = duties.filter((d) => d.kind === "new");
    const call = calls.find((d) => d.status === "open" && isSame(d.due, asked)) ?? calls.find((d, i) => i === 0 && d.status === "open" && isBefore(asked, d.due));
    if (call) reasons.new = { at: call.from, day: call.day, halfDays: calls.indexOf(call) + 1, calls: callsTo(l).length };
    // Nobody can ring someone without a number: they are on it until somebody writes
    const firstDays = firstHalfDays(l);
    const silent = !log.touches.some((t) => t.by === "them" || t.spoke) && !log.visits.length;
    if (!log.canCall && !l.loaded && silent && !mine.length) {
      const here = firstDays.find((d) => isSame(d.due, asked)) ?? (isBefore(asked, firstDays[0]!.due) ? firstDays[0] : undefined);
      if (here) reasons.new = { at: l.cameInAt.toISOString(), day: here.day, halfDays: firstDays.indexOf(here) + 1, calls: 0 };
    }
    const last = calls.at(-1);
    if (last && silent && last.day === CALL_DAYS && last.due.half === "afternoon" && last.status !== "open") {
      let until = last.due;
      for (let i = 0; i < OPTIONAL_DAYS * 2; i++) until = after(until);
      if (!isBefore(until, asked)) list.optional.push({ kiloId: l.kiloId, name: l.name, calls: callsTo(l).length });
    }

    if (l.cardStatus === "open" && l.card && log.cardMovedAt && NEEDS_A_PERSON.test(l.card)) {
      const moved = ms(log.cardMovedAt);
      if (touchedSince(moved) || (no && ms(no) >= moved - BY_ITSELF_MS)) list.toMoveOn.push({ kiloId: l.kiloId, name: l.name, column: l.card });
      else reasons.waiting ??= { at: log.cardMovedAt, column: l.card };
    }

    // The visit there is to call about: the last that was over or called off, and of two in one evening the one they came to
    const morning = (v: Visit) => callAbout(v, l.cameInAt).day;
    const visit = log.visits.filter((v) => overAt(v) <= at).sort((a, b) => morning(a).localeCompare(morning(b)) || tellsMore(a, b)).at(-1);
    if (visit) {
      const about: Reason = {
        at: visit.at,
        // A class of today nobody has marked yet is over all the same
        visit: { at: visit.at, what: visit.what, result: visit.result === "ahead" ? "unmarked" : visit.result, from: new Date(aboutFrom(visit)).toISOString() },
        calls: callsTo(l).filter((c) => ms(c.at) >= aboutFrom(visit)).length,
      };
      const due = callAbout(visit, l.cameInAt);
      const duty = duties.find((d) => d.kind === "visit" && d.due.day === due.day);
      const settled = nextBooked(log.visits, visit, at, l.cameInAt) !== null || saidNoBy(log, visit, Infinity) !== null;
      const reached = log.touches.some((t) => ms(t.at) >= aboutFrom(visit) && (t.by === "them" || t.spoke));
      const since = ptDay(Math.max(overAt(visit), l.cameInAt.getTime()));
      // Whoever came in and didn't pick up in the morning is called once more that afternoon (Tony, December 2026)
      const today = mine.filter((t) => ptDay(t.at) === asked.day);
      const again = visit.result === "came" && due.day === asked.day && asked.half === "afternoon" && today.some((t) => t.how === "call") && today.every((t) => halfOf(t.at).half === "morning");
      const toMake = duty?.status === "open" || duty?.status === "missed" || duty?.status === "written";
      if (duty?.status === "open" && isSame(due, asked)) reasons.visit = about;
      else if (toMake && !settled && due.day === asked.day) reasons.visit = about; // what the morning doesn't get to is for the afternoon
      else if (!settled && !reached && (!touchedToday || again) && !isBefore(asked, due) && daysBetween(since, asked.day) <= VISIT_DAYS) reasons.not_reached = about;
    }

    if (log.starred && !no && !touchedToday) reasons.starred = { at: log.lastWordAt ?? l.cameInAt.toISOString() };
    // Someone can have a new task beside an old one nobody ticked off
    const due = log.tasks.filter((t) => ms(t.due) < tonight).sort((a, b) => a.due.localeCompare(b.due));
    const open = due.filter((t) => !touchedSince(ptInstant(ptDay(t.due))));
    if (open[0]) reasons.task = { at: open[0].due, task: open[0].id };
    if (open.length < due.length) list.toTickOff.push({ kiloId: l.kiloId, name: l.name });

    for (const v of log.visits) if (v.result === "ahead" && ms(v.at) > at && ptDay(v.at) <= addDays(ptDay(at), 1)) list.visitsAhead.push({ kiloId: l.kiloId, name: l.name, at: v.at, what: v.what });
    const spot = ORDER.find((s) => reasons[s]);
    if (spot) list.people.push(entry(l, spot, reasons));
  }

  // The latest first; new leads by which day they are on, words before cards, and the oldest task
  const rank = ({ spot, reasons }: OnList) => {
    const r = reasons[spot]!;
    return spot === "task" ? ms(r.at) : (r.day ?? (r.column ? 1 : 0)) * 1e14 - ms(r.at);
  };
  list.people.sort((a, b) => ORDER.indexOf(a.spot) - ORDER.indexOf(b.spot) || rank(a) - rank(b));
  list.visitsAhead.sort((a, b) => a.at.localeCompare(b.at));
  list.noNote.sort((a, b) => b.at.localeCompare(a.at));
  return list;
}

function entry(l: Listable, spot: Spot, reasons: Partial<Record<Spot, Reason>>): OnList {
  const log = logOf(l);
  const last = log.touches.at(-1);
  return {
    kiloId: l.kiloId,
    name: l.name,
    spot,
    reasons,
    source: l.source,
    wants: l.wants,
    owner: l.owner,
    canCall: log.canCall,
    optedOut: l.optedOut,
    undelivered: log.undelivered,
    lastContact: last ? { by: last.by, how: last.how, at: last.at } : null,
    conversationId: log.conversationId,
    theirLastAt: log.theirLastAt,
    commentAt: log.comments.at(-1)?.at ?? null,
  };
}
