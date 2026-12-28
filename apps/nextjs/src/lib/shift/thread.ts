/**
 * The shift thread as one thing to ask: which shift is on, what is to be sent by now, and what happens with an
 * answer. It looks things up, lets the rules (talk.ts, tell.ts, memory.ts) work, and writes down the outcome.
 * With no source for real shifts there are none: then only a practice answers.
 *
 * On a real shift a text that is due goes out once: with the next answer to the caller, or through a routine,
 * whichever asks first. That routine looks every few minutes. Without it nothing is sent before they write. Every text is
 * words; the list as a picture goes out when somebody asks for it, because a text Grok sends of its own accord can't
 * carry one in iMessage.
 */

import type { HalfDay } from "../sales-process/half-days";
import type { ListPicture } from "./picture";
import type { Source, Trace } from "./sources";
import type { Seen, State } from "./talk";
import type * as store from "./store";
import type { Told } from "./tell";
import type { Candidate, Item, Result, SentText, Shift } from "./types";
import { mapLimit } from "../kilo-leads";
import { ptDay, ptInstant } from "../kilo-leads-core";
import { shortError } from "../error-text";
import { within } from "../within";
import { isWorkday } from "../sales-process/half-days";
import { inColumn, pick } from "./list";
import { remember } from "./memory";
import { pictureOf } from "./picture";
import { seenBy } from "./sources";
import { toDo } from "./checklist";
import { arrive, begin, busy, checklistNow, due, handOver, heard, isKnown, look, more, newOnes, putBack, putOff, takeOff, untold, whatNext } from "./talk";
import { draftOf, find, hear, isOn, question, settled, TellError } from "./tell";
import { dayAhead, nextDay, shiftAt, timeOf, timesOf } from "./times";
import { keyOf } from "./types";
import { namesOf, whatKiloShows } from "./words";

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
/** Real shifts: on since December 25, 2026, for Tony alone, whose key is the only one. False: only a practice on an old day answers, and nothing reaches Kilo or the gym's records. */
export const REAL_SHIFTS_ON = true as boolean;
export const PRACTICE_SAVE: Save = () => Promise.resolve({ to: "practice" });

const STEP_MS = 5 * 60_000; // in a practice the clock moves in steps of this, as a routine would look
const AT_ONCE = 4; // saves
const KILO_MS = 8_000; // for what came in and who was called: an answer has 55 seconds, and the first of a shift needs most of them for its list

/** The real shift of this hour, begun when nobody has yet. Null when there is none. */
async function real(t: Thread, owner: string, now: number): Promise<State | null> {
  const half = t.live && shiftAt(now);
  if (!half) return null;
  return (await t.store.shiftOn(half)) ?? begun(t, half, now, owner);
}
/** A practice somebody forgot to end would swallow what is told on the real shift */
async function begun(t: Thread, half: HalfDay, now: number, owner: string): Promise<State> {
  const state = await start(t, t.live!, half, false, now, owner);
  await endPractice(t);
  return state;
}
/** The real shifts of today that are over, the last one first. People answer the handover late. */
async function overToday(t: Thread, now: number): Promise<State[]> {
  const day = ptDay(now);
  const on = shiftAt(now)?.half;
  const halves = on === "morning" ? [] : on === "afternoon" ? (["morning"] as const) : (["afternoon", "morning"] as const);
  return (await Promise.all(halves.map((half) => t.store.shiftOn({ day, half })))).filter((s) => s !== null);
}

/** What an answer names: people and tasks, and the code of the words they said yes to */
interface Named {
  who?: string[];
  code?: string;
}
const sameCode = (given: string | undefined, { shift }: State) => !!given && given.trim().toLowerCase() === shift.draft?.code;
/** The shift an answer is about: a practice while one is on, else the real one. A late answer is about the shift it belongs to; `beside` is then the one that is on. */
async function current(t: Thread, owner: string, now: number, { who = [], code }: Named = {}): Promise<{ state: State; beside: State | null } | null> {
  const practice = await t.store.practiceOn();
  if (practice) return { state: practice, beside: null };
  if (!t.live) return null;
  const half = shiftAt(now);
  const [on, over] = await Promise.all([half && t.store.shiftOn(half), overToday(t, now)]);
  const its = [...(on ? [on] : []), ...over].find((s) => sameCode(code, s));
  if (its) return { state: its, beside: its === on ? null : on };
  const state = on ?? (half && (await begun(t, half, now, owner)));
  if (state && (!who.length || who.some((w) => isOn(state.items, w)))) return { state, beside: null };
  const earlier = over.find((s) => who.some((w) => isOn(s.items, w)));
  // Unless it is somebody of the same name who came in a minute ago
  const justIn = earlier && state && withNew(state, now, await arrivalsFor(t.live, state, now)).items;
  if (earlier && !(justIn && who.some((w) => isOn(justIn, w)))) return { state: earlier, beside: state };
  const last = state ?? over[0];
  return last ? { state: last, beside: null } : null;
}

async function start(t: Thread, source: Source, half: HalfDay, practice: boolean, now: number, owner: string): Promise<State> {
  const [people, past] = await Promise.all([source.people(half, now, owner), t.store.pastShifts(half, practice)]);
  const { candidates, carried } = remember(past, half, people);
  const { shift, items } = begin(half, practice, pick(candidates, carried));
  return t.store.startShift({ ...shift, clockAt: practice ? now : null }, items);
}
const sourceOf = (t: Thread, shift: Shift): Source => (shift.practice ? t.practice : t.live!);
const timeIn = (t: Thread, shift: Shift) => shift.clockAt ?? t.now();
const openLeads = (items: Item[]) => items.filter((i) => i.kind === "lead" && (i.status === "open" || (i.status === "done" && !i.savedTo)));

type Arrival = Candidate & { at: number };
/** With whoever came in since the shift began */
function withNew(state: State, now: number, arrivals: Arrival[]): State {
  const met = new Set(state.shift.met);
  const fresh = arrivals.filter((a) => a.at <= now && !met.has(a.ref)).map(({ at: _, ...c }) => c);
  return state.shift.closedAt || !fresh.length ? state : arrive(state, fresh);
}
/** What came in and what Kilo shows since the shift began, and the texts that are due by then */
const step = (state: State, now: number, arrivals: Arrival[], traces: Map<string, Trace[]>, how: Partial<SentText> = {}) => due(look(withNew(state, now, arrivals), seenBy(traces, now)), now, how);
/** What there is to look up before the next step. When Kilo doesn't answer, the thread goes on with what it knows. */
const orElse = <T>(work: Promise<T>, otherwise: T) =>
  within(KILO_MS, work).catch((err: unknown) => {
    console.warn("[shift] Kilo wasn't read:", shortError(err));
    return otherwise;
  });
const arrivalsFor = (source: Source, { shift }: State, now: number) => (shift.closedAt ? Promise.resolve([]) : orElse(source.arrivals(timesOf(shift).first, now), []));
const tracesFor = (source: Source, { shift, items }: State, now: number) => orElse(source.traces(openLeads(items), timesOf(shift).first, now), new Map<string, Trace[]>());

/** The checklist as a picture, with who comes in that day. Without them is better than none. */
async function drawn(t: Thread, state: State, now: number): Promise<ListPicture | null> {
  if (!pictureOf(state, now)) return null;
  return pictureOf(state, now, await orElse(sourceOf(t, state.shift).coming(state.shift, now), []));
}

/** The list as it stands, as a picture, and nothing else. Undefined when no shift is on. */
export async function listPicture(t: Thread, owner: string): Promise<ListPicture | null | undefined> {
  const state = (await real(t, owner, t.now())) ?? (await t.store.practiceOn());
  return state ? drawn(t, state, timeIn(t, state.shift)) : undefined;
}

/** For a routine that looks every few minutes: every text of this shift so far, the new ones included, without those that went out with an answer. Empty when no shift is on. */
export async function watch(t: Thread, owner: string): Promise<SentText[]> {
  const now = t.now();
  // A practice never holds up what a real caller is to be sent
  const state = (await real(t, owner, now)) ?? (await t.store.practiceOn());
  if (!state) return [];
  const sent = (s: State) => s.shift.texts.filter((x) => x.kind !== "reply" && !x.given);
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
  /** They want to see the list as a picture */
  picture?: boolean;
}
export interface Shown {
  state: State;
  now: number;
  /** The list, when they asked to see it: to send before anything else */
  picture: ListPicture | null;
  /** To send as it is, each as one message */
  send: Pick<SentText, "kind" | "text" | "to">[];
  /** To send when it fits what they wrote */
  ifCalled: string | null;
  ifNext: string | null;
  ifLeft: string | null;
  about: { item: Item; words: string[] } | null;
}
/** Where the shift stands, for an answer to the caller. On a real shift with whatever is due by now; in a practice that comes with its clock. */
export async function ask(t: Thread, owner: string, asked: Asked): Promise<Shown | null> {
  const found = await current(t, owner, t.now(), { who: asked.about ? [asked.about] : [] });
  if (!found) return null;
  const { state } = found;
  const { shift } = state;
  const now = timeIn(t, shift);
  const source = sourceOf(t, shift);
  const [arrivals, traces, words] = await Promise.all([
    shift.practice ? [] : arrivalsFor(source, state, now),
    tracesFor(source, state, now),
    asked.about && isOn(state.items, asked.about) ? source.words(find(state.items, asked.about), now) : [],
  ]);
  const shown = await t.store.changeShift(shift.id, (s) => {
    const before = asked.said ? heard(s, now) : s;
    const { state: after, texts } = shift.practice ? { state: look(before, seenBy(traces, now)), texts: [] } : step(before, now, arrivals, traces, { given: true });
    const about = asked.about ? find(after.items, asked.about) : null;
    const extra = asked.more ? more(after, now) : null;
    const next = extra?.state ?? after;
    const called = next.items.filter((i) => i.about.call && isKnown(i) && !i.said && !i.savedTo);
    const saysItAll = !!extra || texts.some((x) => x.kind === "start" || x.kind === "handover");
    const waits = next.shift.draft ? question(next, next.shift.draft) : next.items.some((i) => toDo(i) || untold(i)) ? whatNext(next, "", now).text : null;
    return {
      state: next,
      result: { state: next, now, send: [...texts, ...(extra ? [{ kind: "reply" as const, text: extra.text, to: "caller" as const }] : [])], ifCalled: called.length ? whatKiloShows(called) : null, ifNext: saysItAll ? null : waits, ifLeft: saysItAll ? null : checklistNow(next), about: about && { item: about, words } },
    };
  });
  return { ...shown, picture: asked.picture ? await drawn(t, shown.state, now) : null };
}

export interface Answer {
  /** What the caller told about people and tasks, and the code when they said yes */
  told?: Told[];
  code?: string;
  drop?: string[];
  handOver?: string[];
  later?: string[];
  /** Off the list, or on it again */
  takeOff?: string[];
  putBack?: string[];
  busyUntil?: string; // "10:00"
}
export interface Answered {
  state: State;
  now: number;
  /** To send, word for word */
  text: string;
  /** To send after it, each as one message: who came in meanwhile */
  also: string[];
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
  const who = [...(given.told ?? []).map((r) => r.who), ...[given.drop, given.handOver, given.later, given.takeOff, given.putBack].flatMap((some) => some ?? [])].filter((w) => !isAll(w));
  const found = await current(t, owner, t.now(), { who, code: given.code });
  if (!found) return null;
  const { state: before, beside } = found;
  const { shift } = before;
  const now = timeIn(t, shift);
  const source = sourceOf(t, shift);
  // Somebody who came in a minute ago can be told about too
  const [arrivals, seen] = await Promise.all([shift.practice ? [] : arrivalsFor(source, before, now), given.told?.length ? tracesFor(source, before, now).then((found) => seenBy(found, now)) : new Map<string, Seen>()]);

  // First what is to be saved is taken out of the draft: from here on nobody else saves it too
  const took = await t.store.changeShift(shift.id, (s) => {
    const state = look(withNew(heard(s, now), now, arrivals), seen);
    const { save: toSave, draft, changes, ask } = hear(state, given.told ?? [], given.code, now);
    // Whoever isn't on it is said before anything is saved
    const open = state.items.filter((i) => i.status === "open");
    const the = (who: string[] | undefined, among: Item[]) => who?.map((w) => (isAll(w) ? "all" : keyOf(find(among, w))));
    const off = state.items.filter((i) => i.status === "off");
    const named: ByKey = { handOver: the(given.handOver, open), later: the(given.later, open), takeOff: given.takeOff?.map((w) => keyOf(find(state.items.filter((i) => i.status !== "off"), w))), putBack: given.putBack?.map((w) => keyOf(find(off, w))) };
    const dropped = (given.drop ?? []).map((who) => (isAll(who) ? "all" : keyOf(find(state.items, who))));
    const kept = draftOf((draft?.results ?? []).filter((r) => !dropped.includes("all") && !dropped.includes(keyOf(r))));
    const wrongCode = !!given.code && !sameCode(given.code, s);
    return { state: { ...state, shift: { ...state.shift, draft: kept } }, result: { toSave, changes, ask, wrongCode, named, items: state.items } };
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
  // Handed over and told about after all: the next caller doesn't have to call them again
  if (beside && saved.length) await t.store.changeShift(beside.shift.id, (s) => ({ state: { ...s, items: settled(s.items, saved, now) }, result: null }));

  return t.store.changeShift(shift.id, (s) => {
    // What didn't get through waits for another yes
    const draft = draftOf([...failed.map((f) => f.result), ...(s.shift.draft?.results ?? [])]);
    const state: State = { shift: { ...s.shift, draft }, items: settled(s.items, saved, now) };
    const next = after(state, { ...given, ...took.named }, { asks, saved: saved.length > 0 }, head, now);
    const late = shift.practice ? { state: next.state, texts: [] } : newOnes(next.state, now, { given: true });
    return {
      state: late.state,
      result: {
        state: late.state,
        text: next.text,
        also: late.texts.map((x) => x.text),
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

/** Who is passed on, put off or taken off: their keys, or "all" */
type ByKey = Pick<Answer, "handOver" | "later" | "takeOff" | "putBack">;

/** The words that go back: one question at a time, and what is missing or waits for a yes before anything new */
function after(state: State, given: ByKey & Pick<Answer, "busyUntil">, { asks, saved }: { asks: string[]; saved: boolean }, head: string, now: number): { state: State; text: string; asksFor?: true } {
  const waiting = new Set(state.shift.draft?.results.map(keyOf));
  const open = state.items.filter((i) => i.status === "open");
  const left = open.filter((i) => toDo(i) && !waiting.has(keyOf(i)));
  // Somebody can be saved and handed over in one message: then there is nothing left to hand over
  const the = (who: string[], all: Item[]) => (who.some(isAll) ? all : open.filter((i) => who.includes(keyOf(i))));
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
  if (given.takeOff?.length) {
    const off = state.items.filter((i) => given.takeOff!.includes(keyOf(i)));
    next = takeOff(next, off, now);
    // Whoever they talked with stays as they are
    const gone = next.items.filter((i) => i.status === "off" && given.takeOff!.includes(keyOf(i)));
    const done = off.filter((i) => !gone.some((g) => keyOf(g) === keyOf(i)));
    if (gone.length) words.push(offWords(gone, state.shift.day));
    if (done.length) words.push(`${namesOf(done)} ${done.length === 1 ? "is" : "are"} done already.`);
  }
  if (given.putBack?.length) {
    const back = state.items.filter((i) => given.putBack!.includes(keyOf(i)));
    next = putBack(next, back);
    words.push(`OK, ${namesOf(back)} ${back.length === 1 ? "is" : "are"} back on.`);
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
  return saved || passed || !!given.takeOff?.length || !!given.putBack?.length ? whatNext(next, say(), now) : { state: next, text: "" };
}
/** "OK, Dana is off today's list. Back tomorrow, unless you move the card in Kilo." */
function offWords(off: Item[], day: string): string {
  const onIt = off.filter((i) => i.kind === "lead" && inColumn(i.about));
  const back = onIt.length ? ` ${onIt.length < off.length ? `${namesOf(onIt)}: back` : "Back"} ${dayAhead(nextDay(day), day)}, unless you move the card${onIt.length === 1 ? "" : "s"} in Kilo.` : "";
  return `OK, ${namesOf(off)} ${off.length === 1 ? "is" : "are"} off today's list.${back}`;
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
