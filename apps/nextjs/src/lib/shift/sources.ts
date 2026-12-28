/**
 * Where a shift's people come from. For real: Kilo and GymMaster as they stand this minute. For a practice: the
 * lead record as it was on an old day, with today's members, payments and tasks, because those have no history
 * to go back to. Read-only on both sides; what is saved goes through saves.ts.
 */

import type { KiloMessage } from "../kilo-leads-core";
import type { LeadRow } from "../lead-record/store";
import type { Read } from "../mcp/look-ups/read";
import type { HalfDay } from "../sales-process/half-days";
import type { openTasksFor } from "../team/tasks";
import type { NewMember, Quiet } from "./list";
import type { People } from "./memory";
import type { Seen } from "./talk";
import type { Coming } from "./picture";
import type { Candidate, Item } from "./types";
import type { PaymentRow } from "~/app/save-calls/types";
import { shortError } from "../error-text";
import { within } from "../within";
import { CONCURRENCY, mapLimit } from "../kilo-leads";
import { channelName, kindOf, ptDay, ptStamp } from "../kilo-leads-core";
import { answered, byHand, isLeadCard, NO_NAME, onlyTried } from "../lead-record/facts";
import { logOf } from "../lead-record/funnel";
import { ownWords } from "../lead-record/own-words";
import { callList, isGivenUp } from "../sales-process/call-list";
import { arrived, byNumber, canReach, leadCandidate, paymentCandidates, quietCandidates, taskCandidates, welcomeCandidates } from "./list";
import { asOf } from "./old-day";

/** One thing we did for a lead that Kilo shows: a call by hand, or a message by hand */
export interface Trace {
  at: number;
  call?: { answered: boolean; minutes: number };
  /** Their card moved: to a column of people somebody dealt with ("off") or to another one ("on"). Or it was marked Abandoned, Lost or Won ("closed"). */
  card?: "on" | "off" | "closed";
}
export interface Source {
  /** Everyone who could be on the list, and what the memory of the last shifts has to know. `owner`: whose tasks count. */
  people: (half: HalfDay, now: number, owner: string) => Promise<People & { missing: string[] }>;
  /** Leads that came in after `since`, up to `until` */
  arrivals: (since: number, until: number) => Promise<(Candidate & { at: number })[]>;
  /** What was done for these leads after `since`, up to `until`, oldest first */
  traces: (items: Item[], since: number, until: number) => Promise<Map<string, Trace[]>>;
  /** Who has a visit booked for later that day, as of the last run of the hourly job */
  coming: (half: HalfDay, now: number) => Promise<Coming[]>;
  /** What they and we wrote last, with the times, word for word */
  words: (item: Item, until: number) => Promise<string[]>;
}

/** Nothing of this may be looked at after `until`: a practice doesn't know what came later that day */
const upTo = (messages: KiloMessage[], since: number, until: number) => messages.filter((m) => Date.parse(m.dateAdded) >= since && Date.parse(m.dateAdded) <= until).sort((a, b) => a.dateAdded.localeCompare(b.dateAdded));

/** The last of it up to a moment, as the thread wants to know it */
export function seenBy(traces: Map<string, Trace[]>, until: number): Map<string, Seen> {
  return new Map(
    [...traces].map(([ref, all]) => {
      const then = all.filter((t) => t.at <= until);
      const call = then.filter((t) => t.call).at(-1);
      const text = then.filter((t) => !t.call && !t.card).at(-1);
      const card = then.filter((t) => t.card).at(-1);
      const is = card?.card;
      return [ref, { ...(card && is && is !== "on" && { card: { at: new Date(card.at).toISOString(), is } }), ...(call && { call: { at: new Date(call.at).toISOString(), ...call.call! } }), ...(text && { textedAt: new Date(text.at).toISOString() }) }];
    }),
  );
}
/** Columns a card only gets to when somebody dealt with it. To a later day it moves by itself, and in any other column there may still be something to do. */
const DEALT_WITH = /^(in communication|booking confirmed|reschedule|no show|showed|won)\b/i;
/** What Kilo wrote down about their card on the board for leads */
function cardIn(m: KiloMessage): Trace["card"] | null {
  const card = m.activity?.data;
  if (!isLeadCard(m) || !card) return null;
  if ((card.status && card.status !== "open") || /deleted/i.test(m.activity?.title ?? "")) return "closed";
  const stage = card.stage?.newStageName;
  return stage ? (DEALT_WITH.test(stage) ? "off" : "on") : null;
}
export function tracesIn(messages: KiloMessage[], since: number, until: number): Trace[] {
  const entries = upTo(messages, since, until);
  const tried = onlyTried(entries);
  return entries.flatMap((m): Trace[] => {
    const kind = kindOf(m);
    const at = Date.parse(m.dateAdded);
    if (kind === "call") {
      const spoke = answered(m) && !tried.has(m.id);
      if (m.direction === "inbound" ? !spoke : !byHand(m)) return []; // they rang and nobody picked up: we did nothing yet
      return [{ at, call: { answered: spoke, minutes: (m.meta?.call?.duration ?? 0) / 60 } }];
    }
    const card = kind ? null : cardIn(m);
    if (card) return [{ at, card }];
    return kind && kind !== "note" && m.direction !== "inbound" && byHand(m) ? [{ at }] : [];
  });
}

const LAST_LINES = 8;
const LONGEST = 300;
/** "Sun, Dec 13, 8:02 PM, they wrote (text): "How much for 2 days a week?"" */
export function lastWords(messages: KiloMessage[], until: number): string[] {
  return upTo(messages, 0, until)
    .flatMap((m) => {
      const kind = kindOf(m);
      const words = ownWords(m.body).replace(/\s+/g, " ").slice(0, LONGEST);
      if (!kind || kind === "call" || kind === "note" || !words) return [];
      const who = m.direction === "inbound" ? "they wrote" : byHand(m) ? "we wrote" : "automatic";
      return who === "automatic" ? [] : [`${ptStamp(m.dateAdded)}, ${who} (${channelName(m.messageType)}): "${words}"`];
    })
    .slice(-LAST_LINES);
}

type Leads = Pick<LeadRow, "kiloId" | "name" | "cameInAt" | "loaded" | "leftOut" | "source" | "wants" | "owner" | "card" | "cardStatus" | "joinedOn" | "optedOut" | "talkedAt" | "showedOn" | "nextVisitOn" | "log">[];

const PAGE_MS = 30_000; // an answer has 55 seconds: a page that takes longer than this is left out
const NUMBER_MS = 10_000;

/** Whoever has no name in Kilo gets the end of their number instead, and the number beside it. Without an answer from Kilo they stay "No name". */
const numbered = <T extends Candidate>(reads: Pick<Reads, "phoneOf">, some: T[]): Promise<T[]> =>
  mapLimit(some, CONCURRENCY, async (c) => {
    const phone = c.kind === "lead" && c.name === NO_NAME ? await within(NUMBER_MS, reads.phoneOf(c.ref)).catch(() => null) : null;
    return phone ? { ...c, name: byNumber(phone.slice(-4)), about: { ...c.about, facts: `phone ${phone}` } } : c;
  });

/** Leads by the founders' call list, then members and tasks. A page that doesn't answer is named, and the rest goes on without it. */
async function everybody(given: { leads: Promise<Leads>; now: number; half: HalfDay; today: string; owner: string; reads: Reads }): Promise<People & { missing: string[] }> {
  const { now, half, today, owner, reads } = given;
  const { read } = reads;
  const missing: string[] = [];
  const or = async <T>(what: string, work: () => Promise<T[]>): Promise<T[]> => {
    try {
      return await within(PAGE_MS, work());
    } catch (err) {
      console.warn(`[shift] a shift starts without the ${what}:`, shortError(err));
      missing.push(what);
      return [];
    }
  };
  // Read while the leads are, because together they have less than a minute. These never fail: `or` sees to it.
  const others = Promise.all([
    or("payments", async () => ((await read("payments")) as { members: (PaymentRow & { needsAttention: unknown })[] }).members.filter((m) => m.needsAttention)),
    or("quiet members", async () => ((await read("at-risk")) as { atRiskMembers: Quiet[] }).atRiskMembers),
    or("new members", async () => ((await read("new-members")) as { newMembers: NewMember[] }).newMembers),
    or("own tasks", () => reads.openTasksFor(owner)),
  ]);
  const leads = await given.leads;
  const byId = new Map(leads.map((l) => [l.kiloId, l]));
  const toCall = callList(leads, new Date(now), half).people.flatMap((p) => {
    const l = byId.get(p.kiloId)!;
    return canReach(l) ? [leadCandidate(p, l, half)] : [];
  });
  const [called, [payments, quiet, fresh, tasks]] = await Promise.all([numbered(reads, toCall), others]);
  return {
    candidates: [
      ...called,
      ...paymentCandidates(payments),
      ...quietCandidates(quiet),
      ...welcomeCandidates(fresh, today),
      ...taskCandidates(tasks, today),
    ],
    gone: new Set(leads.filter((l) => !!l.leftOut || !!l.joinedOn || l.optedOut || isGivenUp(l)).map((l) => l.kiloId)),
    theirLast: new Map(leads.flatMap((l) => {
      const last = logOf(l).touches.filter((t) => t.by === "them").at(-1);
      return last ? [[l.kiloId, Date.parse(last.at)]] : [];
    })),
    calls: new Map(leads.map((l) => [l.kiloId, logOf(l).touches.filter((t) => t.by === "us" && t.how === "call").map((t) => Date.parse(t.at))])),
    missing,
  };
}

/** The visits still to come today, as the call list has them */
const comingOn = (leads: Leads, half: HalfDay, now: number): Coming[] => callList(leads, new Date(now), half).visitsAhead.filter((v) => ptDay(v.at) === half.day).map((v) => ({ ref: v.kiloId, name: v.name, at: v.at }));

export interface Reads {
  savedLeads: () => Promise<LeadRow[]>;
  messagesOf: (conversationId: string, sinceMs?: number) => Promise<KiloMessage[]>;
  /** A lead's number in ten digits, or null */
  phoneOf: (kiloId: string) => Promise<string | null>;
  read: Read;
  openTasksFor: typeof openTasksFor;
}
const byConversation = (reads: Reads, items: Item[], since: number, until: number) =>
  mapLimit(items.filter((i) => i.kind === "lead" && i.about.conversationId), CONCURRENCY, async (i): Promise<[string, Trace[]]> => {
    // One conversation Kilo won't show stops nobody
    const messages = await reads.messagesOf(i.about.conversationId!, since).catch(() => []);
    return [i.ref, tracesIn(messages, since, until)];
  }).then((all) => new Map(all));
const thenOn = (all: LeadRow[], now: number) => all.flatMap((l) => asOf(l, new Date(now)) ?? []);
const wordsOf = (reads: Reads) => async (item: Item, until: number) => (item.about.conversationId ? lastWords(await reads.messagesOf(item.about.conversationId), until) : []);

/** An old day. `today`: the real one, which is what the members and tasks of now are measured by. */
export const oldDay = (reads: Reads, today = () => ptDay(Date.now())): Source => ({
  people: (half, now, owner) => everybody({ leads: reads.savedLeads().then((all) => thenOn(all, now)), now, half, today: today(), owner, reads }),
  arrivals: async (since, until) =>
    numbered(
      reads,
      (await reads.savedLeads())
        .filter((l) => !l.leftOut && !l.loaded && canReach(l) && l.cameInAt.getTime() > since && l.cameInAt.getTime() <= until)
        .sort((a, b) => a.cameInAt.getTime() - b.cameInAt.getTime())
        .map((l) => ({ ...arrived(l), at: l.cameInAt.getTime() })),
    ),
  traces: (items, since, until) => byConversation(reads, items, since, until),
  coming: async (half, now) => comingOn(thenOn(await reads.savedLeads(), now), half, now),
  words: wordsOf(reads),
});

export interface LiveReads extends Reads {
  /** Everyone as they stand this minute, or as last saved when Kilo is too slow (sales-process/views.ts) */
  everyoneNow: (now: Date) => Promise<{ leads: Leads }>;
  /** Contacts Kilo got after a moment and that look like a lead (new-contacts.ts) */
  newContacts: (since: number) => Promise<Pick<LeadRow, "kiloId" | "name" | "log" | "cameInAt" | "wants" | "source">[]>;
}
export const rightNow = (reads: LiveReads): Source => ({
  people: (half, now, owner) => everybody({ leads: reads.everyoneNow(new Date(now)).then((all) => all.leads), now, half, today: half.day, owner, reads }),
  arrivals: async (since) => numbered(reads, (await reads.newContacts(since)).filter(canReach).map((l) => ({ ...arrived(l), at: l.cameInAt.getTime() }))),
  traces: (items, since, until) => byConversation(reads, items, since, until),
  coming: async (half, now) => comingOn(await reads.savedLeads(), half, now),
  words: wordsOf(reads),
});
