/**
 * What should be written down about a lead, and whether it was. Agreed by the founders on December 25, 2026
 * (docs/SALES-PROCESS.md): one free line, by whoever knows, on the Notes tab in Kilo or as a comment.
 *
 *   talk     after a talk on the phone: by the end of that day. Not after a call nobody picked up, nor a voicemail.
 *   visit    after they came in: by the end of the next working morning, when there is a call about it anyway.
 *   closed   whoever closes the card of somebody who talked to us says why.
 *   later    whoever writes "call back next month" puts a task with a day on it.
 *
 * It counts from the day the process starts (AGREED); only what an open lead was promised is still to be done,
 * whenever that was. Anybody's note will do: it is asked of the half-day, never of a person. Nobody is asked for a note when we can't know whether there is one. Pure rules: no
 * network, no AI (notes-due.test.ts).
 */

import type { SavedLog, Touch } from "../lead-record/facts";
import type { NoteMark } from "../lead-record/notes";
import type { LeadRow } from "../lead-record/store";
import type { Worked } from "./duties";
import type { HalfDay } from "./half-days";
import { logOf } from "../lead-record/funnel";
import { marksOf, reasonIn, TRY_LATER } from "../lead-record/notes";
import { addDays, ptDay, ptInstant } from "../kilo-leads-core";
import { byDay, callAbout, isRegular, VISIT_DAYS } from "./duties";
import { AGREED, endOf, halfOf } from "./half-days";

export type NoteKind = "talk_note" | "visit_note";
/**
 * done     written by then
 * late     written after that, within a week
 * missed   nobody wrote one
 * open     there is still time
 * unknown  nobody has looked at their Notes tab since: it says nothing either way
 */
export interface NoteDue {
  kind: NoteKind;
  /** The half-day of the talk, or of the call about the visit */
  due: HalfDay;
  status: "done" | "late" | "missed" | "open" | "unknown";
  /** When the talk or the visit was */
  from: string;
  doneAt: string | null;
}

const DAY_MS = 24 * 3600 * 1000;
const ms = (iso: string) => Date.parse(iso);
const endOfDay = (day: string) => ptInstant(addDays(day, 1));

export const notesOf = (log: SavedLog): NoteMark[] => marksOf(log.tab?.notes ?? [], log.comments);
/** Two people spoke. A voicemail they left is marked as spoken too, but it waits for an answer. */
const isTalk = (t: Touch) => t.how === "call" && !!t.spoke && (t.by === "us" || t.asks === "no");

/** Every note there should be about somebody, oldest first. Who counts as a lead is up to the caller; the old list is left alone. */
export function notesDue(l: Worked, now: Date): NoteDue[] {
  if (l.loaded) return [];
  const log = logOf(l);
  const notes = notesOf(log);
  const member = l.joinedOn ? ptInstant(l.joinedOn) : Infinity; // whatever is said from that day on isn't about a lead any more

  const asked: { kind: NoteKind; due: HalfDay; from: string; until: number }[] = [];
  // Two talks in one half-day are one note, and so are two visits that are called about in one morning
  const add = (kind: NoteKind, due: HalfDay, from: string, until: number) => {
    if (!asked.some((a) => a.kind === kind && a.due.day === due.day && a.due.half === due.half)) asked.push({ kind, due, from, until });
  };
  for (const t of log.touches) if (isTalk(t) && ms(t.at) < member) add("talk_note", halfOf(t.at), t.at, endOfDay(ptDay(t.at)));
  for (const v of byDay(log.visits)) if (v.result === "came" && !isRegular(log, ms(v.at))) { const due = callAbout(v, l.cameInAt); add("visit_note", due, v.at, endOf(due)); }

  return asked
    .sort((a, b) => a.from.localeCompare(b.from))
    .flatMap((a, _, all): NoteDue[] => {
      const { kind, due, from, until } = a;
      const next = all.find((o) => o.kind === kind && o.from > from);
      const since = notes.filter((n) => n.at >= from);
      const inTime = since.find((n) => ms(n.at) < until);
      if (inTime) return [{ kind, due, from, status: "done", doneAt: inTime.at }];
      if (member < until) return []; // they joined before anybody had to write anything
      if (now.getTime() < until) return [{ kind, due, from, status: "open", doneAt: null }];
      const later = since.find((n) => ms(n.at) < ms(from) + VISIT_DAYS * DAY_MS && (!next || n.at < next.from));
      if (later) return [{ kind, due, from, status: "late", doneAt: later.at }];
      return [{ kind, due, from, status: log.tab && ms(log.tab.readAt) >= until ? "missed" : "unknown", doneAt: null }];
    });
}

type Known = Worked & Pick<LeadRow, "cardStatus" | "talkedAt" | "showedOn" | "nextVisitOn">;
/** Someone a note, a reason or a task can still be asked for */
const asksFor = (l: Known) => !l.loaded && !l.joinedOn && !l.optedOut;

/** The last talk or visit since the process started that nobody wrote anything after, or null */
export function noteMissing(l: Known, now: Date): NoteDue | null {
  if (!asksFor(l)) return null;
  const last = notesOf(logOf(l)).at(-1)?.at ?? "";
  return notesDue(l, now).filter((n) => n.status === "missed" && n.due.day >= AGREED && n.from > last).at(-1) ?? null;
}

/** To catch up on: an open lead who talked to us on the phone or came before the process started, and has no note at all. The last time it happened, or null. */
export function neverNoted(l: Known, now: Date): NoteDue | null {
  const log = logOf(l);
  if (!asksFor(l) || l.cardStatus !== "open" || !log.tab || notesOf(log).length) return null;
  const due = notesDue(l, now);
  return due.some((n) => n.due.day >= AGREED) ? null : (due.at(-1) ?? null);
}

/** When a card was closed without a word on why, though they had talked to us; or null. Until the end of that day there is time. */
export function closedWithoutReason(l: Known, now: Date): string | null {
  const { closed, tab } = logOf(l);
  if (!asksFor(l) || !closed?.at || closed.reason || !(l.talkedAt ?? l.showedOn)) return null;
  const day = ptDay(closed.at);
  // It may be in a note, so somebody has to have looked since
  return day >= AGREED && now.getTime() >= endOfDay(day) && tab && ms(tab.readAt) >= endOfDay(day) ? closed.at : null;
}

/**
 * Something is to come later and there is no task with a day for it: the last note promises it, or the card was
 * closed for a reason that calls for another try. Not when we were in touch on a later day, or they booked,
 * came or said no since. Until the end of that day there is time.
 */
export function laterWithoutTask(l: Known, now: Date): { at: string; reason: string | null } | null {
  const log = logOf(l);
  const reason = reasonIn(log.closed?.reason);
  if (!asksFor(l) || !log.tab || log.tasks.length) return null;
  if (log.closed && (!log.closed.at || ptDay(log.closed.at) < AGREED)) return null; // nobody goes back over those
  const settled = (at: string) => {
    const day = ptDay(at);
    return (
      (log.lastTaskDue ? ptDay(log.lastTaskDue) >= day : false) ||
      ms(log.tab!.readAt) < endOfDay(day) || // we can't know yet whether somebody made one
      now.getTime() < endOfDay(day) ||
      log.touches.some((t) => ptDay(t.at) > day && (t.by === "us" || t.refused)) ||
      log.visits.some((v) => ms(v.at) > ms(at))
    );
  };
  if (log.closed?.at && reason) return TRY_LATER.includes(reason) && !settled(log.closed.at) ? { at: log.closed.at, reason: log.closed.reason } : null;
  const notes = notesOf(log);
  const promise = notes.filter((n) => n.promises).at(-1);
  if (!promise || notes.some((n) => ptDay(n.at) > ptDay(promise.at)) || settled(promise.at)) return null;
  return { at: promise.at, reason: null };
}
