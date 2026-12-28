/**
 * The sales process as answers: the list on the board in Kilo, how the follow-up went, and why leads join or
 * don't. For /api/agent/sales-process and the tools call_list, sales_scorecard and lead_insights. The rules are
 * in board.ts, duties.ts, scorecard.ts and insights.ts; this file fetches what they need. Read-only.
 */

import type { LeadRow } from "../lead-record/store";
import type { Group } from "./insights";
import type { By } from "./scorecard";
import type { Topic } from "../lead-record/words";
import { contactUrl } from "../kilo";
import { openBoard } from "../kilo-leads";
import { addDays, ptDay } from "../kilo-leads-core";
import { LeadAskError } from "../lead-record/answers";
import { filledIn, lineOf, logOf, needsReading } from "../lead-record/funnel";
import { lastChecked, latestReadings, savedLeads } from "../lead-record/store";
import { NOT_READY } from "../lead-record/views";
import { columnsOf } from "./board";
import { AGREED, daysBetween } from "./half-days";
import { classTimes, countEndings, endingOf, lastThing, peopleIn, triesSince, whatCallingBrings, whereTheyStopped } from "./insights";
import { monday, scorecard } from "./scorecard";

const PEOPLE = 40; // names in one answer about a group
const PEOPLE_TO_TRY = 150; // when the names are what was asked for: who to try again, or the old list

/** The sales list, read from Kilo now. When Kilo doesn't answer there is none: an older one would be wrong and look right. */
export async function listView() {
  const columns = columnsOf(await openBoard());
  return { view: "list" as const, asOf: new Date().toISOString(), columns: columns.map(({ title, leads }) => ({ title, leads: leads.map((l) => ({ ...l, url: contactUrl(l.kiloId) })) })) };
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
