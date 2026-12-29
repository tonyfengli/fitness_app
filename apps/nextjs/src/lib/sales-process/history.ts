/**
 * The sales list over time (Tony, December 28, 2026): what it looked like at any moment, who came onto it, who left and
 * where they went, and what was done with them meanwhile. Worked out from the moves Kilo writes down for every card, by the
 * same rule as the list itself (board.ts), so any moment can be worked out again later. No network; tests in history.test.ts.
 */

import type { CardMove, Touch } from "../lead-record/facts";
import { lineFor, TITLES } from "./board";

/** The first day it can be asked about: a week before it was built, and every day since */
export const HISTORY_BEGINS = "2026-12-21";

export interface Carded {
  kiloId: string;
  moves: CardMove[];
  touches: Touch[];
  /** When the card was found deleted */
  goneAt: string | null;
}

/** How a card stood from a moment on */
interface Step {
  at: number;
  /** The line of the list it was on, or null */
  line: string | null;
  column: string;
  status: string;
}

/** Every way their card stood, oldest first. With more than one card, they are on the list as long as one of them is. */
export function stepsOf({ moves, goneAt }: Pick<Carded, "moves" | "goneAt">): Step[] {
  const cards = new Map<string, string | null>();
  const steps: Step[] = [];
  const add = (at: number, m: CardMove, column: string, status: string) => {
    const own = lineFor(column, status);
    cards.set(m.card, own);
    steps.push({ at, line: own ?? [...cards.values()].find(Boolean) ?? null, column, status });
  };
  for (const m of [...moves].sort((a, b) => Date.parse(a.at) - Date.parse(b.at))) {
    // The log doesn't go back to where it was made: it was open in the column it came from
    if (!cards.has(m.card) && m.from) add(-Infinity, m, m.from, "open");
    add(Date.parse(m.at), m, m.to, m.status);
  }
  const last = steps.at(-1);
  if (goneAt && last) steps.push({ at: Math.max(Date.parse(goneAt), last.at), line: null, column: last.column, status: "deleted" });
  return steps;
}
const at = (steps: Step[], t: number) => steps.filter((s) => s.at <= t).at(-1) ?? null;

/** Where a card that left the list went, in the words of the board */
export const wentTo = ({ status, column }: Pick<Step, "status" | "column">) =>
  status === "open" ? column : status === "deleted" ? "card taken off the board" : status === "won" ? "marked Won" : `marked ${status.charAt(0).toUpperCase()}${status.slice(1)}`;

export interface OnList {
  kiloId: string;
  /** The line they were on when the time began; null when they came on later */
  startedOn: string | null;
  /** Since when they were on the list at the start, or when they came on. Null: longer than Kilo's log goes back. */
  since: string | null;
  /** Every change of line in that time, the ones off the list included */
  path: { at: string; to: string; onList: boolean }[];
  /** Null while they are on it */
  left: { at: string; to: string } | null;
  /** The line they are on when the time ends */
  endedOn: string | null;
  /** Every time either side got in touch in that time, automatic messages aside */
  touches: Touch[];
  /** Whether we called or wrote on the day they left it, as far as Kilo shows; null while they are on it */
  touchedThatDay: boolean | null;
  /** The same for the whole time they were on it before they left, from the day they came on to the end of the day they left */
  touchedAtAll: boolean | null;
}
export interface Stretch {
  from: string;
  to: string;
  atStart: number;
  cameOn: number;
  left: number;
  atEnd: number;
  leftTo: { to: string; count: number }[];
  work: { calls: number; pickedUp: number; messages: number; theyWrote: number; theyCalled: number; leftUntouched: number; neverTouched: number };
  people: OnList[];
}

/** The number on each line at one moment */
export function countsAt(all: Carded[], t: number): { title: string; count: number }[] {
  const lines = all.map((c) => at(stepsOf(c), t)?.line);
  return TITLES.map((title) => ({ title, count: lines.filter((l) => l === title).length }));
}

/** What happened to the list from one moment to another. Everyone who was on it at any time in between is in `people`. */
export function stretch(all: Carded[], from: number, to: number, dayOf: (at: number) => string): Stretch {
  const people = all.flatMap((c): OnList[] => {
    const steps = stepsOf(c);
    const began = at(steps, from);
    const within = steps.filter((s) => s.at > from && s.at <= to);
    if (!began?.line && !within.some((s) => s.line)) return [];
    const path: OnList["path"] = [];
    let line = began?.line ?? null;
    let left: OnList["left"] = null;
    let cameOnAt: number | null = null;
    for (const s of within) {
      if (s.line === line) continue;
      const when = new Date(s.at).toISOString();
      path.push({ at: when, to: s.line ?? wentTo(s), onList: !!s.line });
      left = s.line ? null : { at: when, to: wentTo(s) };
      if (s.line) cameOnAt ??= s.at;
      line = s.line;
    }
    // Back from a moment on the list to when they came onto it
    const cameOn = (step: Step) => {
      let i = steps.indexOf(step);
      while (i > 0 && steps[i - 1]!.line) i--;
      return steps[i]!.at;
    };
    const sinceAt = began?.line ? cameOn(began) : cameOnAt;
    const lastOn = left && steps.filter((s) => s.line && s.at <= Date.parse(left.at)).at(-1);
    const touches = c.touches.filter((t) => Date.parse(t.at) > from && Date.parse(t.at) <= to);
    const leftOn = left && dayOf(Date.parse(left.at));
    const isOurs = (t: Touch) => t.by === "us" || (!!t.spoke && t.asks !== "yes"); // a talk, not a voicemail they left
    // From the day they came onto it: the call that put them there counts
    const onAt = lastOn ? cameOn(lastOn) : -Infinity;
    const onSince = Number.isFinite(onAt) ? dayOf(onAt) : "";
    return [
      {
        kiloId: c.kiloId,
        startedOn: began?.line ?? null,
        since: sinceAt !== null && Number.isFinite(sinceAt) ? new Date(sinceAt).toISOString() : null,
        path,
        left,
        endedOn: line,
        touches,
        touchedThatDay: leftOn ? c.touches.some((t) => isOurs(t) && dayOf(Date.parse(t.at)) === leftOn) : null,
        touchedAtAll: leftOn ? c.touches.some((t) => isOurs(t) && dayOf(Date.parse(t.at)) >= onSince && dayOf(Date.parse(t.at)) <= leftOn) : null,
      },
    ];
  });
  const gone = people.flatMap((p) => p.left ?? []);
  const leftTo = new Map<string, number>();
  for (const { to: where } of gone) leftTo.set(where, (leftTo.get(where) ?? 0) + 1);
  const touches = people.flatMap((p) => p.touches);
  const count = (test: (t: Touch) => boolean) => touches.filter(test).length;
  return {
    from: new Date(from).toISOString(),
    to: new Date(to).toISOString(),
    atStart: people.filter((p) => p.startedOn).length,
    cameOn: people.filter((p) => !p.startedOn).length,
    left: gone.length,
    atEnd: people.filter((p) => p.endedOn).length,
    leftTo: [...leftTo].map(([where, n]) => ({ to: where, count: n })).sort((a, b) => b.count - a.count || a.to.localeCompare(b.to)),
    work: {
      calls: count((t) => t.by === "us" && t.how === "call"),
      pickedUp: count((t) => t.by === "us" && t.how === "call" && !!t.spoke),
      messages: count((t) => t.by === "us" && t.how !== "call"),
      theyWrote: count((t) => t.by === "them" && t.how !== "call"),
      theyCalled: count((t) => t.by === "them" && t.how === "call"),
      leftUntouched: people.filter((p) => p.touchedThatDay === false).length,
      neverTouched: people.filter((p) => p.touchedAtAll === false).length,
    },
    people: people.sort((a, b) => Number(!!b.left) - Number(!!a.left) || (a.left?.at ?? a.since ?? "").localeCompare(b.left?.at ?? b.since ?? "")),
  };
}
