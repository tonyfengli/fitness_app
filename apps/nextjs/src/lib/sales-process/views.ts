/**
 * The sales process as answers: who to call now, how the follow-up went, and why leads join or don't.
 * For /api/agent/sales-process and the tools call_list, sales_scorecard and lead_insights. The rules are
 * in call-list.ts, duties.ts, scorecard.ts and insights.ts; this file fetches what they need. Read-only.
 */

import type { KiloMessage } from "../kilo-leads-core";
import type { KiloNote } from "../kilo-notes";
import type { Note } from "../lead-record/notes";
import type { LeadRow } from "../lead-record/store";
import type { CallList, OnList } from "./call-list";
import type { Half } from "./half-days";
import type { Group } from "./insights";
import type { By } from "./scorecard";
import type { Topic } from "../lead-record/words";
import { shortError } from "../error-text";
import { contactUrl } from "../kilo";
import { CONCURRENCY, mapLimit, messagesOf, notesOn, staff, tasksOn } from "../kilo-leads";
import { addDays, kindOf, ptDay } from "../kilo-leads-core";
import { LeadAskError } from "../lead-record/answers";
import { filledIn, lineOf, logOf, needsReading } from "../lead-record/funnel";
import { notesFrom } from "../lead-record/notes";
import { latestThatFit, ownWords } from "../lead-record/own-words";
import { lastChecked, latestReadings, savedLeads } from "../lead-record/store";
import { leadsNow } from "../lead-record/sync";
import { NOT_READY } from "../lead-record/views";
import { callList } from "./call-list";
import { AGREED, daysBetween, next, nowIn, startOf } from "./half-days";
import { classTimes, countEndings, endingOf, lastThing, peopleIn, triesSince, whatCallingBrings, whereTheyStopped } from "./insights";
import { monday, scorecard } from "./scorecard";

const LIVE_MS = 35_000; // a page has 50 seconds: past this the saved record has to do
const WORDS_MS = 10_000; // then for everyone's last words, notes and tasks together: past this the list goes without
const WORDS_OF = 40; // people whose last words and notes are fetched for one list
const WORDS = 200; // characters of them, or of a task
const NOTE = 400; // characters of a note
const PEOPLE = 40; // names in one answer about a group
const PEOPLE_TO_TRY = 150; // when the names are what was asked for: who to try again, or the old list

async function within<T>(ms: number, work: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error(`not done after ${ms / 1000} seconds`)), ms)));
  return Promise.race([work, tooSlow]).finally(() => clearTimeout(timer));
}

/** Everyone as they stand this minute; when Kilo or GymMaster doesn't answer in time, as they were after the last run of the job */
async function everyoneNow(now: Date) {
  const readings = await latestReadings();
  try {
    const { rows, saved, unreadable } = await within(LIVE_MS, leadsNow(now));
    const readingOf = new Map(saved.map((l) => [l.kiloId, readings.get(l.id)]));
    return { live: true, asOf: now, unreadable, readingOf, leads: rows };
  } catch (err) {
    console.warn("[sales-process] the list is made from the saved record:", shortError(err));
    const saved = await savedLeads();
    const readingOf = new Map(saved.map((l) => [l.kiloId, readings.get(l.id)]));
    return { live: false, asOf: lastChecked(saved), unreadable: 0, readingOf, leads: saved };
  }
}

/** What they wrote last and when, or everything since it started waiting on us. Null when Kilo doesn't show it. */
async function lastWords({ conversationId, theirLastAt, reasons: { waiting } }: OnList): Promise<{ said: string; saidAt: string } | null> {
  if (!conversationId || !theirLastAt) return null;
  const from = waiting?.since && waiting.since < theirLastAt ? waiting.since : theirLastAt;
  try {
    const said = (await messagesOf(conversationId, Date.parse(from)))
      .filter((m) => m.direction === "inbound" && m.dateAdded >= from && !["call", "note", null].includes(kindOf(m)))
      .sort((a, b) => a.dateAdded.localeCompare(b.dateAdded))
      .map((m) => ownWords(m.body))
      .filter(Boolean);
    return said.length ? { said: latestThatFit(said, WORDS), saidAt: theirLastAt } : null;
  } catch (err) {
    console.warn("[sales-process] a lead's last words could not be read:", shortError(err));
    return null;
  }
}

type NameOf = (id?: string | null) => string | null;
/** The last note about them, from their Notes tab or the conversation. Null when there is none. */
async function lastNote({ kiloId, conversationId, commentAt }: Pick<OnList, "kiloId" | "conversationId" | "commentAt">, nameOf: NameOf): Promise<Note | null> {
  const last = (tab: KiloNote[], messages: KiloMessage[] = []) => notesFrom(tab, messages.filter((m) => kindOf(m) === "note"), nameOf).filter((n) => !n.copied).at(-1) ?? null;
  const tab = await notesOn(kiloId);
  const onTab = last(tab);
  // Most notes are in both places: the conversation is only fetched for a comment that is newer
  if (!conversationId || !commentAt || (onTab && onTab.at >= commentAt)) return onTab;
  return last(tab, await messagesOf(conversationId, Date.parse(commentAt)));
}

/** A task as Kilo has it now: its words, or null when it was ticked off since the last run. When Kilo doesn't say, it stands. */
async function taskNow({ kiloId, reasons: { task } }: OnList): Promise<{ title: string } | null> {
  try {
    const found = (await tasksOn(kiloId)).find((t) => t.id === task!.task);
    return found && !found.completed ? { title: latestThatFit([ownWords(found.title ?? "")], WORDS) } : null;
  } catch {
    return { title: "" };
  }
}

export async function callsView(asked: { half?: Half }, now = new Date()) {
  const { live, asOf, unreadable, readingOf, leads } = await everyoneNow(now);
  if (!asOf || !filledIn(leads)) return NOT_READY;
  const at = now.getTime();
  const list: CallList = callList(leads, now, asked.half ? next(asked.half, at) : nowIn(at));
  const ahead = startOf(list.for) > at; // whoever is reached before then drops off
  const withWords = new Set(list.people.slice(0, WORDS_OF));
  const until = Date.now() + WORDS_MS;
  const soon = async <T>(work: () => Promise<T>, otherwise: T): Promise<T> => {
    const left = until - Date.now();
    return left > 0 ? within(left, work()).catch(() => otherwise) : otherwise;
  };
  const { byUserId } = await soon<{ byUserId: Map<string, { name: string }> }>(staff, { byUserId: new Map() }); // without it a note is still shown, only not whose it is
  const nameOf: NameOf = (id) => (id ? (byUserId.get(id)?.name ?? null) : null);
  /** Whose notes Kilo didn't show in time: no note on the list then says nothing */
  let notesUnread = 0;
  // Written since the last run of the job: then it isn't missing any more
  const noNote = (await mapLimit(list.noNote.slice(0, WORDS_OF), CONCURRENCY, async (n) => ((await soon(async () => (await lastNote({ ...n, conversationId: null, commentAt: null }, nameOf))?.at ?? "", "")) > n.at ? [] : [n]))).flat();
  const people = (
    await mapLimit(list.people, CONCURRENCY, async (p) => {
      const { task, ...others } = p.reasons;
      const open = task ? await soon(() => taskNow(p), { title: "" }) : null;
      if (task && !open && p.spot === "task") return [];
      const { conversationId: _, theirLastAt: __, commentAt: ___, ...shown } = p;
      const known = p.spot !== "new" || !!p.commentAt; // nobody has talked to someone new yet
      const note = known ? await soon<Note | null | undefined>(() => (withWords.has(p) ? lastNote(p, nameOf) : Promise.resolve(undefined)), undefined) : null;
      if (note === undefined) notesUnread++;
      return [
        {
          ...shown,
          reasons: open ? p.reasons : others,
          taskTitle: open?.title ? open.title : null,
          ...((withWords.has(p) ? await soon(() => lastWords(p), null) : null) ?? { said: null, saidAt: null }),
          lastNote: note ? { at: note.at, by: note.by, text: latestThatFit([note.text], NOTE) } : null,
          readBefore: readingOf.get(p.kiloId)?.summary ?? null,
          url: contactUrl(p.kiloId),
        },
      ];
    })
  ).flat();
  const linked = <T extends { kiloId: string }>(some: T[]) => some.map((x) => ({ ...x, url: contactUrl(x.kiloId) }));
  return { view: "calls" as const, asOf: asOf.toISOString(), live, unreadable, ahead, notesUnread, ...list, people, noNote: linked(noNote), visitsAhead: linked(list.visitsAhead), optional: linked(list.optional), toMoveOn: linked(list.toMoveOn), toTickOff: linked(list.toTickOff) };
}

/** The saved leads that count, for the answers about the past: up to an hour old */
async function counted(now: Date) {
  const [saved, readings] = await Promise.all([savedLeads(), latestReadings()]);
  const leads = saved.filter((l) => !l.leftOut);
  return { leads, readings, today: ptDay(now), asOf: filledIn(saved) ? (lastChecked(saved)?.toISOString() ?? null) : null };
}

const MOST_DAYS: Record<By, number> = { day: 31, week: 366, month: 366 };
/** Without a first day: the last seven days, four weeks or three months */
const defaultFrom = (to: string, by: By) => (by === "day" ? addDays(to, -6) : by === "week" ? addDays(monday(to), -21) : `${addDays(`${to.slice(0, 7)}-01`, -40).slice(0, 7)}-01`);
export async function scorecardView(asked: { from?: string; to?: string; by?: By; names?: boolean }, now = new Date()) {
  const { leads, today, asOf } = await counted(now);
  if (!asOf) return NOT_READY;
  const by = asked.by ?? "day";
  const to = asked.to && asked.to < today ? asked.to : today;
  const from = asked.from ?? defaultFrom(to, by);
  if (from > to) throw new LeadAskError("from must be on or before to, and not in the future.");
  if (daysBetween(from, to) >= MOST_DAYS[by]) throw new LeadAskError(by === "day" ? "Day by day covers up to 31 days. Ask by week or month for a longer time." : "At most a year at a time.");
  const { slips, ...card } = scorecard(leads, { from, to, by }, now);
  return { view: "scorecard" as const, asOf, by, agreed: AGREED, ...card, slips: asked.names ? slips.map((s) => ({ ...s, url: contactUrl(s.kiloId) })) : null };
}

/** Why leads join or don't. With a group, also who is in it: who went quiet last comes first. */
export async function stoppedView(group: Group, now = new Date()) {
  const { leads, readings, today, asOf } = await counted(now);
  if (!asOf) return NOT_READY;
  const [own, oldList] = [false, true].map((loaded) => leads.filter((l) => l.loaded === loaded)) as [LeadRow[], LeadRow[]]; // when the ones from the old list came in isn't known
  const asked = Object.values(group).some(Boolean);
  const people = asked ? peopleIn(group.oldList ? oldList : own, group, now) : [];
  return {
    view: "stopped" as const,
    asOf,
    ...whereTheyStopped(own, now),
    oldList: { count: oldList.length, endings: countEndings(oldList, now) },
    group: asked
      ? {
          ...group,
          count: people.length,
          endings: countEndings(people, now),
          /** Of those who went quiet: with the topic asked about in the last thing they wrote */
          lastThing: group.about ? people.filter((l) => endingOf(l, now) === "quiet" && lastThing(l, group.about!)).length : null,
          unread: people.filter((l) => needsReading(l, readings.get(l.id))).length,
          people: people.slice(0, group.oldList || group.triedAgain ? PEOPLE_TO_TRY : PEOPLE).map((l) => {
            const { broughtUp, canCall, undelivered } = logOf(l);
            const topics = Object.keys(broughtUp) as Topic[];
            return { ...lineOf(l, readings.get(l.id), today), ending: endingOf(l, now), triesSince: triesSince(l, now), canCall, undelivered, broughtUp: topics, lastThing: topics.filter((t) => lastThing(l, t)), url: contactUrl(l.kiloId) };
          }),
        }
      : null,
  };
}

export async function classTimesView(now = new Date()) {
  const { leads, asOf } = await counted(now);
  return asOf ? { view: "class_times" as const, asOf, ...classTimes(leads) } : NOT_READY;
}

export async function callingView(now = new Date()) {
  const { leads, asOf } = await counted(now);
  return asOf ? { view: "calling" as const, asOf, ...whatCallingBrings(leads, now) } : NOT_READY;
}
