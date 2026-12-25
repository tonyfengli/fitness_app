/**
 * Why leads join or don't, counted from the lead record by fixed rules: where each one stopped, what they
 * wanted and brought up, which class times people come to and join from, and what calling brings. No AI:
 * it finds the few leads a question is about, so an assistant only has to read those (lead_pages).
 * No network; tests in insights.test.ts.
 */

import type { Stop } from "../lead-record/funnel";
import type { LeadRow } from "../lead-record/store";
import type { Topic } from "../lead-record/words";
import { WANTS } from "../lead-record/facts";
import { logOf, notNowAt, saidNoAt, STOPS, stopOf, waitingOnUs } from "../lead-record/funnel";
import { TOPICS } from "../lead-record/words";
import { ptDay, ptHour } from "../kilo-leads-core";
import { aboutFrom, byDay, CALL_DAYS, dutiesOf, firstTry, overAt } from "./duties";
import { daysBetween, isWorkday, nowIn } from "./half-days";
import { callsTo } from "./scorecard";

/** Without a word for this many days, a lead has gone quiet */
export const QUIET_DAYS = 7;

/** How it stands with a lead. Everyone is in exactly one. */
export const ENDINGS = {
  joined: "Joined",
  said_no: "Said no or opted out",
  not_now: "Said not now, or trains elsewhere", // a person can try again later; a no is a no
  waiting: "Waiting on an answer from us",
  coming: "Has a visit booked",
  talking: "Heard from this past week",
  quiet: "Went quiet", // QUIET_DAYS or more without a word
  silent: "We reached out, they never answered",
  untouched: "Nobody has reached out by hand",
} as const;
export type Ending = keyof typeof ENDINGS;

const ms = (iso: string) => Date.parse(iso);

export function endingOf(l: LeadRow, now: Date): Ending {
  const log = logOf(l);
  const today = ptDay(now);
  if (l.joinedOn) return "joined";
  if (waitingOnUs(l)) return "waiting"; // also when they rang after opting out
  if (l.optedOut || saidNoAt(l)) return "said_no";
  if (l.nextVisitOn && l.nextVisitOn >= today) return "coming";
  if (notNowAt(l)) return "not_now";
  if (!l.talkedAt && !l.bookedOn) return l.reachedOutAt ? "silent" : "untouched";
  // Their side only: a call of ours nobody picks up, or a visit they missed, is no sign of them
  const theirs = log.touches.filter((t) => t.by === "them" || t.spoke).at(-1);
  const visit = log.visits.filter((v) => v.result === "came" || v.result === "unmarked").at(-1);
  const heard = [theirs?.at, visit?.at].flatMap((x) => (x ? [ptDay(x)] : [])).concat(l.bookedOn ?? []).sort().at(-1) ?? ptDay(l.cameInAt);
  return daysBetween(heard, today) < QUIET_DAYS ? "talking" : "quiet";
}

const SAME_TALK_MS = 12 * 3600 * 1000;
/**
 * On how many days somebody tried again by hand since a lead was last in touch, or since their last visit
 * was over or called off. The rest of that same talk isn't another try, nor is a word about the visit they
 * called off, nor the answer they were waiting for, however late it came: of someone who never said a word,
 * that is our first message or call. A text that never arrived is no try either.
 */
export function triesSince(l: LeadRow, now: Date): number {
  const { touches, visits } = logOf(l);
  const word = touches.filter((t) => t.by === "them" || t.spoke).at(-1);
  const ours = touches.slice(word ? touches.indexOf(word) + 1 : 0).filter((t) => !t.lost).map((t) => ms(t.at)); // whatever came after it
  const heard = word ? ms(word.at) : 0;
  const visit = visits.filter((v) => overAt(v) <= now.getTime()).sort((a, b) => aboutFrom(a) - aboutFrom(b)).at(-1);
  const waited = !word || (word.by === "them" && word.asks !== "no");
  const since = visit && aboutFrom(visit) > heard ? aboutFrom(visit) + (visit.result === "cancelled" ? SAME_TALK_MS : 0) : null;
  const from = since ?? (waited ? (ours[0] ?? 0) : heard) + SAME_TALK_MS;
  return new Set(ours.filter((t) => t > from).map((t) => ptDay(t))).size;
}
/** Where a lead can be tried again: they went quiet, or never answered */
const COLD: Ending[] = ["quiet", "silent"];

export const NEVER_SAID = "never_said";
export const WANTED = [...WANTS, NEVER_SAID] as const;
export type Wanted = (typeof WANTED)[number];
/** Which leads a question is about */
export interface Group {
  /** What they booked, ticked on a form or named in their own words. Someone can want two things. */
  wants?: Wanted;
  /** Something they brought up themselves */
  about?: Topic;
  ending?: Ending;
  at?: Stop;
  /** Only who went quiet or never answered: has somebody tried again by hand since? */
  triedAgain?: "yes" | "no";
  /** Only the people put into Kilo with a whole list at once. Without it they aren't counted. */
  oldList?: boolean;
}
const wanted = (l: LeadRow, w: Wanted) => {
  const { named } = logOf(l);
  return w === NEVER_SAID ? !l.wants && !named.length : l.wants === w || named.includes(w);
};
export const inGroup = (l: LeadRow, g: Group, now: Date): boolean =>
  (!g.wants || wanted(l, g.wants)) &&
  (!g.about || !!logOf(l).broughtUp[g.about]) &&
  (!g.ending || endingOf(l, now) === g.ending) &&
  (!g.at || stopOf(l, ptDay(now)) === g.at) &&
  (!g.oldList || l.loaded) &&
  (!g.triedAgain || (COLD.includes(endingOf(l, now)) && triesSince(l, now) > 0 === (g.triedAgain === "yes")));

// ---------------------------------------------------------------------------
// Where they stopped, and over what

export const countEndings = (leads: LeadRow[], now: Date) => {
  const counts = Object.fromEntries(Object.keys(ENDINGS).map((e) => [e, 0])) as Record<Ending, number>;
  for (const l of leads) counts[endingOf(l, now)]++;
  return counts;
};
/** How far they got, joining included in having come, and coming in having booked */
const far = (leads: LeadRow[]) => ({
  leads: leads.length,
  talked: leads.filter((l) => l.talkedAt).length,
  booked: leads.filter((l) => l.bookedOn ?? l.showedOn ?? l.joinedOn).length,
  came: leads.filter((l) => l.showedOn ?? l.joinedOn).length,
  joined: leads.filter((l) => l.joinedOn).length,
});
export type Far = ReturnType<typeof far>;

const LAST_THING_MS = 24 * 3600 * 1000;
/** They brought it up on the last day they wrote */
export const lastThing = (l: LeadRow, t: Topic) => {
  const { theirLastAt, broughtUp } = logOf(l);
  return !!theirLastAt && !!broughtUp[t] && ms(theirLastAt) - ms(broughtUp[t]) < LAST_THING_MS;
};

export function whereTheyStopped(leads: LeadRow[], now: Date) {
  const today = ptDay(now);
  const open = leads.filter((l) => !l.joinedOn);
  const wentQuiet = (group: LeadRow[]) => group.filter((l) => endingOf(l, now) === "quiet");
  const left = (group: LeadRow[], ending: Ending) => group.filter((l) => inGroup(l, { ending, triedAgain: "no" }, now)).length;
  const wrote = leads.filter((l) => logOf(l).theirMessages);
  return {
    endings: countEndings(leads, now),
    closedFor: closedFor(leads),
    /** Of those who went quiet or never answered: with how many nobody has tried again */
    notTriedAgain: { quiet: left(leads, "quiet"), silent: left(leads, "silent") },
    byStop: (Object.keys(STOPS) as Stop[]).map((stop) => ({ stop, ...countEndings(open.filter((l) => stopOf(l, today) === stop), now) })).filter(({ stop: _, ...counts }) => Object.values(counts).some(Boolean)),
    byWants: WANTED.map((w) => {
      const group = leads.filter((l) => wanted(l, w));
      return { wants: w, ...far(group), ownWords: w === NEVER_SAID ? 0 : group.filter((l) => logOf(l).named.includes(w)).length, endings: countEndings(group, now), notTriedAgain: left(group, "quiet") };
    }),
    // What a topic is to be compared with: whoever wrote could have brought it up
    wrote: { ...far(wrote), quiet: wentQuiet(wrote).length },
    topics: (Object.keys(TOPICS) as Topic[])
      .map((topic) => {
        const group = wrote.filter((l) => logOf(l).broughtUp[topic]);
        const quiet = wentQuiet(group);
        return { topic, ...far(group), quiet: quiet.length, lastThing: quiet.filter((l) => lastThing(l, topic)).length };
      })
      .filter((t) => t.leads)
      .sort((a, b) => b.leads - a.leads),
  };
}

/** What the closed cards say they were closed for, most first */
export function closedFor(leads: LeadRow[]): { reason: string; count: number }[] {
  const by = new Map<string, number>();
  for (const l of leads) { const reason = logOf(l).closed?.reason; if (reason) by.set(reason, (by.get(reason) ?? 0) + 1); }
  return [...by].map(([reason, count]) => ({ reason, count })).sort((a, b) => b.count - a.count || a.reason.localeCompare(b.reason));
}

/** The leads of a group, the ones who went quiet last first */
export const peopleIn = (leads: LeadRow[], g: Group, now: Date) => leads.filter((l) => inGroup(l, g, now)).sort((a, b) => (b.lastWordAt ?? b.cameInAt).getTime() - (a.lastWordAt ?? a.cameInAt).getTime());

// ---------------------------------------------------------------------------
// Class times

const WEEK = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const weekdayOf = (at: string) => WEEK[(new Date(`${ptDay(at)}T12:00:00Z`).getUTCDay() + 6) % 7]!;
const A_CLASS = "A class";
/** What they came for, going by what the visit is called */
const kindOfVisit = (what: string) => (/tour|open gym/i.test(what) ? "Open gym or a tour" : /personal/i.test(what) ? "Personal training" : A_CLASS);
const FIRST_CLASS = 4; // nothing starts before 4 AM: an appointment at 1 AM was meant for the afternoon

/** Everyone is counted once in a row, however often they came at that time */
export interface TimeRow {
  /** "5" for 5 AM, a weekday, or a kind of visit */
  key: string;
  booked: number;
  came: number;
  /** Their last visit before they joined was one of these */
  joined: number;
}

/** Classes by the hour, the weekday and one by one; open gym and tours apart, because nobody joins from a class time by coming on a tour */
export function classTimes(leads: LeadRow[]) {
  const visits = leads.flatMap((l) =>
    byDay(logOf(l).visits).map((v) => {
      const hour = ptHour(v.at);
      return { ...v, lead: l.kiloId, kind: kindOfVisit(v.what), weekday: weekdayOf(v.at), hour: hour < FIRST_CLASS ? hour + 12 : hour };
    }),
  );
  const joinedFrom = new Map<string, string>(); // lead → when that last visit was
  for (const l of leads) {
    const last = l.joinedOn && byDay(logOf(l).visits).filter((v) => v.result === "came" || v.result === "unmarked").at(-1);
    if (last) joinedFrom.set(l.kiloId, last.at);
  }
  type V = (typeof visits)[number];
  const people = (vs: V[]) => new Set(vs.map((v) => v.lead)).size;
  const rows = (of: V[], keyOf: (v: V) => string): TimeRow[] =>
    [...new Set(of.map(keyOf))].map((key) => {
      const mine = of.filter((v) => keyOf(v) === key);
      return { key, booked: people(mine), came: people(mine.filter((v) => v.result === "came" || joinedFrom.get(v.lead) === v.at)), joined: people(mine.filter((v) => joinedFrom.get(v.lead) === v.at)) };
    });
  const byHour = (of: V[]) => rows(of, (v) => String(v.hour)).sort((a, b) => Number(a.key) - Number(b.key));
  const classes = visits.filter((v) => v.kind === A_CLASS);
  return {
    byHour: byHour(classes),
    byWeekday: rows(classes, (v) => v.weekday).sort((a, b) => WEEK.indexOf(a.key) - WEEK.indexOf(b.key)),
    bySlot: rows(classes, (v) => `${v.weekday} ${v.hour}`).filter((r) => r.came > 1 || r.joined).sort((a, b) => b.joined - a.joined || b.came - a.came || a.key.localeCompare(b.key)),
    toursByHour: byHour(visits.filter((v) => v.kind !== A_CLASS)),
    byKind: rows(visits, (v) => v.kind).sort((a, b) => b.booked - a.booked),
    joined: leads.filter((l) => l.joinedOn).length,
    joinedWithoutVisit: leads.filter((l) => l.joinedOn && !joinedFrom.has(l.kiloId)).length,
  };
}

// ---------------------------------------------------------------------------
// What calling brings

export interface Rate {
  key: string;
  calls: number;
  answered: number;
}
export type Outcome = { key: string } & Far;

/** Leads younger than this are left out where results are compared: they haven't had the time */
export const SETTLED_DAYS = 10;
const FIRST = { called: "called", written: "only written to", nothing: "nothing" } as const;
const SPEEDS: [string, number][] = [["within 10 minutes", 10], ["within the hour", 60], ["within 4 hours", 240], ["within a day", 1440], ["later", Infinity]]; // up to so many minutes
const median = (xs: number[]) => (xs.length ? [...xs].sort((a, b) => a - b)[Math.floor((xs.length - 1) / 2)]! : null);

export function whatCallingBrings(leads: LeadRow[], now: Date) {
  const calls = leads.flatMap((l) => callsTo(l).map((c, i) => ({ ...c, nth: i + 1 })));
  const rates = (keyOf: (c: (typeof calls)[number]) => string): Rate[] => {
    const by = new Map<string, Rate>();
    for (const c of calls) {
      const key = keyOf(c);
      const rate = by.get(key) ?? { key, calls: 0, answered: 0 };
      by.set(key, { key, calls: rate.calls + 1, answered: rate.answered + Number(c.answered) });
    }
    return [...by.values()];
  };

  // Leads who hadn't been in touch when their first call was due, by what they got in that half-day before
  // they were. Not by how many calls they got in all: whoever answers soon gets fewer, so that would say
  // calling does harm.
  const until = nowIn(now.getTime());
  const old = (l: LeadRow) => now.getTime() - l.cameInAt.getTime() >= SETTLED_DAYS * 24 * 3600 * 1000;
  const compared = leads.filter((l) => !l.loaded && old(l));
  const tries = compared.map((l) => ({ l, got: firstTry(l, now.getTime()) }));
  const byFirst = (Object.keys(FIRST) as (keyof typeof FIRST)[]).map((got) => ({ key: FIRST[got], ...far(tries.filter((x) => x.got === got).map((x) => x.l)) }));
  const due = compared.map((l) => ({ calls: dutiesOf(l, now, until).filter((d) => d.kind === "new") })).filter((x) => x.calls.length);
  const made = due.map((x) => x.calls.filter((d) => d.status === "done").length);
  const callsGot = ["none", "one", "two", "three or more"].map((key, n) => ({ key, leads: made.filter((m) => Math.min(3, m) === n).length }));

  // How soon somebody got in touch by hand with a lead who came in without writing or ringing
  const wordless = compared.filter((l) => logOf(l).firstBy !== "them");
  const minutes = (l: LeadRow) => {
    const first = logOf(l).touches.find((t) => t.by === "us");
    return first ? (ms(first.at) - l.cameInAt.getTime()) / 60_000 : null;
  };
  const bySpeed = SPEEDS.map(([key, to], i) => ({ key, ...far(wordless.filter((l) => { const m = minutes(l); return m !== null && m < to && (i === 0 || m >= SPEEDS[i - 1]![1]); })) }));
  bySpeed.push({ key: "never", ...far(wordless.filter((l) => minutes(l) === null)) });

  // How long somebody who wrote or rang waited, on working days between 8 and 6
  const waits: number[] = [];
  for (const l of leads) {
    let asked: string | null = null;
    for (const t of logOf(l).touches) {
      if (t.by === "them" && t.asks === "yes") asked ??= t.at;
      else if (t.refused) asked = null;
      else if (asked && (t.by === "us" || (t.how === "call" && t.asks === "no"))) {
        if (isWorkday(ptDay(asked)) && ptHour(asked) >= 8 && ptHour(asked) < 18) waits.push((ms(t.at) - ms(asked)) / 60_000);
        asked = null;
      }
    }
  }
  return {
    calls: calls.length,
    answered: calls.filter((c) => c.answered).length,
    byHour: rates((c) => String(ptHour(c.at))).sort((a, b) => Number(a.key) - Number(b.key)),
    byWeekday: rates((c) => weekdayOf(c.at)).sort((a, b) => WEEK.indexOf(a.key) - WEEK.indexOf(b.key)),
    byTry: rates((c) => (c.nth > CALL_DAYS * 2 ? "7 or later" : String(c.nth))).sort((a, b) => parseInt(a.key) - parseInt(b.key)),
    byFirst: byFirst.filter((r) => r.leads),
    callsGot,
    bySpeed: bySpeed.filter((r) => r.leads),
    answers: { count: waits.length, medianMinutes: median(waits) === null ? null : Math.round(median(waits)!), withinHour: waits.filter((m) => m <= 60).length },
  };
}
