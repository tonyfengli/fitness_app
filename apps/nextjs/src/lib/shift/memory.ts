/**
 * What the shifts before this one say about today's list: who was handed over, who was put off to this day,
 * and who isn't to be called yet. No network; tests in shift.test.ts.
 */

import type { HalfDay } from "../sales-process/half-days";
import type { Candidate, Item } from "./types";
import { ptDay } from "../kilo-leads-core";
import { isBefore } from "../sales-process/half-days";
import { isNameless, wordAndDay } from "./list";
import { leftOver } from "./talk";
import { restsUntil } from "./tell";
import { dayBefore, dayNumber, nextDay } from "./times";
import { isMember, keyOf } from "./types";

export interface Past extends HalfDay {
  items: Item[];
}
export interface People {
  candidates: Candidate[];
  /** Leads who joined, opted out or aren't leads: nobody calls them back */
  gone: Set<string>;
  /** When each lead last wrote or rang */
  theirLast: Map<string, number>;
}

/** One call to a member covers everything about them */
const who = (x: Pick<Candidate, "kind" | "ref">) => (isMember(x.kind) ? `member:${x.ref}` : keyOf(x));
/** Something that happened after we last dealt with them: then they are on the list whatever was said before */
const newSince = (c: Candidate, since: number, theirLast: Map<string, number>) => (theirLast.get(c.ref) ?? 0) > since || (!!c.about.visit && Date.parse(c.about.visit.at) > since);
/** Somebody we promised to call goes before these */
const CAN_FOLLOW = ["not_reached", "starred", "task"];

export function remember(past: Past[], today: HalfDay, people: People): { candidates: Candidate[]; carried: Set<string> } {
  const latest = new Map<string, { item: Item; day: string }>();
  // Whoever is still open there was left at the end, also when nobody looked at that shift again
  for (const shift of past.filter((p) => isBefore(p, today)).sort((a, b) => (isBefore(a, b) ? -1 : 1))) for (const item of shift.items) if (item.status !== "pile") latest.set(who(item), { item: leftOver(item), day: shift.day });

  const carried = new Set<string>();
  const back: Candidate[] = [];
  const isDue = (until: string | null | undefined) => typeof until === "string" && until <= today.day;
  // A name the caller found out before Kilo has it
  const knownAs = (c: Candidate): Candidate => {
    const name = c.kind === "lead" && isNameless(c.name) ? latest.get(who(c))?.item.name : undefined;
    return name && !isNameless(name) ? { ...c, name } : c;
  };
  const candidates = people.candidates.map(knownAs).filter((c) => {
    const last = latest.get(who(c));
    if (!last) return true;
    const { item, day } = last;
    const until = restsUntil(item, day);
    if (item.status === "handed_over" || (item.status === "tomorrow" && isDue(until))) carried.add(keyOf(c));
    if (until === undefined || isDue(until)) return true;
    return c.kind === "lead" && item.doneAt !== null && newSince(c, item.doneAt, people.theirLast);
  });

  for (const { item, day } of latest.values()) {
    if (item.kind !== "lead" || item.status !== "done" || !isDue(restsUntil(item, day)) || people.gone.has(item.ref)) continue;
    const at = candidates.findIndex((c) => keyOf(c) === keyOf(item));
    if (at >= 0 && !CAN_FOLLOW.includes(candidates[at]!.about.spot ?? "")) continue; // there is something newer to call about
    const when = item.outcome === "visit" ? ptDay(item.visitAt!) : item.backOn!;
    const why = item.outcome === "visit" ? wordAndDay("maybe visited", dayNumber(nextDay(when), today.day)) : wordAndDay("call back", dayNumber(when, today.day));
    const detail = item.outcome === "visit" ? `was coming ${dayBefore(when, today.day)}, and Kilo doesn't show whether they did` : `we said we would call ${dayBefore(when, today.day)}`;
    const known = at >= 0 ? candidates.splice(at, 1)[0]! : item;
    back.push({ kind: "lead", ref: item.ref, name: known.name, why, cantWait: true, about: { ...known.about, spot: "callback", detail, fact: item.outcome === "visit" ? `was coming ${dayBefore(when, today.day)}` : detail, call: undefined, textedAt: undefined, later: undefined, arrived: undefined, carried: undefined, ...(item.said && { facts: `last time: ${item.said}` }) } });
  }
  const from = candidates.findIndex((c) => c.kind !== "lead" || CAN_FOLLOW.includes(c.about.spot ?? ""));
  candidates.splice(from < 0 ? candidates.length : from, 0, ...back);
  return { candidates, carried };
}
