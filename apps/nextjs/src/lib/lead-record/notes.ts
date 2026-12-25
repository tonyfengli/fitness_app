/**
 * What somebody on our side wrote down about a lead in Kilo: on the Notes tab, or as a comment in the
 * conversation. The same note is often in both, and counts once. With the lead we only keep when it was
 * written, by whom, and what fixed word rules read in it; the words themselves are read from Kilo when
 * someone asks. Also the reasons a card is closed for. No network, no AI (notes.test.ts).
 */

import { ptDay } from "../kilo-leads-core";
import { AGREED } from "../sales-process/half-days";
import { ownWords } from "./own-words";

/** A note as it is kept with the lead: never its words */
export interface NoteMark {
  at: string;
  by: string | null;
  /** It says something is still to be done: "call back next week" */
  promises?: true;
  /** It begins with one of the closing reasons */
  reason?: Reason;
}
/** A note with its words, as Kilo has it now */
export interface Note {
  at: string;
  by: string | null;
  text: string;
  /** Copied from elsewhere or put in by the hundred: worth reading on a lead's page, but nobody's note */
  copied?: true;
}
/** As Kilo has it: a note on the tab, or a comment in the conversation */
export interface Written {
  body?: string | null;
  userId?: string | null;
  dateAdded: string;
}
export type NameOf = (userId?: string | null) => string | null;

const plain = (s: string) => s.replace(/[’‘`´]/g, "'").replace(/\s+/g, " ").trim();

// ---------------------------------------------------------------------------
// Closing reasons

/** Why a card was closed, as the founders agreed on December 25, 2026. Kilo's own list is to have the same. */
export const REASONS = {
  hours: "Our hours don't fit",
  price: "Price",
  distance: "Too far",
  other_gym: "Chose another gym",
  bigger_gym: "Waiting for the bigger gym",
  not_now: "Not right now",
  not_a_lead: "Not a real lead",
  none_given: "No reason given",
} as const;
export type Reason = keyof typeof REASONS;
/** Whoever stopped for one of these is worth another try later, so there should be a task with a day on them */
export const TRY_LATER: Reason[] = ["bigger_gym", "not_now"];

const SAYS: [Reason, RegExp][] = [
  ["hours", /^(our )?(hours|schedule|times) (do ?n[o']?t|doesn'?t|does not|do not) (fit|work)\b/i],
  ["price", /^(the )?(price|cost|too expensive)(?= *([.,:;(\-–—]|$))/i],
  ["distance", /^too far( away)?\b/i],
  ["other_gym", /^(chose|joined|picked|went (to|with)) (another|a different|other) gym\b/i],
  ["bigger_gym", /^waiting (for|on) (the|our|a) (bigger|new) (gym|space|location)\b/i],
  ["not_now", /^not (right )?now\b/i],
  ["not_a_lead", /^not (a )?(real )?lead\b(?! yet)/i],
  ["none_given", /^no reason( given)?(?= *([.,:;(\-–—]|$))/i],
];
const SAID_BY = /^\s*(\p{L}[\p{L}'’. -]{0,38}):\s+/u;
/** The closing reason some words begin with: Kilo's name for it, or a note ("Price. Found it too much for twice a week") */
export function reasonIn(given: string | null | undefined): Reason | null {
  const first = (text: string) => SAYS.find(([, says]) => says.test(text.replace(/^clos(ed|ing)\b( reason)?[\s:,-]*/i, "")))?.[0];
  const text = plain(given ?? "");
  return first(text) ?? first(text.replace(SAID_BY, "")) ?? null; // "Price: too much for her", and "Dana: Price. Too much for her"
}

const CLOSED = /^(lost|abandoned)$/i;
const DAY_MS = 24 * 3600 * 1000;
export interface Closing {
  at: string | null;
  /** In our words when it is one of ours, else as Kilo has it. Null when nobody gave one. */
  reason: string | null;
}
/** How a card was closed, or null when it is open or won. The reason is the one picked in Kilo, else the one a note of that day or later begins with. */
export function closingOf(card: { status: string | null; closedAt?: string | null; reason?: string | null } | null, notes: NoteMark[]): Closing | null {
  if (!card || !CLOSED.test(card.status ?? "")) return null;
  const at = card.closedAt ? new Date(card.closedAt).toISOString() : null;
  const written = notes.filter((n) => n.reason && (!at || Date.parse(n.at) > Date.parse(at) - DAY_MS)).at(-1)?.reason;
  const picked = reasonIn(card.reason);
  return { at, reason: picked ? REASONS[picked] : (card.reason?.trim() || null) ?? (written ? REASONS[written] : null) };
}

// ---------------------------------------------------------------------------
// Notes

/** What an assistant puts under a note it saves (mcp/changes/lead-note.ts): who said it stands in front */
export const savedThrough = (assistant: string) => `(saved through ${assistant.charAt(0).toUpperCase()}${assistant.slice(1)})`;
const SAVED_THROUGH = /\(saved through \p{L}+\)\s*$/iu;

/**
 * Not somebody telling the next one about a lead: what the franchisor's Kilo sends over with it, and what a
 * card is put in or tidied with.
 */
const NOT_A_NOTE = [/^(transferred|sent over) from\b/i, /costa mesa contact id:|\bcm convo:/i, /^(status review|added manually)\b/i];
/**
 * How the notes began that were put in by the hundred when our Kilo was set up in October and November 2026.
 * Only then: since the founders' process started, "Sold her on three times a week" is somebody's note.
 */
const PUT_IN = [
  /^(imported from|correction|supplement|addendum|stage corrected|waiver completed|instagram lead|lead originally|former member resold|membership started|sold )\b/i,
  /\badded from gymmaster\b|\blogged at\b|\bdeep read\b|\bper \p{L}+('s)? (request|direction)\b|\p{L}+'s (request|direction)\b/iu,
];

/** Somebody's own note: with words in it, and written with a login. Whose it is may not be known any more: a login is taken away when someone leaves, and their notes stay. */
export function isNote({ body, userId, dateAdded }: Written): boolean {
  const text = plain(ownWords(body));
  if (!/\p{L}{2}/u.test(text)) return false;
  return SAVED_THROUGH.test(text) || (!!userId && ![...NOT_A_NOTE, ...(ptDay(dateAdded) < AGREED ? PUT_IN : [])].some((r) => r.test(text)));
}
/** What they said, without who said it and how it got there: both are told beside it */
const said = (text: string) => (SAVED_THROUGH.test(text) ? text.replace(SAVED_THROUGH, "").replace(SAID_BY, "").trim() : text);
/** Who it is from: the one who said it, when an assistant saved it for them */
const writer = (text: string, by: string | null) => (SAVED_THROUGH.test(text) ? (SAID_BY.exec(text)?.[1]?.trim() ?? by) : by);

/** When it is to be: "next month", "on Friday", "tomorrow", "in January", "once the new room is open" */
const WHEN = "(?:(?:by|on|in|at|again|once|when|next|later|tomorrow|this)\\b|(?:mon|tues?|wed(?:nes)?|thurs?|fri|sat(?:ur)?|sun)(?:day)?\\b|(?:jan|feb|mar|apr|may|june?|july?|aug|sep|oct|nov|dec)[a-z]*\\b)";
/** Something is still to be done. "Trial follow-up", "called to follow up" and "called back" are done, so they aren't in it. */
const PROMISES = new RegExp(
  [
    `\\bf(?:ollow)?[ /-]?up(?: (?:call|text))?(?: with [\\p{L}']+)? ${WHEN}(?![^.;]*\\bno (?:answer|response|reply)\\b)`,
    "\\bfollow[ -]?up: (?!(?:spoke|talked|called|texted|emailed|left|tried|sent|came|said|asked|no|not|did|was|he|she|they)\\b)",
    "(?:\\b(?:will|please|(?:have|has|needs?|want(?:s|ed)?(?: me| us)?) to)|'ll) (?:also )?(?:follow[ -]?up|call|text|reach out|check (?:back|in))\\b",
    "\\bcall(?:ing)? (?:her |him |them |you )?back\\b",
    "\\bcall (?:her|him|them|again)\\b",
    "\\bcheck (?:back|in with)\\b",
    `\\b(?:reach out|get back|circle back|touch base|try)(?: (?:to|with))?(?: [\\p{L}']+)? ${WHEN}`,
    "\\b(?:next|end of the|end of this) (?:week|month|year)\\b",
    "\\bafter (?:the )?(?:holidays?|new years?|christmas|thanksgiving)\\b",
  ].join("|"),
  "iu",
);
/** What was tried, could be done, or isn't to be done: "tried to call her", "was able to call him", "please don't call again" */
const DONE_OR_NOT_TO_BE =
  /\b(?:tried|trying|attempted|able|unable|managed|no need|not|never|don'?t|stop)(?: (?:to|us|me))* (?:call(?:ing)?|text(?:ing)?|follow(?:ing)?[ -]?up|reach(?:ing)? out|get back|check(?:ing)? (?:in|back))\b(?: (?:her|him|them|back|again|out|to|with))*/gi;
export const promises = (text: string) => PROMISES.test(plain(text).replace(DONE_OR_NOT_TO_BE, " - "));

/** What is kept of a note, or null when it isn't one */
export function markOf(w: Written, nameOf: NameOf): NoteMark | null {
  if (!isNote(w)) return null;
  const text = ownWords(w.body);
  const by = nameOf(w.userId);
  const reason = reasonIn(text);
  return { at: new Date(w.dateAdded).toISOString(), by: writer(text, by), ...(promises(text) && { promises: true }), ...(reason && { reason }) };
}

/** The same thing written on the tab and as a comment, one pasted from the other, is this close together */
const SAME_NOTE_MS = 45 * 60_000;
/** Both places as one list, oldest first, what is in both once */
function once<T extends { at: string }>(tab: T[], comments: T[], same: (a: T, b: T) => boolean, join: (a: T, b: T) => T): T[] {
  const left = [...comments];
  const all = tab.map((note) => {
    const near = left.filter((c) => same(note, c)).sort((a, b) => apart(a, note) - apart(b, note))[0];
    if (!near) return note;
    left.splice(left.indexOf(near), 1);
    return join(note, near);
  });
  return [...all, ...left].sort((a, b) => a.at.localeCompare(b.at));
}
const apart = (a: { at: string }, b: { at: string }) => Math.abs(Date.parse(a.at) - Date.parse(b.at));
const earlier = (a: string, b: string) => (a < b ? a : b);

/** Every note kept with a lead. Without their words, two in both places this close together count as one. */
export const marksOf = (tab: NoteMark[], comments: NoteMark[]): NoteMark[] =>
  once(tab, comments, (a, b) => apart(a, b) <= SAME_NOTE_MS, (a, b) => ({ ...a, ...b, at: earlier(a.at, b.at), by: a.by ?? b.by }));

const wordsOf = (text: string) => new Set(plain(text).toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);
const A_FEW = 4; // words: that few are easily in another note as well, so then all of them have to be the same
/** Mostly the same words: one is a copy of the other, maybe with a line added */
function alike(a: string, b: string): boolean {
  const [x, y] = [wordsOf(a), wordsOf(b)];
  const shared = [...x].filter((w) => y.has(w)).length;
  const fewest = Math.min(x.size, y.size);
  return fewest < A_FEW ? shared === Math.max(x.size, y.size) : shared >= 0.7 * fewest;
}
/** The notes with their words, oldest first, the copied ones too. In both places: the longer one. */
export function notesFrom(tab: Written[], comments: Written[], nameOf: NameOf): Note[] {
  const read = (all: Written[]) =>
    all.flatMap((w): Note[] => {
      const text = ownWords(w.body);
      const by = nameOf(w.userId);
      return /\p{L}{2}/u.test(text) ? [{ at: new Date(w.dateAdded).toISOString(), by: writer(text, by), text: said(text), ...(!isNote(w) && { copied: true as const }) }] : [];
    });
  return once(read(tab), read(comments), (a, b) => apart(a, b) <= DAY_MS && alike(a.text, b.text), (a, b) => ({ ...(b.text.length > a.text.length ? b : a), at: earlier(a.at, b.at) }));
}
