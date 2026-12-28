/**
 * What the shifts before this one say about today's list: who was handed over, who was put off to this day,
 * and who isn't to be called yet. No network; tests in shift.test.ts.
 */

import type { HalfDay } from "../sales-process/half-days";
import type { About, Candidate, Item } from "./types";
import { ptDay } from "../kilo-leads-core";
import { halfOf, isBefore, isSame } from "../sales-process/half-days";
import { TO_CALL } from "../sales-process/call-list";
import { backWords, isNameless, onBoard, withTold } from "./list";
import { leftOver } from "./talk";
import { restsUntil } from "./tell";
import { dayBefore } from "./times";
import { isMember, keyOf } from "./types";

export interface Past extends HalfDay {
  items: Item[];
}
export interface People {
  candidates: Candidate[];
  /** Leads who joined, opted out, aren't leads or whose card was marked Abandoned or Lost: nobody calls them back */
  gone: Set<string>;
  /** When each lead last wrote or rang */
  theirLast: Map<string, number>;
  /** When we called each lead, as Kilo has it */
  calls?: Map<string, number[]>;
}

/** One call to a member covers everything about them */
const who = (x: Pick<Candidate, "kind" | "ref">) => (isMember(x.kind) ? `member:${x.ref}` : keyOf(x));
/** Something that happened after we last dealt with them: then they are on the list whatever was said before. A card put where a person is asked for is such a thing; from Day 1 to Day 2 it moves by itself. */
const newSince = ({ ref, about }: Candidate, since: number, theirLast: Map<string, number>) =>
  (theirLast.get(ref) ?? 0) > since || (!!about.visit && Date.parse(about.visit.at) > since) || (!!about.movedAt && !isDayCard(about) && Date.parse(about.movedAt) > since);
const isDayCard = ({ spot = "" }: About) => TO_CALL.includes(spot);
const isTry = (i: Item) => i.outcome === "no_answer" || i.outcome === "voicemail";
/** Calls nobody picked up that somebody told us about and Kilo doesn't have: made from their own phone */
function toldCalls(past: (HalfDay & { items: Item[] })[], calls: People["calls"]): Map<string, number[]> {
  const found = new Map<string, number[]>();
  for (const shift of past)
    for (const i of shift.items) {
      if (i.kind !== "lead" || !i.doneAt || i.about.call || !isTry(i)) continue;
      if (calls?.get(i.ref)?.some((at) => isSame(halfOf(at), shift))) continue; // it is that call
      found.set(i.ref, [...(found.get(i.ref) ?? []), i.doneAt]);
    }
  return found;
}
/** "we said we would call yesterday" */
const promised = ({ last, due }: NonNullable<About["promise"]>, today: string) => (last === "visit" ? `was coming ${dayBefore(due, today)}, and Kilo doesn't show whether they did` : `we said we would call ${dayBefore(due, today)}`);
/** Somebody we promised to call goes before these */
const CAN_FOLLOW = ["not_reached", "starred", "task"];

export function remember(past: Past[], today: HalfDay, people: People): { candidates: Candidate[]; carried: Set<string> } {
  const latest = new Map<string, { item: Item; day: string }>();
  // Whoever is still open there was left at the end, also when nobody looked at that shift again
  for (const shift of past.filter((p) => isBefore(p, today)).sort((a, b) => (isBefore(a, b) ? -1 : 1))) for (const item of shift.items) if (item.status !== "pile") latest.set(who(item), { item: leftOver(item), day: shift.day });

  const told = toldCalls(past.filter((p) => isBefore(p, today)), people.calls);
  const carried = new Set<string>();
  const back: Candidate[] = [];
  const isDue = (until: string | null | undefined) => typeof until === "string" && until <= today.day;
  // A name the caller found out before Kilo has it
  const knownAs = (c: Candidate): Candidate => {
    const name = c.kind === "lead" && isNameless(c.name) ? latest.get(who(c))?.item.name : undefined;
    return name && !isNameless(name) ? { ...c, name } : c;
  };
  const candidates = people.candidates.map((c) => withTold(knownAs(c), c.kind === "lead" ? (told.get(c.ref) ?? []) : [], today)).filter((c) => {
    const last = latest.get(who(c));
    if (!last) return true;
    const { item, day } = last;
    // Called from somebody's own phone this morning: once a day is enough, but for Day 1 to 3, and whoever came in and is to be called about it today
    const { spot, visit } = c.about;
    const isOnceADay = onBoard(c.about) && !isDayCard(c.about);
    const isTold = item.status === "done" && ((told.has(c.ref) && isTry(item)) || (isOnceADay && item.outcome === "texted")); // for these a text will do as well
    if (day === today.day && isTold && (isOnceADay || spot === "not_reached" || (spot === "visit" && visit?.result !== "came")) && !newSince(c, item.doneAt ?? 0, people.theirLast)) return false;
    const until = restsUntil(item, day);
    if (item.status === "handed_over" || (item.status === "tomorrow" && isDue(until))) carried.add(keyOf(c));
    if (until === undefined || isDue(until)) return true;
    return c.kind === "lead" && item.doneAt !== null && newSince(c, item.doneAt, people.theirLast);
  });

  for (const { item, day } of latest.values()) {
    if (item.kind !== "lead" || people.gone.has(item.ref)) continue;
    // Promised a call, and the last shift didn't get to it: nobody else has them
    const left = item.status === "handed_over" ? item.about.promise : undefined;
    if (!left && (item.status !== "done" || !isDue(restsUntil(item, day)))) continue;
    const at = candidates.findIndex((c) => keyOf(c) === keyOf(item));
    const isOn = at >= 0 && onBoard(candidates[at]!.about);
    const isNewer = item.doneAt !== null && ((people.theirLast.get(item.ref) ?? 0) > item.doneAt || (isOn && Date.parse(candidates[at]!.about.visit?.at ?? "") > item.doneAt));
    if (at >= 0 && (isOn ? isNewer : !CAN_FOLLOW.includes(candidates[at]!.about.spot ?? ""))) continue; // there is something newer to call about
    const promise = left ?? { last: item.outcome!, on: day, due: item.outcome === "visit" ? ptDay(item.visitAt!) : (item.backOn ?? today.day) };
    // Somebody on the board stays in their column, and is called about what we said
    if (isOn) {
      const c = candidates[at]!;
      const { why, section: _, ...words } = backWords(promise, c.about.noNumber, today.day);
      candidates[at] = { ...c, why, about: { ...c.about, ...words, promise, detail: [c.about.detail, promised(promise, today.day)].filter(Boolean).join(", "), ...(item.said && { facts: `last time: ${item.said}` }) } };
      continue;
    }
    const known = at >= 0 ? candidates.splice(at, 1)[0]! : item;
    const { why, ...words } = backWords(promise, item.about.noNumber, today.day);
    const about: About = {
      ...known.about,
      ...words,
      spot: "callback",
      promise,
      detail: promised(promise, today.day),
      // Only the calls since the promise: the ones before it were answered
      tries: (item.about.promise ? (item.about.tries ?? 0) : 0) + (isTry(item) ? 1 : 0),
      ...(item.said && { facts: `last time: ${item.said}` }),
    };
    for (const old of ["call", "textedAt", "later", "asked", "arrived", "carried"] as const) delete about[old];
    back.push({ kind: "lead", ref: item.ref, name: known.name, why, cantWait: true, about });
    if (left) carried.add(keyOf(item));
  }
  const from = candidates.findIndex((c) => c.kind !== "lead" || CAN_FOLLOW.includes(c.about.spot ?? ""));
  candidates.splice(from < 0 ? candidates.length : from, 0, ...back);
  return { candidates, carried };
}
