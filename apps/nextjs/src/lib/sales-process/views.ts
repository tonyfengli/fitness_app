/**
 * The sales process as answers: the list on the board in Kilo, how it went through a day or longer, how the follow-up
 * went, and why leads join or don't. For /api/agent/sales-process and the tools call_list, call_list_history,
 * sales_scorecard and lead_insights. The rules are in board.ts, day-lines.ts, history.ts, duties.ts, scorecard.ts and insights.ts; this
 * file fetches what they need. Read-only.
 */

import type { OnRecord } from "../lead-record/fresh";
import type { LeadRow } from "../lead-record/store";
import type { Group } from "./insights";
import type { By } from "./scorecard";
import type { Topic } from "../lead-record/words";
import { contactUrl } from "../kilo";
import { addDays, dayRange, ptDay, ptInstant } from "../kilo-leads-core";
import { LeadAskError } from "../lead-record/answers";
import { freshLeads } from "../lead-record/fresh";
import { filledIn, lineOf, logOf, needsReading } from "../lead-record/funnel";
import { lastChecked, latestReadings, savedLeads } from "../lead-record/store";
import { NOT_READY } from "../lead-record/views";
import { columnsOf, lineFor, shownName } from "./board";
import { linesAt, linesNow } from "./day-lines";
import { AGREED, daysBetween } from "./half-days";
import { classTimes, countEndings, endingOf, lastThing, peopleIn, triesSince, whatCallingBrings, whereTheyStopped } from "./insights";
import { HISTORY_BEGINS, stretch } from "./history";
import { monday, scorecard } from "./scorecard";

const PEOPLE = 40; // names in one answer about a group
const PEOPLE_TO_TRY = 150; // when the names are what was asked for: who to try again, or the old list

const cardedOf = (people: OnRecord[]) => people.map(({ kiloId, log }) => ({ kiloId, moves: log.moves, touches: log.touches, goneAt: log.cardGoneAt }));

/** The sales list, read from Kilo now. When Kilo doesn't answer there is none: an older one would be wrong and look right. */
export async function listView() {
  const { board, people, unread } = await freshLeads(ptInstant(ptDay(Date.now())));
  const columns = columnsOf({ stages: board.stages, cards: board.cards.filter((c) => c.status === "open") });
  const now = new Date();
  return {
    view: "list" as const,
    asOf: now.toISOString(),
    columns: linesNow(columns, cardedOf(people), now.getTime()).map(({ leads, ...line }) => ({ ...line, leads: leads.map((l) => ({ ...l, url: contactUrl(l.kiloId), isUnread: unread.includes(l.kiloId) })) })),
  };
}

const HISTORY_DAYS = 31; // in one answer
const HISTORY_PEOPLE = 60; // told one by one in one answer
const DAY_TIMES = ["09:00", "12:00", "14:00", "16:00"]; // the list at these times, when none are asked for
const LONGER_TIMES = ["09:00", "17:00"];
/**
 * The list over a day or longer: at each of `times`, who came on and left in between, where they went and what was done with
 * them, each with what the lead record knows. The moves are Kilo's, up to this second; the rest can be an hour old.
 */
export async function historyView(asked: { day?: string; from?: string; to?: string; times?: string[] }, now = new Date()) {
  const today = ptDay(now);
  if (asked.day && (asked.from ?? asked.to)) throw new LeadAskError("Pass either day, or from and to, not both.");
  const to = asked.day ?? asked.to ?? today;
  const from = asked.day ?? asked.from ?? to;
  if (from > to || to > today) throw new LeadAskError("from must be on or before to, and neither can be in the future.");
  if (from < HISTORY_BEGINS) throw new LeadAskError(`The list's history begins on ${HISTORY_BEGINS}. Ask from that day on.`);
  if (daysBetween(from, to) >= HISTORY_DAYS) throw new LeadAskError(`At most ${HISTORY_DAYS} days at a time.`);
  const start = dayRange(from).start;
  const end = Math.min(dayRange(to).end, now.getTime());
  const [{ board, people, unread }, readings] = await Promise.all([freshLeads(start), latestReadings()]);
  columnsOf({ stages: board.stages, cards: [] }); // a column that was renamed is said, as on the list itself
  const all = cardedOf(people);
  const days = Array.from({ length: daysBetween(from, to) + 1 }, (_, i) => addDays(from, i));
  const instant = (day: string, time: string) => ptInstant(day, Number(time.slice(0, 2))) + Number(time.slice(3)) * 60_000;
  const times = [...new Set(asked.times ?? (days.length === 1 ? DAY_TIMES : LONGER_TIMES))].sort();
  const moments = days.flatMap((day) => times.map((time) => instant(day, time))).filter((t) => t <= now.getTime());
  if (to === today && !asked.times) moments.push(now.getTime());
  const { people: listed, ...whole } = stretch(all, start, end, ptDay);
  const byId = new Map(people.map((p) => [p.kiloId, p]));
  const columnName = new Map(board.stages.map((s) => [s.id, s.name]));
  return {
    view: "history" as const,
    asOf: now.toISOString(),
    begins: HISTORY_BEGINS,
    fromDay: from,
    toDay: to,
    soFar: to === today,
    snapshots: moments.map((t) => ({ at: new Date(t).toISOString(), columns: linesAt(all, t) })),
    ...whole,
    days: days.length === 1 ? null : days.map((day) => {
      const { people: _, ...one } = stretch(all, dayRange(day).start, Math.min(dayRange(day).end, now.getTime()), ptDay);
      return { day, ...one };
    }),
    count: listed.length,
    people: listed.slice(0, HISTORY_PEOPLE).map((p) => {
      const { lead, card, log } = byId.get(p.kiloId)!;
      // Their words as they are now; the rest as the hourly job left it
      const l = lead && { ...lead, log: { ...log }, lastWordAt: log.lastWordAt ? new Date(log.lastWordAt) : null, lastWordBy: log.lastWordBy, talkedAt: lead.talkedAt ?? (log.talkedAt ? new Date(log.talkedAt) : null) };
      const cardNow = card ? (columnName.get(card.stageId) ?? "unknown column") : null;
      return {
        ...p,
        name: card ? shownName(card) : (l?.name ?? "No name"),
        url: contactUrl(p.kiloId),
        cardNow: card && { column: cardNow, status: card.status, onList: !!lineFor(cardNow!, card.status) },
        broughtUp: Object.keys(log.broughtUp) as Topic[],
        saidNo: log.saidNo,
        lastWord: log.lastWordAt && log.lastWordBy ? { at: log.lastWordAt, by: log.lastWordBy } : null,
        // From the hourly record: nothing yet for somebody who came in since
        lead: l && {
          ...lineOf(l, readings.get(l.id), today),
          leftOut: l.leftOut,
          bookedOn: l.bookedOn,
          showedOn: l.showedOn,
          noShowOn: l.noShowOn,
          joinedOn: l.joinedOn,
          starred: log.starred,
          canCall: log.canCall,
          undelivered: log.undelivered,
          reason: log.closed?.reason ?? null,
          notes: (log.tab?.notes.length ?? 0) + log.comments.length,
          taskDue: log.tasks.map((t) => t.due).sort()[0] ?? null,
        },
      };
    }),
    unread: unread.length,
  };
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
