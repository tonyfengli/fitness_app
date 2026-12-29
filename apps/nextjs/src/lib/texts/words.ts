/**
 * The words of a text. What stands in braces is filled in for each person, the rest goes out exactly as
 * given. Nobody ever gets a text with a blank in it: a blank we don't know stops the whole text, and
 * someone it can't be filled in for is left out and named. No network; tests in words.test.ts.
 */

import { ptTime, TZ } from "../kilo-leads-core";

/** What can be filled in, and what it is called when someone doesn't have it */
export const BLANKS = {
  first_name: "no first name in Kilo that can go in a text",
  appointment_day: "no appointment coming up",
  appointment_time: "no appointment coming up",
  plan: "no plan on file",
  owner_first_name: "nobody in Kilo has them",
} as const;
export type Blank = keyof typeof BLANKS;
export type Filled = Record<Blank, string | null>;

/** {first_name}, and the way Kilo's own snippets write it: {{contact.first_name}} */
const BRACES = /\{\{?\s*(?:contact\.)?([^{}]*?)\s*\}?\}/g;
/** What people type for something to fill in later: [Day], <name>, (name), __, %name%, $name */
const LEFTOVER = /\[[^[\]]{0,300}\]|<[^<>]{1,300}>|\((?:first |last |full |your |their )?(?:name|day|date|time)\)|(?<!\w)_{2,}(?!\w)|_{3,}|%[a-z_]+%|\$(?:first|last|full|name|day|date|time|plan)\w*|[{}]/gi;
/** "XX:XX", "TBD". Not "xx": those are kisses. */
const SHOUTED = /\bX{2,}\b|\bTBD\b/g;

const isBlank = (name: string): name is Blank => Object.hasOwn(BLANKS, name);
const nameIn = (inside: string) => inside.toLowerCase().replace(/\s+/g, "_");

/** The blanks a text has: those we can fill in, and those nobody filled in */
export function blanksIn(text: string): { known: Blank[]; unknown: string[] } {
  const known = new Set<Blank>();
  const unknown: string[] = [];
  const rest = text.replace(BRACES, (all: string, inside: string) => {
    const name = nameIn(inside);
    if (isBlank(name)) known.add(name);
    else unknown.push(all);
    return " ";
  });
  return { known: [...known], unknown: [...unknown, ...(rest.match(LEFTOVER) ?? []), ...(rest.match(SHOUTED) ?? [])] };
}

/** The words as one person gets them, or what they are missing */
export function fillIn(text: string, person: Filled): { words: string } | { missing: string } {
  const without = blanksIn(text).known.find((name) => !person[name]?.trim());
  if (without) return { missing: BLANKS[without] };
  return { words: text.replace(BRACES, (_, inside: string) => person[nameIn(inside) as Blank] ?? "") };
}

const dayFmt = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "long", month: "long", day: "numeric" });
/** "Monday, January 4" */
export const dayInWords = (at: string | number) => dayFmt.format(new Date(at));
/** "5 PM", "5:30 PM" */
export const timeInWords = (at: string | number) => ptTime(at).replace(":00", "").replace(/\s/g, " ");

const capital = (word: string) => word.replace(/(^|[-'’.])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase());
/** A name as people write it. Many are typed in lower case or in capitals; anything else stays as typed ("DeShawn", "JP"). */
export const properName = (name: string) =>
  name
    .split(/\s+/)
    .map((w) => (w === w.toLowerCase() || (w === w.toUpperCase() && w.length > 2) ? capital(w.toLowerCase()) : w))
    .join(" ");
/** A name in the letters used here, accents included. Not a handle with digits in it, nor a name in decorated letters. */
const A_NAME = /^[a-z\u00C0-\u024F\u1E00-\u1EFF]+(?:['’-][a-z\u00C0-\u024F\u1E00-\u1EFF]+)*$|^(?:[a-z]\.)+$/i;
/** What stands around a name and isn't part of it: the emoji the team marks people with, quotes, brackets */
const AROUND = /^[^\p{L}\p{N}_$@#]+|[^\p{L}\p{N}_$@#.]+$/gu;
/** What stands under first name and is nobody's: "DO NOT TEXT", "Mr", "Mom", "New lead" */
const NO_NAME = /^(no name|unknown|test|na|do not|mr|mrs|ms|dr|miss|mom|dad|mother|father|the|new|lead|guest|client|member)\b/i;
const wordsOf = (name?: string | null) => (name ?? "").normalize("NFKC").split(/\s+/).map((w) => w.replace(AROUND, "")).filter(Boolean);
/**
 * What to call someone, or null when Kilo has no name for them that can go in a text. Only the first word: what
 * else stands under first name is mostly a last name. When only an emoji does, the whole name is under last name.
 */
export function firstNameOf({ first, last }: { first?: string | null; last?: string | null }): string | null {
  const [firsts, lasts] = [wordsOf(first), wordsOf(last)];
  const name = firsts[0] ?? (lasts.length > 1 ? lasts[0] : null) ?? "";
  return A_NAME.test(name) && !NO_NAME.test([...firsts, ...lasts].join(" ")) ? properName(name) : null;
}

/** A name to compare with: no capitals, accents, emoji or punctuation */
export const plainName = (name: string) => name.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** No name at all, or one word that isn't one: "quinn_fit" */
export const isHandle = (name: string) => {
  const [word = "", ...more] = wordsOf(name);
  return !more.length && !A_NAME.test(word);
};
/**
 * Whether two names can be one person's who is in Kilo twice: one of them says less than the other ("Ben", "Ben
 * Naylor", "bennaylor"), or is only a handle. A mother and her child on one phone have two names.
 */
export function isSameName(one: string, other: string): boolean {
  if (isHandle(one) || isHandle(other)) return true;
  const [short = [], long = []] = [one, other].map((name) => plainName(name).split(" ")).sort((a, b) => a.length - b.length);
  const [first = ""] = short;
  return (first === long[0] && short.every((w) => long.includes(w))) || (short.length === 1 && long.length > 1 && first.startsWith(long.join("")));
}
