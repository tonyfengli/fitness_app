/**
 * The shift thread as one thing to ask: which shift is on, what is to be sent by now, and what happens with an
 * answer. It looks things up, lets the rules (talk.ts, tell.ts, memory.ts) work, and writes down the outcome.
 * With no source for real shifts there are none: then only a practice answers.
 */

import type { HalfDay } from "../sales-process/half-days";
import type { Source, Trace } from "./sources";
import type { Seen, State } from "./talk";
import type * as store from "./store";
import type { Told } from "./tell";
import type { Candidate, Item, Result, SentText, Shift } from "./types";
import { mapLimit } from "../kilo-leads";
import { ptDay, ptInstant } from "../kilo-leads-core";
import { shortError } from "../error-text";
import { isWorkday } from "../sales-process/half-days";
import { pick } from "./list";
import { remember } from "./memory";
import { seenBy } from "./sources";
import { arrive, begin, busy, due, handOver, heard, look, more, putOff, toDo, untold, whatNext } from "./talk";
import { draftOf, find, hear, question, settled, TellError } from "./tell";
import { dayAhead, shiftAt, timeOf, timesOf } from "./times";
import { keyOf } from "./types";
import { whatKiloShows } from "./words";

export type Store = Pick<typeof store, "shiftOn" | "practiceOn" | "startShift" | "changeShift" | "pastShifts">;
/** Where something the caller said yes to goes. `todo`: what is still to be done by hand in Kilo. */
export type Save = (item: Item, result: Result, shift: Shift) => Promise<{ to: string | null; todo?: string }>;

export interface Thread {
  store: Store;
  practice: Source;
  /** Null: real shifts are switched off */
  live: Source | null;
  now: () => number;
}
/** Real shifts: off until Tony says so. Then only a practice on an old day answers, and nothing reaches Kilo or GymMaster. */
export const REAL_SHIFTS_ON = false as boolean;
export const PRACTICE_SAVE: Save = () => Promise.resolve({ to: "practice" });

const STEP_MS = 5 * 60_000; // in a practice the clock moves in steps of this, as a routine would look
const AT_ONCE = 4; // saves

/** The real shift of this hour, begun when nobody has yet. Null when there is none. */
async function real(t: Thread, owner: string, now: number): Promise<State | null> {
  const half = t.live && shiftAt(now);
  if (!half) return null;
  return (await t.store.shiftOn(half)) ?? start(t, t.live!, half, false, now, owner);
}
/** The shift an answer is about: a practice while one is on, else the real one */
const current = async (t: Thread, owner: string, now: number) => (await t.store.practiceOn()) ?? real(t, owner, now);

async function start(t: Thread, source: Source, half: HalfDay, practice: boolean, now: number, owner: string): Promise<State> {
  const [people, past] = await Promise.all([source.people(half, now, owner), t.store.pastShifts(half, practice)]);
  const { candidates, carried } = remember(past, half, people);
  const { shift, items } = begin(half, practice, pick(candidates, carried));
  return t.store.startShift({ ...shift, clockAt: practice ? now : null }, items);
}
const sourceOf = (t: Thread, shift: Shift): Source => (shift.practice ? t.practice : t.live!);
const timeIn = (t: Thread, shift: Shift) => shift.clockAt ?? t.now();
const openLeads = (items: Item[]) => items.filter((i) => i.kind === "lead" && (i.status === "open" || (i.status === "done" && !i.savedTo)));

/** What came in and what Kilo shows since the shift began, and the texts that are due by then */
function step(state: State, now: number, arrivals: (Candidate & { at: number })[], traces: Map<string, Trace[]>): { state: State; texts: SentText[] } {
  const met = new Set(state.shift.met);
  const fresh = arrivals.filter((a) => a.at <= now && !met.has(a.ref)).map(({ at: _, ...c }) => c);
  return due(look(state.shift.closedAt || !fresh.length ? state : arrive(state, fresh), seenBy(traces, now)), now);
}
/** What there is to look up before the next step. When Kilo doesn't answer, the thread goes on with what it knows. */
const orElse = <T>(work: Promise<T>, otherwise: T) =>
  work.catch((err: unknown) => {
    console.warn("[shift] Kilo wasn't read:", shortError(err));
    return otherwise;
  });
const arrivalsFor = (source: Source, { shift }: State, now: number) => (shift.closedAt ? Promise.resolve([]) : orElse(source.arrivals(timesOf(shift).first, now), []));
const tracesFor = (source: Source, { shift, items }: State, now: number) => orElse(source.traces(openLeads(items), timesOf(shift).first, now), new Map<string, Trace[]>());

/** For a routine that looks every few minutes: every text of this shift so far, the new ones included. Empty when no shift is on. */
export async function watch(t: Thread, owner: string): Promise<SentText[]> {
  const now = t.now();
  // A practice never holds up what a real caller is to be sent
  const state = (await real(t, owner, now)) ?? (await t.store.practiceOn());
  if (!state) return [];
  const sent = (s: State) => s.shift.texts.filter((x) => x.kind !== "reply");
  if (state.shift.practice) return sent(state); // its clock only moves when somebody moves it
  const [arrivals, traces] = await Promise.all([arrivalsFor(t.live!, state, now), tracesFor(t.live!, state, now)]);
  return t.store.changeShift(state.shift.id, (s) => {
    const { state: next } = step(s, now, arrivals, traces);
    return { state: next, result: sent(next) };
  });
}

export interface Asked {
  /** The caller wrote something */
  said: boolean;
  more?: boolean;
  about?: string;
}
export interface Shown {
  state: State;
  now: number;
  /** To send as it is */
  send: string | null;
  /** To send when it fits what they wrote */
  ifCalled: string | null;
  ifNext: string | null;
  about: { item: Item; words: string[] } | null;
}
/** Where the shift stands, for an answer to the caller */
export async function ask(t: Thread, owner: string, asked: Asked): Promise<Shown | null> {
  const state = await current(t, owner, t.now());
  if (!state) return null;
  const { shift } = state;
  const now = timeIn(t, shift);
  const source = sourceOf(t, shift);
  const item = asked.about ? find(state.items, asked.about) : null;
  const [traces, words] = await Promise.all([tracesFor(source, state, now), item ? source.words(item, now) : []]);
  const seen = seenBy(traces, now);
  return t.store.changeShift(shift.id, (s) => {
    let next = look(asked.said ? heard(s, now) : s, seen);
    let send: string | null = null;
    if (asked.more) ({ state: next, text: send } = more(next, now));
    const called = next.items.filter((i) => i.about.call && i.shownAt && !i.said && !i.savedTo && i.status !== "pile");
    const about = item && next.items.find((i) => keyOf(i) === keyOf(item));
    return {
      state: next,
      result: { state: next, now, send, ifCalled: called.length ? whatKiloShows(called) : null, ifNext: next.shift.draft ? question(next, next.shift.draft) : next.items.some((i) => toDo(i) || untold(i)) ? whatNext(next, "", now).text : null, about: about ? { item: about, words } : null },
    };
  });
}

export interface Answer {
  /** What the caller told about people and tasks, and the code when they said yes */
  told?: Told[];
  code?: string;
  drop?: string[];
  handOver?: string[];
  later?: string[];
  busyUntil?: string; // "10:00"
}
export interface Answered {
  state: State;
  now: number;
  /** To send, word for word */
  text: string;
  /** Waits for a yes */
  code: string | null;
  /** What went wrong, for the assistant and not to be sent */
  problems: string[];
  saved: Result[];
  todo: string[];
}
const ASK = "Ask: "; // what is for the caller, not for the assistant

/** The caller's answer: nothing is saved without their yes to the words shown before, except what needs none (tell.ts) */
export async function answer(t: Thread, owner: string, given: Answer, save: Save): Promise<Answered | null> {
  const before = await current(t, owner, t.now());
  if (!before) return null;
  const { shift } = before;
  const now = timeIn(t, shift);
  const seen = given.told?.length ? seenBy(await tracesFor(sourceOf(t, shift), before, now), now) : new Map<string, Seen>();

  // First what is to be saved is taken out of the draft: from here on nobody else saves it too
  const took = await t.store.changeShift(shift.id, (s) => {
    const state = look(heard(s, now), seen);
    const { save: toSave, draft, changes, ask } = hear(state, given.told ?? [], given.code, now);
    const dropped = (given.drop ?? []).map((who) => (isAll(who) ? "all" : keyOf(find(state.items, who))));
    const kept = draftOf((draft?.results ?? []).filter((r) => !dropped.includes("all") && !dropped.includes(keyOf(r))));
    const wrongCode = !!given.code && given.code.trim().toLowerCase() !== s.shift.draft?.code;
    return { state: { ...state, shift: { ...state.shift, draft: kept } }, result: { toSave, changes, ask, wrongCode, items: state.items } };
  });

  const tried = await mapLimit(took.toSave, AT_ONCE, async (result): Promise<Tried> => {
    const item = took.items.find((i) => keyOf(i) === keyOf(result))!;
    try {
      return { result, item, ...(await save(item, result, shift)) };
    } catch (err) {
      console.warn("[shift] not saved:", shortError(err));
      return { result, item, to: null, failed: err instanceof TellError ? err.message : "the gym system had a problem" };
    }
  });
  const saved = tried.filter((x) => !x.failed);
  const failed = tried.filter((x) => x.failed);
  const head = saved.length ? headOf(saved.map((x) => x.result), took.changes, shift.day, !!given.code && !took.wrongCode) : "";
  const asks = took.ask.filter((q) => q.startsWith(ASK)).map((q) => q.slice(ASK.length));

  return t.store.changeShift(shift.id, (s) => {
    // What didn't get through waits for another yes
    const draft = draftOf([...failed.map((f) => f.result), ...(s.shift.draft?.results ?? [])]);
    const state: State = { shift: { ...s.shift, draft }, items: settled(s.items, saved, now) };
    const next = after(state, given, { asks, saved: saved.length > 0 }, head, now);
    return {
      state: next.state,
      result: {
        ...next,
        now,
        code: next.asksFor ? draft!.code : null,
        problems: [...(took.wrongCode ? [draft ? "NOT SAVED: that code isn't for what is waiting now. Send the words above and ask again." : "Nothing is waiting for a yes. It may be saved already: look with shift before you say anything about it."] : []), ...took.ask.filter((q) => !q.startsWith(ASK)), ...failed.map((f) => `NOT SAVED for ${f.item.label}: ${f.failed}`)],
        saved: saved.map((x) => x.result),
        todo: saved.flatMap((x) => x.todo ?? []),
      },
    };
  });
}
interface Tried {
  result: Result;
  item: Item;
  to: string | null;
  todo?: string;
  failed?: string;
}
const isAll = (who: string) => /^(all|everybody|everyone|everything|pass)$/i.test(who.trim());

/** The words that go back: one question at a time, and what is missing or waits for a yes before anything new */
function after(state: State, given: Answer, { asks, saved }: { asks: string[]; saved: boolean }, head: string, now: number): { state: State; text: string; asksFor?: true } {
  const waiting = new Set(state.shift.draft?.results.map(keyOf));
  const open = state.items.filter((i) => i.status === "open");
  const left = open.filter((i) => toDo(i) && !waiting.has(keyOf(i)));
  const the = (who: string[], all: Item[]) => (who.some(isAll) ? all : who.map((w) => find(open, w)));
  const passed = !!given.handOver?.length;
  let next = state;
  const words = [head];
  if (passed) {
    next = handOver(next, the(given.handOver!, left.filter((i) => i.cantWait)));
    if (!head) words.push("Done.");
  }
  if (given.later?.length) {
    next = putOff(next, the(given.later, left));
    words.push("OK, later.");
  }
  if (given.busyUntil) {
    const until = clockAt(ptDay(now), given.busyUntil);
    next = busy(next, until);
    words.push(`OK, talk at ${timeOf(until)}.`);
  }
  const say = (text = "") => [...words, text].filter(Boolean).join(" ");
  if (asks.length) return { state: next, text: say(asks[0]) };
  if (next.shift.draft) return { state: next, text: say(question(next, next.shift.draft)), asksFor: true };
  if (given.later?.length || given.busyUntil) return { state: next, text: say() };
  return saved || passed ? whatNext(next, say(), now) : { state: next, text: "" };
}
/** "10:15" on a day */
const clockAt = (day: string, time: string) => {
  const [hour = 0, minute = 0] = time.split(":").map(Number);
  return ptInstant(day, hour) + minute * 60_000;
};

/** "Saved.", "Saved, Alex is Thursday.", "Moved to Friday.", "OK." */
function headOf(saved: Result[], changes: string[], today: string, yes: boolean): string {
  if (yes) return changes.length ? `Saved, ${changes.join(", ")}.` : "Saved.";
  const [only] = saved;
  if (saved.length === 1 && only!.outcome === "moved") return `Moved to ${dayAhead(only!.backOn!, today)}.`;
  return saved.every((r) => r.kind === "task") ? "Done." : "OK.";
}

// ---------------------------------------------------------------------------
// Practice

/** A practice on an old day: everyone as they were that morning or afternoon, and the first text */
export async function practise(t: Thread, owner: string, half: HalfDay): Promise<{ state: State; texts: SentText[] }> {
  if (!isWorkday(half.day)) throw new TellError(`${half.day} was a day off. Pick a working day.`);
  if (half.day >= ptDay(t.now())) throw new TellError(`${half.day} isn't over yet. A practice needs a day in the past.`);
  const now = timesOf(half).first;
  const { shift } = await start(t, t.practice, half, true, now, owner);
  return t.store.changeShift(shift.id, (s) => {
    const { state, texts } = due(s, now);
    return { state, result: { state, texts } };
  });
}
/** Move the practice clock on. Everything that would have been sent on the way is, in steps of five minutes. */
export async function moveClock(t: Thread, time: string): Promise<{ state: State; texts: SentText[] } | null> {
  const on = await t.store.practiceOn();
  if (!on) return null;
  const to = clockAt(on.shift.day, time);
  const from = on.shift.clockAt!;
  if (to < from) throw new TellError(`It is ${timeOf(from)} in the practice already, and time only moves forward. Start it again to go back.`);
  const [arrivals, traces] = await Promise.all([arrivalsFor(t.practice, on, to), tracesFor(t.practice, on, to)]);
  return t.store.changeShift(on.shift.id, (s) => {
    let state = s;
    const texts: SentText[] = [];
    for (let at = from; ; at = Math.min(at + STEP_MS, to)) {
      const next = step(state, at, arrivals, traces);
      state = next.state;
      texts.push(...next.texts);
      if (at >= to) break;
    }
    state = { ...state, shift: { ...state.shift, clockAt: to } };
    return { state, result: { state, texts } };
  });
}
export async function endPractice(t: Thread): Promise<State | null> {
  const on = await t.store.practiceOn();
  return on && t.store.changeShift(on.shift.id, (s) => {
    const state = { ...s, shift: { ...s.shift, clockAt: null } };
    return { state, result: state };
  });
}
