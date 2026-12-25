/**
 * The lead record as answers: the funnel, pages to read, and what to fix in Kilo. For
 * /api/agent/lead-record and the lead_answers tool. The counting is in funnel.ts, page.ts and fixes.ts;
 * this file fetches what they need. Read-only on Kilo.
 */

import type { Answers } from "./answers";
import type { FixKind } from "./fixes";
import type { Filter, Group, Stop } from "./funnel";
import type { LeadRow } from "./store";
import type { Group as About } from "../sales-process/insights";
import { shortError } from "../error-text";
import { kiloConfig } from "../kilo";
import { CONCURRENCY, mapLimit, messagesOf, staff } from "../kilo-leads";
import { ptDay } from "../kilo-leads-core";
import { inGroup } from "../sales-process/insights";
import { LeadAskError } from "./answers";
import { fixList, FIXES } from "./fixes";
import { countFunnel, filledIn, logOf, onRecord, peopleAt, readingList } from "./funnel";
import { checkLists } from "./lists";
import { ownWords } from "./own-words";
import { leadPage, readCode } from "./page";
import { addReadings, finalizedLists, lastChecked, latestReadings, leadsStarting, savedLeads } from "./store";
import { WHOLE_LOG } from "./sync";

const KILO_APP = "https://kilo.gymleadmachine.com";
export const contactUrl = (kiloId: string) => `${KILO_APP}/v2/location/${kiloConfig().locationId}/contacts/detail/${kiloId}`;
const PAGES_AT_ONCE = 15;
const PAGES_CHARS = 24_000; // of pages in one answer: the rest come with the next one
const SUMMARY_KEPT = 300; // characters of a summary, should one run on
const MANY = 6; // a name that fits more people than this has to be narrowed down

async function record(now: Date) {
  const [leads, readings] = await Promise.all([savedLeads(), latestReadings()]);
  return { leads, readings, today: ptDay(now), asOf: lastChecked(leads)?.toISOString() ?? null };
}
/** Before the first run of the job there is nothing to answer from */
const EMPTY = { status: "no_data", message: "The lead record is still empty. It fills itself every hour, at a quarter past (/api/cron/history)." } as const;
/** Nothing to go by yet: no lead saved, or none since these rules were added */
export const NOT_READY = { status: "no_data", message: "The lead record isn't filled in yet. It fills itself every hour, at a quarter past (/api/cron/history)." } as const;

export async function funnelView(asked: Filter & { by: Group; at?: Stop }, now = new Date()) {
  const { by, at, ...said } = asked;
  const everyone = !said.source && !said.wants && !said.owner; // the member lists know nothing of these
  const [{ leads, readings, today, asOf }, lists] = await Promise.all([record(now), everyone ? finalizedLists() : null]);
  if (!asOf) return EMPTY;
  const filter = { ...said, source: onRecord("source", said.source, leads), owner: onRecord("owner", said.owner, leads) };
  return {
    view: "funnel" as const,
    asOf,
    funnel: countFunnel(leads, readings, by, filter, today),
    people: at ? { at, list: peopleAt(leads, readings, at, filter, today) } : null,
    memberLists: lists && checkLists(leads, readings, lists, filter),
  };
}

/** The leads someone means: a page's code, a Kilo id, or a name or part of one */
export function findLeads(leads: LeadRow[], said: string): LeadRow[] {
  const code = readCode(said);
  const q = said.trim().toLowerCase();
  if (code) return leads.filter((l) => l.id.startsWith(code.lead));
  const exact = leads.filter((l) => l.kiloId === said.trim() || l.name.toLowerCase() === q);
  return exact.length ? exact : leads.filter((l) => q.length >= 2 && l.name.toLowerCase().includes(q));
}

export async function pagesView({ lead, ...about }: { lead?: string } & About, now = new Date()) {
  const { leads, readings, today, asOf } = await record(now);
  if (!asOf) return EMPTY;
  if (!lead && (about.ending ?? about.about ?? about.wants ?? about.triedAgain) && !filledIn(leads)) return NOT_READY;
  let chosen = readingList(leads, readings, today).filter((l) => inGroup(l, about, now));
  if (lead) {
    chosen = findLeads(leads, lead);
    if (!chosen.length) throw new LeadAskError(`No lead on record is called "${lead.trim().slice(0, 60)}". Someone new shows up within the hour.`);
    if (chosen.length > MANY) throw new LeadAskError(`"${lead.trim().slice(0, 60)}" fits ${chosen.length} leads. Give the full name.`);
  }
  const { byUserId } = await staff();
  const nameOf = (id?: string | null) => (id ? (byUserId.get(id)?.name ?? null) : null);
  // One conversation Kilo won't show must not keep the others back
  const unreadable: string[] = [];
  let why = "";
  const written = await mapLimit(chosen.slice(0, PAGES_AT_ONCE), CONCURRENCY, async (l) => {
    const { conversationId } = logOf(l);
    const reading = readings.get(l.id);
    try {
      const messages = conversationId ? await messagesOf(conversationId, 0, WHOLE_LOG) : [];
      return [{ ...leadPage(l, messages, nameOf, now, reading), lastRead: reading ? { at: reading.readAt.toISOString(), summary: reading.summary } : null }];
    } catch (err) {
      why = shortError(err);
      console.warn("[lead-record] a lead's messages could not be read:", why);
      unreadable.push(l.name);
      return [];
    }
  });
  const all = written.flat();
  if (!all.length && unreadable.length) throw new Error(`Kilo didn't show the messages of ${unreadable.length === 1 ? "that lead" : `any of ${unreadable.length} leads`}: ${why}`); // no name: this ends up in the log
  const pages: typeof all = [];
  for (let used = 0; pages.length < all.length; used += pages.at(-1)!.text.length) {
    if (pages.length && used + all[pages.length]!.text.length > PAGES_CHARS) break;
    pages.push(all[pages.length]!);
  }
  return { view: "pages" as const, asOf, pages, unreadable, left: chosen.length - pages.length - unreadable.length };
}

export async function fixesView(asked: { owner?: string; kind?: FixKind }, now = new Date()) {
  const { leads, readings, asOf } = await record(now);
  if (!asOf) return EMPTY;
  const owner = onRecord("owner", asked.owner, leads);
  const fixes = fixList(leads, readings, owner);
  return {
    view: "fixes" as const,
    asOf,
    owner: owner ?? null,
    leads: new Set(fixes.map((f) => f.kiloId)).size,
    counts: (Object.keys(FIXES) as FixKind[]).map((kind) => ({ kind, label: FIXES[kind], count: fixes.filter((f) => f.kind === kind).length })).filter((c) => c.count),
    fixes: fixes.filter((f) => !asked.kind || f.kind === asked.kind).map((f) => ({ ...f, url: contactUrl(f.kiloId) })),
  };
}

export interface GivenAnswers extends Answers {
  code: string;
  notALead?: boolean;
  summary: string;
}

/** Keep what was answered after reading pages. All of them, or none: a code nobody has is a mistake somewhere. */
export async function saveAnswers(given: GivenAnswers[], readBy: string, now = new Date()): Promise<{ saved: string[] }> {
  const rows = [];
  const names: string[] = [];
  for (const a of given) {
    const code = readCode(a.code);
    const found = code ? await leadsStarting(code.lead) : [];
    const [lead] = found;
    if (!code || !lead || found.length > 1 || code.readUpTo.getTime() > now.getTime() + 60_000) throw new LeadAskError(`"${a.code.slice(0, 40)}" isn't the code of a page from lead_pages. Copy it exactly from the page's first line.`);
    const summary = ownWords(a.summary);
    if (!summary) throw new LeadAskError(`The summary for ${a.code} is empty.`);
    rows.push({ leadId: lead.id, isLead: !a.notALead, wants: a.wants, blocker: a.blocker, interest: a.interest, promised: a.promised, summary: summary.slice(0, SUMMARY_KEPT), readUpTo: code.readUpTo, readBy: readBy.slice(0, 80) });
    names.push(lead.name);
  }
  await addReadings(rows);
  return { saved: names };
}
