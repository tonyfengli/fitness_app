/** What the shift thread works with: a shift, everyone on it, and the texts it wants sent. Kept in sales_shift and sales_shift_item (packages/db/src/schema/sales.ts). */

import type { Half } from "../sales-process/half-days";

/** In the order they are worked through, and stand on the picture of the list */
export const KINDS = ["lead", "task", "payment", "quiet", "welcome"] as const;
export type Kind = (typeof KINDS)[number];
export const MEMBERS: Kind[] = ["payment", "quiet", "welcome"];
export const isMember = (kind: Kind) => MEMBERS.includes(kind);

export type Status = "pile" | "open" | "done" | "handed_over" | "tomorrow";
export type Outcome = "visit" | "closed" | "talked" | "no_answer" | "voicemail" | "texted" | "done" | "moved";

/**
 * The parts leads are listed in: who is new, who had a visit since the last working day, who waits for us, whose visit
 * was longer ago, a star, a task in Kilo. New first and yesterday's visits second is Tony's order (December 2026), the
 * rest is the founders'.
 */
export const SECTIONS = ["new", "visits", "waiting", "earlier", "starred", "kilo"] as const;
export type Section = (typeof SECTIONS)[number];

/** Facts behind a place on the list. Never anybody's own words: those are read from Kilo when they are asked for. */
export interface About {
  /** lead: which part of the call list they come from, or "callback" for somebody this thread put off to this day */
  spot?: string;
  conversationId?: string | null;
  wants?: string | null;
  source?: string | null;
  cameInAt?: string;
  /** lead: the visit to call about, whether they came, and from when a call is about it */
  visit?: { at: string; what: string; result: string; from?: string };
  /** The last call Kilo shows since the shift began */
  call?: { at: string; answered: boolean; minutes: number };
  /** Written to by hand in Kilo since the shift began */
  textedAt?: string;
  /** lead: more than the list says, for a caller who asks */
  detail?: string;
  /** The one line under a name on the picture of the list (picture.ts): what happened last */
  fact?: string;
  /** What to do, as the picture's button has it: "Call, Try 2", "Text". Own tasks have none. */
  act?: string;
  how?: "call" | "text";
  /** lead: the part of the list they stand in */
  section?: Section;
  /** lead, new or after a visit: calls nobody picked up before this shift, and when the last one was */
  tries?: number;
  lastTry?: string;
  /** lead: what this thread said it would call about: the last thing that happened, on which day, and the day it is for */
  promise?: { last: Outcome; on: string; due: string };
  /** lead: Kilo has no phone number, so they are written to */
  noNumber?: boolean;
  /** lead: came in during the shift */
  arrived?: boolean;
  /** The caller said "later": not asked about again before the last part of the shift */
  later?: boolean;
  /** Called, and asked once how it went: the thread moves on without an answer */
  asked?: boolean;
  /** Taken over from the last shift */
  carried?: boolean;
  /** payment, quiet, welcome, task */
  facts?: string;
  /** welcome: the day they signed up. task: the day it is due. */
  day?: string;
}

/** Somebody who could be on the list */
export interface Candidate {
  kind: Kind;
  ref: string;
  name: string;
  why: string;
  cantWait: boolean;
  about: About;
}

export interface Item extends Candidate {
  label: string;
  place: number;
  status: Status;
  shownAt: number | null;
  outcome: Outcome | null;
  said: string | null;
  backOn: string | null;
  visitAt: number | null;
  savedTo: string | null;
  doneAt: number | null;
}

/** Why something was sent. "reply" is an answer to the caller: it is part of the talk, so a routine never sends it. */
export type TextKind = "start" | "new_lead" | "check" | "cant_wait" | "last_part" | "handover" | "to_founder" | "reply";
export interface SentText {
  id: string;
  at: number;
  kind: TextKind;
  /** Who gets it: whoever makes the calls, or the founder the assistant works for */
  to: "caller" | "founder";
  text: string;
  /** reply: more people were offered, or the shift was summed up. Each is said once. */
  offered?: true;
  summed?: true;
  /** Went out with an answer to the caller: a routine doesn't send it again */
  given?: true;
}

/** What the caller told about one person or task, ready to be saved */
export interface Result {
  kind: Kind;
  ref: string;
  outcome: Outcome;
  said: string | null;
  /** lead: what they are called, when Kilo had no name */
  name: string | null;
  /** lead: where they heard about us */
  heardFrom: string | null;
  /** closed: one of the founders' eight reasons (lead-record/notes.ts) */
  reason: string | null;
  backOn: string | null;
  visitAt: number | null;
}
export interface Draft {
  code: string;
  results: Result[];
}

export interface Shift {
  id: string;
  day: string;
  half: Half;
  practice: boolean;
  heardAt: number | null;
  busyUntil: number | null;
  texts: SentText[];
  draft: Draft | null;
  met: string[];
  closedAt: number | null;
  /** Practice only: what time it is in it. Null once it is over. */
  clockAt: number | null;
}

export const keyOf = (x: Pick<Candidate, "kind" | "ref">) => `${x.kind}:${x.ref}`;
