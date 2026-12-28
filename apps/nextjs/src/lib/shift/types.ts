/** What the shift thread works with: a shift, everyone on it, and the texts it wants sent. Kept in sales_shift and sales_shift_item (packages/db/src/schema/sales.ts). */

import type { Half } from "../sales-process/half-days";

/** Of the members first the calls, then who gets a text */
export const KINDS = ["lead", "task", "payment", "welcome", "quiet"] as const;
export type Kind = (typeof KINDS)[number];
export const MEMBERS: Kind[] = ["payment", "welcome", "quiet"];
export const isMember = (kind: Kind) => MEMBERS.includes(kind);

/** "off": the caller took them off this shift's list */
export type Status = "pile" | "open" | "done" | "handed_over" | "tomorrow" | "off";
export type Outcome = "visit" | "closed" | "talked" | "no_answer" | "voicemail" | "texted" | "done" | "moved";

/**
 * The parts leads are listed in: Day 1 to 3 of the board in Kilo, the visits since the last working day, then who isn't on
 * the board: waiting for us or promised a call, new, a visit from longer ago, a star, a task in Kilo. The board's last two
 * columns come at the very end, behind the members.
 */
export const SECTIONS = ["day1", "day2", "day3", "visits", "waiting", "new", "earlier", "starred", "kilo", "awaiting", "human"] as const;
export type Section = (typeof SECTIONS)[number];

/** The checklist from top to bottom, which is also the order it is worked through (Tony, December 28, 2026) */
export const GROUPS = ["leads", "tasks", "members", "human"] as const;
export type Group = (typeof GROUPS)[number];
export const groupOf = ({ kind, about }: Pick<Candidate, "kind" | "about">): Group => (kind === "lead" ? (about.section === "awaiting" || about.section === "human" ? "human" : "leads") : isMember(kind) ? "members" : "tasks");

/** Facts behind a place on the list. Never anybody's own words: those are read from Kilo when they are asked for. */
export interface About {
  /** lead: which part of the call list they come from (its spots), or "callback" for somebody this thread put off to this day */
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
  /** What happened last, for whoever asks about them: "No answer yesterday" */
  fact?: string;
  /** What to do: "Call, Try 2", "Text". Own tasks have none. */
  act?: string;
  /** member: what it is about, in as few words as the checklist has room for: "card declined, $112" */
  brief?: string;
  how?: "call" | "text";
  /** lead: the part of the list they stand in */
  section?: Section;
  /** lead, new or after a visit: calls nobody picked up before this shift, and when the last one was */
  tries?: number;
  lastTry?: string;
  /** lead on the board: when either side was last in touch, and when the card got to its column, as far as we know */
  lastAt?: string;
  movedAt?: string;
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
