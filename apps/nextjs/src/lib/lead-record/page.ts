/**
 * One lead on one short page, written by code: what happened, then only the words people wrote and what we
 * noted down about them. No network; tests in record.test.ts. A page is what an assistant reads instead of
 * the whole log, which is mostly automatic texts (about twenty times as long).
 */

import type { KiloMessage } from "../kilo-leads-core";
import type { Written } from "./notes";
import type { LeadRow, Reading } from "./store";
import { channelName, kindOf, ptDate, ptDay } from "../kilo-leads-core";
import { answered, byHand, endedAs, leftVoicemail, onlyTried } from "./facts";
import { logOf, NO_OWNER, readAsNotALead, STOPS, stopOf } from "./funnel";
import { notesFrom } from "./notes";
import { ownWords } from "./own-words";

const WORDS = 400; // of one message
const NOTE = 700; // of one note: what we know about someone is mostly in there
const QUESTION = 140; // of the automatic text a lead answered: its end, where the question is
const PAGE = 5000; // characters of messages on one page; the middle of a longer conversation is left out
const OPENING = 1200; // of those, for how it began

/** What a page is called when it is answered: the lead, and how far their messages were read */
export const pageCode = (leadId: string, readUpTo: Date) => `${leadId.slice(0, 8)}-${Math.ceil(readUpTo.getTime() / 1000).toString(36)}`;
export function readCode(code: string): { lead: string; readUpTo: Date } | null {
  const m = /^\s*([0-9a-f]{8})-([0-9a-z]{6,7})\s*$/i.exec(code);
  return m ? { lead: m[1]!.toLowerCase(), readUpTo: new Date(parseInt(m[2]!, 36) * 1000) } : null;
}

/** The leads someone means: a page's code, a Kilo id, or a name or part of one */
export function findLeads(leads: LeadRow[], said: string): LeadRow[] {
  const code = readCode(said);
  const q = said.trim().toLowerCase();
  if (code) return leads.filter((l) => l.id.startsWith(code.lead));
  const exact = leads.filter((l) => l.kiloId === said.trim() || l.name.toLowerCase() === q);
  return exact.length ? exact : leads.filter((l) => q.length >= 2 && l.name.toLowerCase().includes(q));
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const minutes = (seconds: number) => (seconds < 60 ? `${seconds} s` : `${Math.round(seconds / 60)} min`);

interface Line {
  day: string;
  text: string;
  /** What we noted down ourselves: never left out for being in the middle */
  noted?: true;
}

/** What was said and noted, in order, as short lines; and the last moment any of the conversation was written. `tab`: what is on their Notes tab. */
export function conversation(messages: KiloMessage[], nameOf: (userId?: string | null) => string | null, tab: Written[] = []): { lines: Line[]; lastAt: Date | null } {
  const entries = [...new Map(messages.map((m) => [m.id, m])).values()].sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));
  const tried = onlyTried(entries);
  const notes = notesFrom(tab, entries.filter((m) => kindOf(m) === "note"), nameOf);
  const lines: Line[] = [];
  let lastAt: Date | null = null;
  let automatic: KiloMessage | null = null;
  const add = (m: KiloMessage, text: string) => lines.push({ day: ptDay(m.dateAdded), text });
  /** Our notes up to a moment, each where it belongs in time */
  const noted = (until: string) => {
    for (let n = notes[0]; n && n.at <= until; n = notes[0]) {
      lines.push(n.copied ? { day: ptDay(n.at), text: `copied note: ${cut(n.text, WORDS)}` } : { day: ptDay(n.at), text: `note by ${n.by ?? "us"}: ${cut(n.text, NOTE)}`, noted: true });
      notes.shift();
    }
  };

  for (const m of entries) {
    const kind = kindOf(m);
    if (!kind) continue;
    noted(new Date(m.dateAdded).toISOString());
    const staff = nameOf(m.userId) ?? "us";
    if (kind === "call") {
      const seconds = m.meta?.call?.duration ?? 0;
      const talked = answered(m) && !tried.has(m.id) ? `, talked ${minutes(seconds)}` : null;
      if (m.direction === "inbound") {
        const ended = leftVoicemail(m) ? " and left a voicemail" : { voicemail: " and got our voicemail", short: `, picked up and over after ${seconds} s`, none: ", no answer" }[endedAs(m) ?? "none"];
        add(m, `they called${talked ?? ended}`);
      } else if (byHand(m)) add(m, `${staff} called${talked ?? (tried.has(m.id) && answered(m) ? ", got their voicemail" : ", no answer")}`);
      continue;
    }
    const words = ownWords(m.body);
    if (kind === "note") {
      // Read up to here even when nothing is left of it, or the page would be handed out again and again
      if (m.body?.trim()) lastAt = new Date(m.dateAdded);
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
  noted("9");
  return { lines, lastAt };
}

/** Lines with their day in front, once a day. A long conversation keeps its beginning, its end and every note of ours. */
function written(lines: Line[]): string[] {
  const size = (l: Line) => l.text.length + 1;
  let keep = lines;
  let gap = -1;
  if (lines.reduce((n, l) => n + size(l), 0) > PAGE) {
    let from = 0;
    for (let used = 0; from < lines.length && used + size(lines[from]!) <= OPENING; from++) used += size(lines[from]!);
    let to = lines.length;
    for (let used = 0; to > from && used + size(lines[to - 1]!) <= PAGE - OPENING; to--) used += size(lines[to - 1]!);
    keep = [...lines.slice(0, from), ...lines.slice(from, to).filter((l) => l.noted), ...lines.slice(to)];
    gap = keep.length < lines.length ? from : -1;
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

export function leadPage(l: LeadRow, messages: KiloMessage[], nameOf: (userId?: string | null) => string | null, now: Date, reading?: Reading, tab: Written[] = []): { code: string; name: string; text: string } {
  const { lines, lastAt } = conversation(messages, nameOf, tab);
  const code = pageCode(l.id, lastAt ?? now);
  const log = logOf(l);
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
    `Came in ${ptDate(l.cameInAt)}${l.loaded ? " with an old list" : ""} · ${l.source}${l.wants ? ` · ${l.wants.replace("_", " ")}` : ""} · owner ${l.owner ?? NO_OWNER} · card ${l.card ? `${l.card} (${l.cardStatus ?? "open"}${log.closed ? `: ${log.closed.reason ?? "no reason given"}` : ""})` : "none"}${l.optedOut ? " · OPTED OUT: don't text them" : log.undelivered ? " · our last text didn't arrive" : ""}`,
    `Now: ${l.leftOut ? `not counted as a lead (${l.leftOut})` : STOPS[stopOf(l, ptDay(now))].toLowerCase()}${readAsNotALead(l, reading) ? " (read as not a lead: a person decides)" : ""}. ${steps.join(", ")}.`,
    `${counts.join(", ")}.${l.lastWordAt ? ` Last word: ${l.lastWordBy === "them" ? "theirs" : "ours"}, ${days === 0 ? "in the last day" : `${plural(days, "day")} ago`}.` : ""}`,
    ...(lines.length || !log.theirMessages ? written(lines) : ["(Kilo doesn't have their messages any more.)"]),
  ].join("\n");
  return { code, name: l.name, text };
}
