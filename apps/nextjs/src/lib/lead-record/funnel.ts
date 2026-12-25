/**
 * The lead funnel, counted from the lead record (no network; tests in record.test.ts).
 *
 * A lead belongs to the month they came in, whenever they booked or joined. Reaching out and talking
 * are counted as they happened: someone can book online without either. Booked, showed up and joined
 * each include the ones after it. Who is still a member goes by the gym's member list (lists.ts).
 */

import type { Question } from "./answers";
import type { SavedLog } from "./facts";
import type { LeadRow, Reading } from "./store";
import { ptDay } from "../kilo-leads-core";
import { answerCounts, LeadAskError } from "./answers";
import { EMPTY_BESIDE, EMPTY_LOG, UNKNOWN_CALLER } from "./facts";

export const NOT_A_LEAD_ON_READING = "not a lead, going by their messages";

export const STEPS = { cameIn: "Came in", reachedOut: "We reached out", talked: "Talked to us", booked: "Booked", showed: "Showed up", joined: "Joined", stayed: "Still a member" } as const;
export type Steps = Record<keyof typeof STEPS, number>;

/** Where a lead is now. Everyone is in exactly one. */
export const STOPS = {
  untouched: "Nobody has reached out by hand",
  no_answer: "We reached out, they haven't answered",
  talked: "Talked to us, never booked",
  coming: "Booked, visit still to come",
  missed: "Booked, no sign they came",
  showed: "Visited, hasn't joined",
  joined: "Joined",
  left: "Joined, and left again",
} as const;
export type Stop = keyof typeof STOPS;

/** A row saved before a rule was added doesn't have its part yet: the next run fills it in */
export const logOf = (l: Pick<LeadRow, "log">): SavedLog => ({ ...EMPTY_LOG, ...EMPTY_BESIDE, ...l.log });

/** Off the member list again. Someone whose plan starts later isn't on it yet: they haven't left. */
const hasLeft = (l: LeadRow) => l.listed === "left";

export function stopOf(l: LeadRow, today: string): Stop {
  if (l.joinedOn) return hasLeft(l) ? "left" : "joined";
  if (l.showedOn) return "showed";
  if (l.nextVisitOn && l.nextVisitOn >= today) return "coming";
  if (l.bookedOn) return "missed";
  if (l.talkedAt) return "talked";
  return l.reachedOutAt ? "no_answer" : "untouched";
}

/** Whether the job has saved the leads with what these rules go by. The rows from before that have none of it. */
export const filledIn = (leads: Pick<LeadRow, "log">[]) => leads.some((l) => "touches" in l.log);

/**
 * What they wrote or rang about that still needs an answer (a "thanks" or a clear no doesn't), or null.
 * Someone who came in since was talked to there. Someone who opted out only counts when they rang: they
 * can be called back, and a text of theirs the rules didn't understand may well have been the no.
 */
export function owedTo(l: Pick<LeadRow, "log" | "joinedOn" | "optedOut">): SavedLog["owed"] {
  const { owed, visits } = logOf(l);
  if (!owed || l.joinedOn || (l.optedOut && owed.how !== "call")) return null;
  return visits.some((v) => v.result === "came" && v.at > owed.last) ? null : owed;
}
/**
 * They asked for something and nobody has answered. Words that may be a no don't count: a person reads those
 * first (maybeNo). On a row from before these rules it goes by whose word was the last, as it did then.
 */
export const waitingOnUs = (l: Pick<LeadRow, "log" | "joinedOn" | "optedOut" | "lastWordBy">): boolean => ("owed" in l.log ? owedTo(l)?.asks === "yes" : l.lastWordBy === "them" && !logOf(l).saidNo && !l.joinedOn && !l.optedOut);

/** When they said no, or null: also when they asked for something, rang us or came in after it */
export function saidNoAt(l: Pick<LeadRow, "log">): string | null {
  const { saidNo, touches, visits, theirLastAt } = logOf(l);
  if (!saidNo) return null;
  const at = touches.filter((t) => t.refused).at(-1)?.at ?? theirLastAt;
  return at && !visits.some((v) => v.result === "came" && v.at > at) ? at : null;
}

/**
 * When they said not now, that they train somewhere else, or a bare "no", or null. It is the last thing they
 * said, whatever we wrote after it: not when they asked for something, spoke with us, booked or came in since.
 */
export function notNowAt(l: Pick<LeadRow, "log">): string | null {
  const { touches, visits } = logOf(l);
  const last = touches.filter((t) => t.spoke || (t.by === "them" && (!!t.refused || t.asks !== "no"))).at(-1);
  if (last?.asks !== "maybe") return null;
  return visits.some((v) => (v.result === "came" && v.at > last.at) || (v.bookedAt && v.bookedAt > last.at)) ? null : last.at;
}

/** Why someone isn't counted, or null for a lead. Whoever comes or joins is one, whatever their messages looked like. */
export const leftOutBecause = (l: Pick<LeadRow, "leftOut" | "showedOn" | "joinedOn">, reading?: Reading) => l.leftOut ?? (reading?.isLead === false && !l.showedOn && !l.joinedOn ? NOT_A_LEAD_ON_READING : null);

const stepsOf = (rows: LeadRow[]): Steps => ({
  cameIn: rows.length,
  reachedOut: rows.filter((l) => l.reachedOutAt).length,
  talked: rows.filter((l) => l.talkedAt).length,
  booked: rows.filter((l) => l.bookedOn ?? l.showedOn ?? l.joinedOn).length,
  showed: rows.filter((l) => l.showedOn ?? l.joinedOn).length,
  joined: rows.filter((l) => l.joinedOn).length,
  stayed: rows.filter((l) => l.joinedOn && !hasLeft(l)).length,
});

export const GROUPS = ["month", "source", "wants", "owner"] as const;
export type Group = (typeof GROUPS)[number];
export interface Filter {
  /** Months they came in, "2026-11"; both ends included */
  from?: string;
  to?: string;
  source?: string;
  wants?: string;
  owner?: string;
}

/** What a lead without an owner is asked for by, and shown as */
export const NO_OWNER = "nobody";
const groupKey = (l: LeadRow, by: Group) => (by === "month" ? ptDay(l.cameInAt).slice(0, 7) : by === "source" ? l.source : by === "wants" ? (l.wants ?? (logOf(l).named.length ? "more than one thing" : "never said")) : (l.owner ?? NO_OWNER));

const matches = (l: LeadRow, f: Filter): boolean => {
  const month = groupKey(l, "month");
  return !(f.from && month < f.from) && !(f.to && month > f.to) && (!f.source || l.source === f.source) && (!f.wants || l.wants === f.wants) && (!f.owner || groupKey(l, "owner") === f.owner);
};

/** A source or an owner as it is on record: asked for by name, or by how only one of them begins ("dana" for "Dana S.") */
export function onRecord(what: "source" | "owner", said: string | undefined, leads: LeadRow[]): string | undefined {
  const q = said?.trim().toLowerCase();
  if (!q) return undefined;
  if (what === "owner" && /^no ?(owner|body|one)$/.test(q)) return NO_OWNER;
  const names = [...new Set(leads.flatMap((l) => l[what] ?? []))].sort();
  const begin = names.filter((n) => n.toLowerCase().startsWith(q));
  const found = names.find((n) => n.toLowerCase() === q) ?? (begin.length === 1 ? begin[0] : undefined);
  if (!found) throw new LeadAskError(`"${said!.trim().slice(0, 60)}" isn't one ${what} on record. There are: ${[...names, ...(what === "owner" ? [NO_OWNER] : [])].join(", ")}.`);
  return found;
}

export interface Funnel {
  total: Steps;
  by: Group;
  groups: ({ name: string } & Steps)[];
  stops: { stop: Stop; label: string; count: number; waitingOnUs: number }[];
  /** People put into Kilo with a whole list at once: nobody knows when they came in */
  oldList: Steps;
  leftOut: { reason: string; count: number }[];
  /** Callers nobody has rung back, who aren't leads yet */
  callsToReturn: number;
  /** Of the leads with something to read, how many have been read and what the answers were, by where they are now */
  read: { stop: Stop; label: string; toRead: number; read: number; answers: ReturnType<typeof answerCounts> }[];
}

/** They wrote, and Kilo still has it */
const canBeRead = (l: LeadRow) => !!logOf(l).theirLastAt && !!logOf(l).conversationId;

/**
 * They wrote something nobody has read since. Someone who was found not to be a lead is up for reading
 * again too when they write again: they stay out of the count until that is answered.
 */
export const needsReading = (l: LeadRow, reading?: Reading): boolean => canBeRead(l) && !l.leftOut && (!reading || Date.parse(logOf(l).theirLastAt!) > reading.readUpTo.getTime());

/** Everything in it is about the leads that were asked for, the ones not counted included */
export function countFunnel(all: LeadRow[], readings: Map<string, Reading>, by: Group, filter: Filter, today: string): Funnel {
  const asked = all.filter((l) => matches(l, filter));
  const picked = asked.filter((l) => !leftOutBecause(l, readings.get(l.id)));
  const leads = picked.filter((l) => !l.loaded);

  const groups = new Map<string, LeadRow[]>();
  for (const l of leads) groups.set(groupKey(l, by), [...(groups.get(groupKey(l, by)) ?? []), l]);
  const stops = new Map<Stop, LeadRow[]>((Object.keys(STOPS) as Stop[]).map((s) => [s, []]));
  for (const l of leads) stops.get(stopOf(l, today))!.push(l);

  const reasons = new Map<string, number>();
  for (const l of asked) {
    const why = leftOutBecause(l, readings.get(l.id));
    if (why) reasons.set(why, (reasons.get(why) ?? 0) + 1);
  }
  return {
    total: stepsOf(leads),
    by,
    groups: [...groups].map(([name, rows]) => ({ name, ...stepsOf(rows) })).sort((a, b) => (by === "month" ? a.name.localeCompare(b.name) : b.cameIn - a.cameIn || a.name.localeCompare(b.name))),
    stops: [...stops].map(([stop, rows]) => ({ stop, label: STOPS[stop], count: rows.length, waitingOnUs: rows.filter(waitingOnUs).length })),
    oldList: stepsOf(picked.filter((l) => l.loaded)),
    leftOut: [...reasons].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count),
    callsToReturn: asked.filter((l) => l.leftOut === UNKNOWN_CALLER && logOf(l).missedCallAt).length,
    read: [...stops]
      .map(([stop, rows]) => {
        const withWords = rows.filter((l) => canBeRead(l) || readings.has(l.id));
        const done = withWords.filter((l) => !needsReading(l, readings.get(l.id)));
        return { stop, label: STOPS[stop], toRead: withWords.length - done.length, read: done.length, answers: answerCounts(done.map((l) => readings.get(l.id)!)) };
      })
      .filter((r) => r.toRead + r.read > 0),
  };
}

export interface LeadLine {
  kiloId: string;
  name: string;
  cameIn: string; // YYYY-MM-DD
  source: string;
  wants: string | null;
  owner: string | null;
  stop: Stop;
  waitingOnUs: boolean;
  /** What they wrote last, and nobody answered, may be a no: read it before writing to them */
  maybeNo: boolean;
  lastWord: { by: string; at: string } | null;
  nextVisitOn: string | null;
  optedOut: boolean;
  loaded: boolean;
  /** From the last time their messages were read */
  read: ({ [Q in Question]: string } & { summary: string; upToDate: boolean }) | null;
}

export function lineOf(l: LeadRow, reading: Reading | undefined, today: string): LeadLine {
  return {
    kiloId: l.kiloId,
    name: l.name,
    cameIn: ptDay(l.cameInAt),
    source: l.source,
    wants: l.wants,
    owner: l.owner,
    stop: stopOf(l, today),
    waitingOnUs: waitingOnUs(l),
    maybeNo: owedTo(l)?.asks === "maybe",
    lastWord: l.lastWordAt && l.lastWordBy ? { by: l.lastWordBy, at: l.lastWordAt.toISOString() } : null,
    nextVisitOn: l.nextVisitOn,
    optedOut: l.optedOut,
    loaded: l.loaded,
    read: reading ? { wants: reading.wants, blocker: reading.blocker, interest: reading.interest, promised: reading.promised, summary: reading.summary, upToDate: !needsReading(l, reading) } : null,
  };
}

const lastWord = (l: LeadRow) => (l.lastWordAt ?? l.cameInAt).getTime();
const unanswered = (l: LeadRow) => (waitingOnUs(l) ? 2 : owedTo(l) ? 1 : 0);

/** The leads at one place in the funnel: the ones waiting on us first, then those whose unanswered words may be a no, then the latest */
export function peopleAt(all: LeadRow[], readings: Map<string, Reading>, stop: Stop, filter: Filter, today: string): LeadLine[] {
  return all
    .filter((l) => !l.loaded && !leftOutBecause(l, readings.get(l.id)) && matches(l, filter) && stopOf(l, today) === stop)
    .sort((a, b) => unanswered(b) - unanswered(a) || lastWord(b) - lastWord(a))
    .map((l) => lineOf(l, readings.get(l.id), today));
}

// Who to read first: the ones who talked and never booked, then those who came and didn't join
const READ_FIRST: Stop[] = ["talked", "showed", "missed", "coming", "no_answer", "untouched", "left", "joined"];

/** Who hasn't been read since they last wrote, in the order they are worth reading */
export function readingList(all: LeadRow[], readings: Map<string, Reading>, today: string): LeadRow[] {
  return all
    .filter((l) => needsReading(l, readings.get(l.id)))
    .sort((a, b) => Number(a.loaded) - Number(b.loaded) || READ_FIRST.indexOf(stopOf(a, today)) - READ_FIRST.indexOf(stopOf(b, today)) || lastWord(b) - lastWord(a));
}
