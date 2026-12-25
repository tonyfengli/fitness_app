/**
 * One lead on one short page, written by code: what happened, then only the words people wrote. No
 * network; tests in record.test.ts. A page is what an assistant reads instead of the whole log, which is
 * mostly automatic texts (about twenty times as long).
 */

import type { KiloMessage } from "../kilo-leads-core";
import type { LeadRow, Reading } from "./store";
import { channelName, kindOf, ptDate, ptDay, snippet } from "../kilo-leads-core";
import { answered, byHand, leftVoicemail } from "./facts";
import { leftOutBecause, logOf, NO_OWNER, STOPS, stopOf } from "./funnel";

const WORDS = 400; // of one message
const QUESTION = 140; // of the automatic text a lead answered: its end, where the question is
const PAGE = 5000; // characters of messages on one page; the middle of a longer conversation is left out
const OPENING = 1200; // of those, for how it began

/** What a page is called when it is answered: the lead, and how far their messages were read */
export const pageCode = (leadId: string, readUpTo: Date) => `${leadId.slice(0, 8)}-${Math.ceil(readUpTo.getTime() / 1000).toString(36)}`;
export function readCode(code: string): { lead: string; readUpTo: Date } | null {
  const m = /^\s*([0-9a-f]{8})-([0-9a-z]{6,7})\s*$/i.exec(code);
  return m ? { lead: m[1]!.toLowerCase(), readUpTo: new Date(parseInt(m[2]!, 36) * 1000) } : null;
}

const EMAIL = /[\w.+-]+@[\w-]+\.[\w.-]+/g;
/** Someone's own words on one line: without the mail they replied to, phone numbers or addresses */
export function ownWords(body: string | null | undefined): string {
  const text = (body ?? "")
    .replace(/<(style|script)[^>]*>[\s\S]*?<\/\1>/gi, " ")
    .replace(/<blockquote[\s\S]*$/i, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .split(/\bOn (?=[^\n]{0,80}\d)[^\n]{5,90} wrote:/)[0]! // a mail program puts the date in it
    .split("\n")
    .filter((line) => !line.trim().startsWith(">"))
    .join("\n");
  return snippet(text.replace(EMAIL, "[email]"), 100_000);
}
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const minutes = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`);

/** What was said, in order, as short lines; and the last moment any of it was written */
export function conversation(messages: KiloMessage[], nameOf: (userId?: string | null) => string | null): { lines: { day: string; text: string }[]; lastAt: Date | null } {
  const entries = [...new Map(messages.map((m) => [m.id, m])).values()].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
  const lines: { day: string; text: string }[] = [];
  let lastAt: Date | null = null;
  let automatic: KiloMessage | null = null;
  const add = (m: KiloMessage, text: string) => lines.push({ day: ptDay(m.dateAdded), text });

  for (const m of entries) {
    const kind = kindOf(m);
    if (!kind) continue;
    const staff = nameOf(m.userId) ?? "us";
    if (kind === "call") {
      const seconds = m.meta?.call?.duration ?? 0;
      const spoke = answered(m);
      if (m.direction === "inbound") add(m, spoke ? `they called, talked ${minutes(seconds)}` : leftVoicemail(m) ? "they called and left a voicemail" : "they called, no answer");
      else if (byHand(m)) add(m, `${staff} called${spoke ? `, talked ${minutes(seconds)}` : ", no answer"}`);
      continue;
    }
    const words = ownWords(m.body);
    if (kind === "note") {
      // Read up to here even when nothing is left of it, or the page would be handed out again and again
      if (m.body?.trim()) lastAt = new Date(m.dateAdded);
      if (words) add(m, `note by ${staff}: ${cut(words, WORDS)}`);
    } else if (m.direction === "inbound") {
      const asked = automatic ? ownWords(automatic.body) : "";
      if (asked && automatic) add(automatic, `(automatic) ${asked.length > QUESTION ? `…${asked.slice(-QUESTION).replace(/^\S*\s+/, "")}` : asked}`);
      add(m, `them: ${cut(words, WORDS) || `(a ${channelName(m.messageType)} without words)`}`);
      automatic = null;
      lastAt = new Date(m.dateAdded);
    } else if (byHand(m)) {
      if (words) add(m, `${staff}: ${cut(words, WORDS)}`);
      automatic = null;
      lastAt = new Date(m.dateAdded);
    } else automatic = m;
  }
  return { lines, lastAt };
}

/** Lines with their day in front, once a day. A long conversation keeps its beginning and its end. */
function written(lines: { day: string; text: string }[]): string[] {
  const size = (l: { text: string }) => l.text.length + 1;
  let keep = lines;
  let gap = -1;
  if (lines.reduce((n, l) => n + size(l), 0) > PAGE) {
    let from = 0;
    for (let used = 0; from < lines.length && used + size(lines[from]!) <= OPENING; from++) used += size(lines[from]!);
    let to = lines.length;
    for (let used = 0; to > from && used + size(lines[to - 1]!) <= PAGE - OPENING; to--) used += size(lines[to - 1]!);
    keep = [...lines.slice(0, from), ...lines.slice(to)];
    gap = to > from ? from : -1;
  }
  const out: string[] = [];
  let day = "";
  keep.forEach((l, i) => {
    if (i === gap) out.push(`(${lines.length - keep.length} lines in between left out)`);
    if (l.day !== day) out.push(`${ptDate(`${l.day}T20:00:00Z`)}`);
    day = l.day;
    out.push(`  ${l.text}`);
  });
  return out;
}

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const dayText = (day: string) => ptDate(`${day}T20:00:00Z`);

export function leadPage(l: LeadRow, messages: KiloMessage[], nameOf: (userId?: string | null) => string | null, now: Date, reading?: Reading): { code: string; name: string; text: string } {
  const { lines, lastAt } = conversation(messages, nameOf);
  const code = pageCode(l.id, lastAt ?? now);
  const log = logOf(l);
  const notCounted = leftOutBecause(l, reading);
  const days = l.lastWordAt ? Math.floor((now.getTime() - l.lastWordAt.getTime()) / 864e5) : 0;
  const steps = [
    l.reachedOutAt ? `we first reached out ${ptDate(l.reachedOutAt)}${l.reachedOutBy ? ` (${l.reachedOutBy})` : ""}` : "nobody reached out",
    l.talkedAt ? `they first talked to us ${ptDate(l.talkedAt)}` : null,
    l.bookedOn ? `booked ${dayText(l.bookedOn)}` : null,
    l.noShowOn ? `missed a visit ${dayText(l.noShowOn)}` : null,
    l.showedOn ? `came ${dayText(l.showedOn)}` : null,
    l.nextVisitOn ? `next visit ${dayText(l.nextVisitOn)}` : null,
    l.joinedOn ? `joined ${dayText(l.joinedOn)}${l.listed === "left" ? ", not a member any more" : ""}` : null,
  ].filter(Boolean);
  const counts = [plural(log.theirMessages, "message") + " from them", `${log.ourMessages} from us`, `${log.automatic} automatic`, log.connectedCalls ? plural(log.connectedCalls, "call") + " answered" : null].filter(Boolean);
  const text = [
    `== ${l.name} · code ${code}`,
    `Came in ${ptDate(l.cameInAt)}${l.loaded ? " with an old list" : ""} · ${l.source}${l.wants ? ` · ${l.wants.replace("_", " ")}` : ""} · owner ${l.owner ?? NO_OWNER} · card ${l.card ? `${l.card} (${l.cardStatus ?? "open"})` : "none"}${l.optedOut ? " · OPTED OUT: don't text them" : ""}`,
    `Now: ${notCounted ? `not counted as a lead (${notCounted})` : STOPS[stopOf(l, ptDay(now))].toLowerCase()}. ${steps.join(", ")}.`,
    `${counts.join(", ")}.${l.lastWordAt ? ` Last word: ${l.lastWordBy === "them" ? "theirs" : "ours"}, ${days === 0 ? "in the last day" : `${plural(days, "day")} ago`}.` : ""}`,
    ...(lines.length || !log.theirMessages ? written(lines) : ["(Kilo doesn't have their messages any more.)"]),
  ].join("\n");
  return { code, name: l.name, text };
}
