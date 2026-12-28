/**
 * The shift thread, step by step: what is sent when, about whom, and what comes next after an answer.
 * An assistant only passes the words on. Everything here is worked out from the shift as it stands and the
 * time, so the same shift always gets the same texts. No network; the three stories the founders agreed on
 * are in stories.test.ts, word for word.
 *
 *  - First the list, 15 minutes before a morning, at 1 PM for an afternoon, as a checklist (checklist.ts): a line for every
 *    column of the board in Kilo and for each member. With the names as a picture (picture.ts), only when somebody asks for it.
 *  - After an answer whoever is next, from the top of the checklist to the bottom.
 *  - Nobody wrote for 90 minutes: it asks, about what still waits for a yes, a call Kilo shows, or whoever is next. The second time it
 *    asks about who can't wait. After that it stops until the handover.
 *  - A new lead is told right away.
 *  - 30 minutes before the end: what can't wait, now or handed over. 15 minutes before: it is handed over.
 *  - Nobody answered all shift: the founder is told, once.
 */

import type { HalfDay } from "../sales-process/half-days";
import type { Candidate, Item, SentText, Shift, TextKind } from "./types";
import { canBeWrittenTo, inColumn, labels, MORE, onBoard } from "./list";
import { TO_CALL } from "../sales-process/call-list";
import { checklistText, inTurn, onList, toDo } from "./checklist";
import { dayAhead, JUST_WROTE_MS, nextDay, QUIET_MS, ROOM_FOR_MORE_MS, timesOf } from "./times";
import { question } from "./tell";
import { groupOf, GROUPS, isMember, keyOf } from "./types";
import { and, askNext, count, FIRST, heading, howWasIt, line, listed, nameOf, namesOf, newLeads, nextOnes, nextCaller, nothingYet, sawCalls, stillNeed } from "./words";

export interface State {
  shift: Shift;
  items: Item[];
}
/** What Kilo shows about a lead since the shift began */
export interface Seen {
  call?: { at: string; answered: boolean; minutes: number };
  textedAt?: string;
  /** Their card left its column because of something somebody did ("off"), or was marked Abandoned, Lost or Won ("closed") */
  card?: { at: string; is: "off" | "closed" };
}

const MOST_CHECKS = 2; // without an answer in between
const FOUNDER_AFTER_MS = 5 * 60_000;
/** So many lines for the founder */
const LINES = 8;
/** With more of the shift than this left, a finished list isn't the end of it */
const STILL_LONG_MS = 2 * 3600_000;

export const toItem = (c: Candidate, label: string, place: number, status: Item["status"]): Item => ({ ...c, label, place, status, shownAt: null, outcome: null, said: null, backOn: null, visitAt: null, savedTo: null, doneAt: null });

/** A new shift, before anything was sent */
export function begin({ day, half }: HalfDay, practice: boolean, { list, pile }: { list: Candidate[]; pile: Candidate[] }): Omit<State, "shift"> & { shift: Omit<Shift, "id"> } {
  const called = labels([...list, ...pile]);
  const items = [...list, ...pile].map((c, i) => toItem(c, called.get(keyOf(c))!, i, i < list.length ? "open" : "pile"));
  return { shift: { day, half, practice, heardAt: null, busyUntil: null, texts: [], draft: null, met: [], closedAt: null, clockAt: null }, items };
}

// ---------------------------------------------------------------------------
// Where somebody stands

/** Called and talked, and nobody said how it went */
export const untold = (i: Item) => !!i.about.call?.answered && !i.said && (i.status === "open" || (i.status === "done" && i.outcome === "talked" && !i.savedTo));
/** The caller knows of them: from the checklist, or because they were told that somebody new came in */
export const isKnown = (i: Item) => i.status !== "pile" && (!i.about.arrived || !!i.shownAt);
/** The pile has an order of its own */
const byPlace = (items: Item[]) => [...items].sort((a, b) => a.place - b.place);
/** First who can't wait, then the order of the list */
const byNeed = (items: Item[]) => inTurn(items).sort((a, b) => Number(b.cantWait) - Number(a.cantWait));

/** Told, and not saved before they say yes */
const told = ({ shift }: State) => new Set(shift.draft?.results.map(keyOf));
/** "Not saved yet. Save: Jordan, texted?" */
const unsaved = (state: State) => (state.shift.draft ? `Not saved yet. ${question(state, state.shift.draft)}` : "");

const put = (state: State, changed: Item[]): State => ({ ...state, items: state.items.map((i) => changed.find((c) => keyOf(c) === keyOf(i)) ?? i) });
const show = (state: State, some: Item[], now: number) => put(state, some.map((i) => ({ ...i, shownAt: i.shownAt ?? now })));
function send(state: State, kind: TextKind, text: string, now: number, more: Partial<SentText> = {}): { state: State; sent: SentText } {
  const { shift } = state;
  const sent: SentText = { id: `${shift.practice ? "practice-" : ""}${shift.day}-${shift.half}-${shift.texts.length + 1}`, at: now, kind, to: kind === "to_founder" ? "founder" : "caller", text, ...more };
  return { state: { ...state, shift: { ...shift, texts: [...shift.texts, sent] } }, sent };
}

/** The caller wrote something */
export const heard = (state: State, now: number): State => ({ ...state, shift: { ...state.shift, heardAt: Math.max(state.shift.heardAt ?? 0, now), busyUntil: null } });

/**
 * What Kilo shows is taken over. A call nobody picked up is done for this shift, and so is somebody a word in writing
 * will do for and who got one: Kilo has it, so there is nothing to save. So is whoever's card left the board: that is how
 * the founders see that somebody is dealt with. A talk stays open until somebody says how it went.
 */
export function look(state: State, seen: Map<string, Seen>): State {
  const changed = state.items.flatMap((i): Item[] => {
    const found = i.kind === "lead" ? seen.get(i.ref) : undefined;
    const open = i.status === "open" || (i.status === "done" && !i.savedTo && !i.said && (!i.outcome || i.outcome === "no_answer" || i.outcome === "texted"));
    if (!found || !open) return [];
    const { call, textedAt, card } = found;
    const offAt = card && (card.is === "closed" || inColumn(i.about)) ? Date.parse(card.at) : null;
    const about = { ...i.about, ...(call && { call }), ...(textedAt && { textedAt }) };
    if (call?.answered) return [{ ...i, about, status: "open", outcome: null, doneAt: null }];
    if (call) return [{ ...i, about, status: "done", outcome: "no_answer", doneAt: Date.parse(call.at) }];
    if (textedAt && (canBeWrittenTo(i.about) || offAt)) return [{ ...i, about, status: "done", outcome: "texted", doneAt: Date.parse(textedAt) }];
    if (offAt) return [{ ...i, about, status: "done", outcome: null, doneAt: offAt }];
    return [{ ...i, about, ...(i.status === "done" && !i.outcome && { status: "open", doneAt: null }) }]; // their card is back
  });
  return changed.length ? put(state, changed) : state;
}

const lastPlace = (items: Item[]) => Math.max(0, ...items.map((i) => i.place));
/** New leads go on the list, behind the other leads. Whoever is on it already isn't new. */
export function arrive(state: State, found: Candidate[]): State {
  const here = new Set(state.items.map(keyOf));
  const fresh = found.filter((c) => !here.has(keyOf(c)));
  const met = [...new Set([...state.shift.met, ...found.map((c) => c.ref)])];
  const called = labels(fresh, state.items);
  const last = lastPlace(state.items);
  return { shift: { ...state.shift, met }, items: [...state.items, ...fresh.map((c, i) => toItem(c, called.get(keyOf(c))!, last + 1 + i, "open"))] };
}

// ---------------------------------------------------------------------------
// The end of a shift

/** What is left goes to the next caller, or waits for the next working day */
export function leftOver(i: Item): Item {
  if (i.status !== "open") return i;
  if (i.about.call?.answered) return { ...i, status: "done", outcome: "talked", doneAt: Date.parse(i.about.call.at) };
  return { ...i, status: i.cantWait ? "handed_over" : "tomorrow" };
}
const close = (state: State, now: number): State => ({ items: state.items.map(leftOver), shift: { ...state.shift, closedAt: now } });
/** Not reached, and on the very next list again: Day 1 to 3, whoever is new, and whoever came in and is to be called about it today. The others are called once a day. */
const isNext = ({ about: { spot = "", visit, call } }: Item, half: Shift["half"]) => spot === "new" || TO_CALL.includes(spot) || (onBoard({ spot }) && half === "afternoon") || (spot === "visit" && (half === "afternoon" || visit?.result === "came")) || (spot === "waiting" && !call);
const isDone = (i: Item) => i.status === "done" && i.outcome !== "moved";
/** "4 of 7 done. The afternoon caller gets Riley and tries Dana again. Alex goes first tomorrow." */
function sumUp(state: State): string {
  const { shift, items } = state;
  const all = inTurn(onList(items));
  const waiting = told(state);
  const left = all.filter((i) => !waiting.has(keyOf(i)));
  const gets = left.filter((i) => i.status === "handed_over");
  const again = all.filter((i) => i.status === "done" && i.cantWait && i.kind === "lead" && i.outcome === "no_answer" && !i.backOn && isNext(i, shift.half));
  const waits = left.filter((i) => i.status === "tomorrow");
  const does = [gets.length && `gets ${namesOf(gets)}`, again.length && `tries ${namesOf(again)} again`].filter(Boolean).join(" and ");
  const caller = nextCaller(shift.half).replace(/^t/, "T");
  const quiet = left.filter(untold);
  return [
    `${all.filter(isDone).length} of ${all.length} done.`,
    does && `${caller} ${does}.`,
    waits.length && `${namesOf(waits)} ${waits.length === 1 ? "goes" : "go"} first ${dayAhead(nextDay(shift.day), shift.day)}.`,
    unsaved(state) || (quiet[0] && howWasIt(quiet[0])),
  ]
    .filter(Boolean)
    .join(" ");
}
/** "Handing over Dana, Casey and Riley. Jordan, Alex and "Order the mats" wait for tomorrow." */
function handingOver({ shift, items }: State): string {
  const gets = inTurn(items.filter((i) => i.status === "handed_over"));
  const waits = inTurn(items.filter((i) => i.status === "tomorrow"));
  const day = dayAhead(nextDay(shift.day), shift.day);
  return [gets.length && `Handing over ${namesOf(gets)}.`, waits.length && `${namesOf(waits)} ${waits.length === 1 ? "waits" : "wait"} for ${day}.`].filter(Boolean).join(" ");
}
/** For the founder, after a shift nobody answered in */
function quietShift({ shift, items }: State): string {
  const all = inTurn(onList(items));
  const gets = all.filter((i) => i.status === "handed_over");
  const quiet = all.filter(untold);
  const list = [...gets.slice(0, LINES).map(line), ...(gets.length > LINES ? [`and ${gets.length - LINES} more`] : [])];
  return [
    `Quiet ${shift.half}: ${all.filter(isDone).length} of ${all.length} done, no replies.${list.length ? ` ${nextCaller(shift.half).replace(/^t/, "T")} gets:\n${list.join("\n")}` : ""}`,
    ...(quiet.length ? [`${and(quiet.map((i) => i.label))} ${quiet.length === 1 ? "was" : "were"} called, but nobody said how it went.`] : []),
  ].join("\n\n");
}

// ---------------------------------------------------------------------------
// What is sent without being asked

/** A check-in: what waits for their yes, else a call Kilo shows, else whoever is next. The second in a row is about who can't wait. */
function checkIn(state: State, second: boolean): { kind: TextKind; text: string; about: Item[] } | null {
  if (!second && state.shift.draft) return { kind: "check", text: unsaved(state), about: [] };
  const waiting = told(state);
  const asked = onList(state.items).filter((i) => !i.about.later && !waiting.has(keyOf(i)));
  const calls = inTurn(asked.filter(untold));
  if (!second && calls.length) return { kind: "check", text: sawCalls(calls), about: calls };
  const left = byNeed(asked.filter(toDo));
  const cantWait = left.filter((i) => i.cantWait).slice(0, 2);
  if (second && cantWait.length) return { kind: "cant_wait", text: `${stillNeed(cantWait)}. Say "pass" and I'll hand ${cantWait.length === 1 ? "it" : "them"} over.`, about: cantWait };
  return left[0] ? { kind: "check", text: askNext(left[0]), about: [left[0]] } : null;
}

const wasSent = ({ shift }: State, kind: TextKind) => shift.texts.some((t) => t.kind === kind);
const isBusy = ({ shift }: State, now: number) => !!shift.busyUntil && now < shift.busyUntil;
/** Leads that came in since the last text, unless the caller told about them already */
export function newOnes(state: State, now: number, how: Partial<SentText> = {}): { state: State; texts: SentText[] } {
  const waiting = told(state);
  const arrived = inTurn(state.items.filter((i) => i.about.arrived && !i.shownAt && i.status === "open" && !waiting.has(keyOf(i))));
  if (!arrived.length || state.shift.closedAt || !wasSent(state, "start") || isBusy(state, now)) return { state, texts: [] };
  const { state: next, sent } = send(state, "new_lead", newLeads(arrived), now, how);
  return { state: show(next, arrived, now), texts: [sent] };
}

/** The checklist, and whoever is worked through first. `head`: what it begins with, when it comes with an answer. */
function firstList({ shift, items }: State, head = ""): { text: string; first: Item[] } {
  const all = inTurn(onList(items).filter((i) => i.status === "open"));
  const list = checklistText(items, shift.day);
  return { text: list ? [head, list].filter(Boolean).join("\n") : join(head, nothingYet(shift.half)), first: all.filter((i) => groupOf(i) === groupOf(all[0]!)) };
}
/** Where the shift stands, for whoever asks what is left. Null before they had it, and when the shift is over. */
export const checklistNow = (state: State): string | null => (wasSent(state, "start") && !state.shift.closedAt && checklistText(state.items, state.shift.day)) || null;

/** The texts that are due by now, each once. Asked every few minutes, this is all the timing there is. `how`: they go out with an answer. */
export function due(given: State, now: number, how: Partial<SentText> = {}): { state: State; texts: SentText[] } {
  let state = given;
  const { shift } = given;
  const times = timesOf(shift);
  const texts: SentText[] = [];
  const say = (kind: TextKind, text: string, shown: Item[] = [], more: Partial<SentText> = {}) => {
    const { state: next, sent } = send(state, kind, text, now, { ...how, ...more });
    state = show(next, shown, now);
    texts.push(sent);
  };
  const was = (kind: TextKind) => wasSent(given, kind);
  if (now < times.first) return { state, texts };

  if (!shift.closedAt && now >= times.handover) {
    state = close(state, now);
    const text = shift.heardAt ? (state.items.some((i) => ["handed_over", "tomorrow"].includes(i.status) || untold(i)) ? sumUp(state) : "") : handingOver(state);
    if (text && was("start")) say("handover", text);
  }
  // A routine that looks every ten minutes may see both at once
  if (state.shift.closedAt) {
    if (!shift.heardAt && was("start") && !was("to_founder") && onList(state.items).length && now >= times.handover + FOUNDER_AFTER_MS) say("to_founder", quietShift(state));
    return { state, texts };
  }

  if (!was("start")) {
    if (now >= times.lastPart) return { state, texts }; // nobody asked for it in time: half an hour is no shift
    const { text, first } = firstList(state);
    say("start", text, first);
    return { state, texts };
  }

  const arrived = newOnes(state, now, how);
  if (arrived.texts.length || isBusy(state, now)) return arrived;

  const since = shift.texts.filter((t) => t.kind !== "reply" && t.at > (shift.heardAt ?? 0));
  const checks = since.filter((t) => t.kind === "check" || t.kind === "cant_wait").length;
  if (now >= times.lastPart) {
    if (!shift.heardAt || checks >= MOST_CHECKS || was("last_part") || now - shift.heardAt < JUST_WROTE_MS) return { state, texts };
    const text = lastPart(state, now);
    if (text) say("last_part", text);
    return { state, texts };
  }

  const last = Math.max(shift.heardAt ?? 0, ...shift.texts.map((t) => t.at));
  const free = !!shift.busyUntil && last < shift.busyUntil; // they said until when they couldn't, and that is over
  if (checks < MOST_CHECKS && (free || now - last >= QUIET_MS)) {
    const check = checkIn(state, checks > 0);
    if (check) say(check.kind, check.text, check.about);
  }
  return { state, texts };
}
/** "30 minutes left. Riley now, or hand over to the afternoon caller?" Nothing when all that is left can wait. */
function lastPart(state: State, now: number): string {
  const { shift, items } = state;
  const minutes = Math.round((timesOf(shift).to - now) / 60_000);
  if (shift.draft) return `${minutes} minutes left. ${unsaved(state)}`;
  const left = inTurn(items.filter((i) => toDo(i) && i.cantWait));
  if (left.length) return `${minutes} minutes left. ${namesOf(left)} now, or hand over to ${nextCaller(shift.half)}?`;
  const quiet = inTurn(onList(items)).find(untold);
  return quiet ? `${minutes} minutes left. ${howWasIt(quiet)}` : "";
}

// ---------------------------------------------------------------------------
// What comes next, once the caller said something

const join = (...parts: string[]) => parts.filter(Boolean).join(" ");
const reply = (state: State, text: string, now: number, more: Partial<SentText>) => ({ state: send(state, "reply", text, now, more).state, text });

/** The answer after something was saved, passed on or put off: `head` ("Saved."), then the next thing there is to do */
export function whatNext(given: State, head: string, now: number): { state: State; text: string } {
  const { shift, items } = given;
  const times = timesOf(shift);
  const all = inTurn(onList(items));
  if (shift.closedAt) return { state: given, text: head };

  if (now >= times.lastPart) {
    // Past the handover nobody is asked "now, or hand over?" any more
    const cantWait = now < times.handover ? all.filter((i) => toDo(i) && i.cantWait) : [];
    if (cantWait.length) return { state: given, text: join(head, `${namesOf(cantWait)} now, or hand over to ${nextCaller(shift.half)}?`) };
    const task = now < times.handover && all.find((i) => i.kind === "task" && toDo(i));
    if (task) return { state: show(given, [task], now), text: join(head, `${nameOf(task)} was ${task.why}. New day?`.replace("was due today", "is due today")) };
    const closed = close(given, now);
    return reply(closed, join(head, sumUp(closed)), now, { summed: true });
  }

  // They told something before they had the list: it comes now
  if (!wasSent(given, "start")) {
    const { text, first } = firstList(given, head);
    return { state: show(send(given, "start", text, now, { given: true }).state, first, now), text };
  }

  const quiet = all.find((i) => untold(i) && isKnown(i) && !i.about.later && !i.about.asked);
  if (quiet) return { state: put(given, [{ ...quiet, about: { ...quiet.about, asked: true } }]), text: join(head, howWasIt(quiet)) };
  const left = all.filter((i) => toDo(i) && !i.about.later);
  const started = byNeed(left.filter((i) => i.shownAt));
  if (started[0]) return { state: given, text: join(head, nextOnes(started.filter((i) => groupOf(i) === groupOf(started[0]!)).slice(0, FIRST))) };
  const group = GROUPS.find((g) => left.some((i) => groupOf(i) === g));
  if (group) {
    const next = left.filter((i) => groupOf(i) === group);
    const isLast = next.length === left.length && !all.some((i) => i.about.later && toDo(i));
    return { state: show(given, next, now), text: join(head, heading(next, isLast)) };
  }
  const later = byNeed(all.filter((i) => i.about.later && toDo(i)));
  if (later.length) return { state: given, text: join(head, `Only ${namesOf(later)} left.`) };
  return allDone(given, head, now);
}

function allDone(state: State, head: string, now: number): { state: State; text: string } {
  const all = onList(state.items);
  const visits = all.filter((i) => i.outcome === "visit").length;
  const reached = all.filter((i) => isMember(i.kind) && i.outcome === "talked").length;
  const parts = [visits && `${count(visits, "visit")} booked`, reached && `${count(reached, "member")} reached`].filter(Boolean).join(", ");
  const left = timesOf(state.shift).to - now;
  const pile = state.items.filter((i) => i.status === "pile").length;
  const was = (what: "offered" | "summed") => state.shift.texts.some((t) => t[what]);
  if (pile && left >= ROOM_FOR_MORE_MS && !was("offered")) return reply(state, join(head, `That's the list${parts ? `: ${parts}` : ""}. Want ${Math.min(MORE, pile)} more?`), now, { offered: true });
  if (left > STILL_LONG_MS || was("summed")) return { state, text: head };
  return reply(state, join(head, `That's everything${parts ? `: ${parts}` : ""}. Nice shift!`), now, { summed: true });
}

/** They want more: the next few from the pile, in its order */
export function more(state: State, now: number): { state: State; text: string } {
  const next = byPlace(state.items.filter((i) => i.status === "pile")).slice(0, MORE);
  if (!next.length) return { state, text: "That was everybody. I'll text you when a new lead comes in." };
  const sorted = GROUPS.flatMap((g) => next.filter((i) => groupOf(i) === g));
  const last = lastPlace(state.items.filter((i) => i.status !== "pile"));
  const opened = sorted.map((i, n): Item => ({ ...i, status: "open", place: last + 1 + n, shownAt: now }));
  // The pile keeps its order behind them
  const rest = byPlace(state.items.filter((i) => i.status === "pile" && !next.includes(i))).map((i, n) => ({ ...i, place: last + 1 + sorted.length + n }));
  return { state: put(state, [...opened, ...rest]), text: `${opened.length} more:\n${listed(opened)}` };
}

/** Given to the next caller. Own tasks can't be: they wait for the next day. */
export const handOver = (state: State, some: Item[]): State => put(state, some.map((i): Item => ({ ...i, status: i.kind === "task" ? "tomorrow" : "handed_over", doneAt: null })));
/** "Later": not asked about again before the last half hour */
export const putOff = (state: State, some: Item[]): State => put(state, some.map((i) => ({ ...i, about: { ...i.about, later: true } })));
export const busy = (state: State, until: number): State => ({ ...state, shift: { ...state.shift, busyUntil: until } });

/**
 * Off this shift's list, and nothing is saved about them. Behind a member the next one from the pile moves up. A lead on
 * the board is back the next working day (tell.ts), as long as their card stays where it is.
 */
export function takeOff(state: State, some: Item[], now: number): State {
  // Whoever somebody spoke with is done, with what was agreed
  const off = some.filter((i) => i.status !== "done" || i.outcome === "no_answer" || i.outcome === "voicemail" || i.outcome === "texted");
  const waiting = byPlace(state.items.filter((i) => i.status === "pile" && isMember(i.kind) && !off.includes(i)));
  const up = off.filter((i) => isMember(i.kind) && i.status === "open").flatMap((i, n): Item[] => (waiting[n] ? [{ ...waiting[n], status: "open", place: i.place }] : []));
  return put(state, [...off.map((i): Item => ({ ...i, status: "off", doneAt: i.doneAt ?? now })), ...up]);
}
/** On it again */
export const putBack = (state: State, some: Item[]): State => put(state, some.map((i) => ({ ...i, status: "open", outcome: null, doneAt: null })));
