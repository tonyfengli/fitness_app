/** How a send went, in words, as far as it is known now: whoever didn't get it is named, and nothing counts as arrived until Kilo says so. */

import type { TextRow } from "./store";
import { contactUrl } from "../kilo";
import { ptStamp } from "../kilo-leads-core";
import { GYM_NUMBER, GYM_NUMBER_SAID } from "./kilo-text";
import { otherNumber } from "./send";
import { DOUBT_MS, isFinal, isLost, mayHaveGone } from "./store";

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
/** The one there is, or undefined when there are none or several */
export const single = <T>(list: T[]): T | undefined => (list.length === 1 ? list[0] : undefined);

export interface LeftOut {
  name: string;
  why: string;
}
/** "- they texted STOP: Robin Vale, Alex Moss" */
export function byWhy(people: LeftOut[]): string[] {
  const reasons = new Map<string, string[]>();
  for (const { name, why } of people) reasons.set(why, [...(reasons.get(why) ?? []), name]);
  return [...reasons].map(([why, names]) => `- ${why}: ${names.join(", ")}`);
}

type How = "going" | "arrived" | "on the way" | "lost" | "failed" | "never" | "unsure";
/** How one text went, as far as anybody knows */
function howOf(r: TextRow, now: Date): How {
  if (r.state === "sent") return isLost(r.delivery) ? "lost" : isFinal(r.delivery) ? "arrived" : "on the way";
  if (r.state === "waiting") return mayHaveGone(r, now.getTime()) ? "going" : "never";
  if (r.state === "sending") return now.getTime() - r.startedAt.getTime() < DOUBT_MS ? "going" : "unsure";
  return r.state === "failed" ? "failed" : r.state === "skipped" ? "never" : "unsure";
}
const CUT_OFF = "it was cut off before them";
/** What Kilo's automations do with a card shows within a minute or two */
const CARD_KNOWN_MS = 3 * 60_000;

export function report(rows: TextRow[], now: Date): string {
  const is = (...hows: How[]) => rows.filter((r) => hows.includes(howOf(r, now)));
  const names = (list: TextRow[]) => list.map((r) => r.name).join(", ");
  const reasons = (list: TextRow[], otherwise: string) => byWhy(list.map((r) => ({ name: r.name, why: r.why ?? otherwise })));

  const [sent, onTheWay, lost, going] = [is("arrived", "on the way", "lost"), is("on the way"), is("lost"), is("going")];
  const [failed, never, unsure] = [is("failed"), is("never"), is("unsure")];
  const moved = rows.filter((r) => r.cardMovedTo);
  const cards = sent.filter((r) => r.card);
  const other = sent.find((r) => r.leftFrom && r.leftFrom !== GYM_NUMBER)?.leftFrom;
  const times = rows.map((r) => r.startedAt.getTime());
  const one = single(rows);

  const lines: string[] = [];
  if (sent.length) {
    const whom = one ? one.name : `${sent.length} of ${plural(rows.length, "person", "people")}`;
    const arrived = !one ? `Arrived: ${is("arrived").length}.` : lost.length ? `It did NOT arrive (Kilo says: ${one.delivery}).` : onTheWay.length ? "Kilo hasn't said yet whether it arrived." : "It arrived.";
    lines.push(`Sent to ${whom}${sent.every((r) => r.leftFrom === GYM_NUMBER) ? ` from ${GYM_NUMBER_SAID}` : ""}, ${ptStamp(Math.min(...times))}. ${arrived}`);
  } else if (!unsure.length && !rows.some((r) => r.state === "sending")) lines.push(`Nothing has gone out${going.length ? " yet" : ""}.`);
  if (going.length) lines.push(`Still going out: ${going.length}${sent.length ? " more" : ""}. Ask text_replies in a minute or two how it went.`);
  if (!one && onTheWay.length) lines.push(`On the way, Kilo hasn't said yet whether it arrived: ${names(onTheWay)}`);
  if (!one && lost.length) lines.push(`Did NOT arrive: ${names(lost)}`);
  if (failed.length) lines.push("Didn't go out:", ...reasons(failed, "no reason given"));
  if (never.length) lines.push(`Not sent to ${never.length} because it was stopped:`, ...reasons(never, CUT_OFF));
  if (unsure.length) lines.push(`May or may not have gone out: ${names(unsure)}. Look in Kilo before you send it again.`);
  if (other) lines.push(`Careful: ${otherNumber(other)}. Tell Tony.`);
  if (moved.length) lines.push(`KILO MOVED ${moved.length === 1 ? "A CARD" : `${moved.length} CARDS`}, and its own texts may start there. Say so:`, ...moved.map((r) => `- ${r.name}: "${r.card}" → "${r.cardMovedTo}"`));
  else if (cards.length && !going.length) {
    const isKnown = cards.every((r) => r.cardCheckedAt);
    const isLate = now.getTime() - Math.max(...times) > CARD_KNOWN_MS;
    // It was looked at right after the text: by now somebody may have moved it
    const stayed = one ? (isLate ? `Right after it, their card was still in "${one.card}".` : `Their card is still in "${one.card}".`) : isLate ? "No card moved right after it." : "No card moved.";
    lines.push(isKnown ? stayed : `Whether Kilo moved ${one ? "their card" : "a card"} isn't known${isLate ? ". Look at the board" : " yet"}.`);
  }
  if (one?.messageId) lines.push(`${contactUrl(one.kiloId)} (Kilo's id of the text: ${one.messageId})`);
  return lines.join("\n");
}

/** Who an earlier send didn't get to, and why. Only somebody's last try counts: whoever got the same words after all isn't in it. */
export function wentWithout(earlier: TextRow[], all: TextRow[], now: Date): string[] {
  const isLast = (r: TextRow) => !all.some((o) => o.kiloId === r.kiloId && o.wordsHash === r.wordsHash && o.startedAt > r.startedAt);
  const whyNot = (r: TextRow): string | null => {
    const how = howOf(r, now);
    if (how === "lost") return `it did NOT arrive (Kilo says: ${r.delivery})`;
    if (how === "failed" || how === "never") return r.why ?? (how === "never" ? CUT_OFF : "it didn't go out");
    return how === "unsure" ? "it may or may not have gone out" : null;
  };
  return [...new Set(earlier.map((r) => r.send))].flatMap((send) => {
    const rows = earlier.filter((r) => r.send === send);
    const without = rows.filter(isLast).flatMap((r): LeftOut[] => {
      const why = whyNot(r);
      return why ? [{ name: r.name, why }] : [];
    });
    if (!without.length) return [];
    return [`Who an earlier text didn't get to, or may not have (${ptStamp(Math.min(...rows.map((r) => r.startedAt.getTime())))}, ${plural(rows.length, "person", "people")}):`, ...byWhy(without)];
  });
}
