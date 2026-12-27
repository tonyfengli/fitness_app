/**
 * The list as one picture. It takes the place of the first text of a shift: who to call, in which order, what to do and
 * what happened last. What is on it is decided here; draw.ts draws it. No network; tests in picture.test.ts.
 */

import type { State } from "./talk";
import type { Candidate, Item, Section } from "./types";
import { addDays, ptDay } from "../kilo-leads-core";
import { workdayBefore } from "../sales-process/half-days";
import { labels, listOf, plain } from "./list";
import { stillOpen } from "./talk";
import { dateOf, timeOf, weekdayOf } from "./times";
import { keyOf, SECTIONS } from "./types";
import { count, groupOf } from "./words";

export interface PictureRow {
  name: string;
  /** What happened last: "No answer yesterday" */
  fact: string;
  /** What to do, on the right: "Call, Try 2". Own tasks have none. */
  button?: { how: "call" | "text" | "time"; words: string };
}
export interface ListPicture {
  /** "Monday morning" */
  title: string;
  /** "7 calls, 1 text" */
  toDo: string;
  /** "Dec 28" */
  when: string;
  groups: { title: string; rows: PictureRow[] }[];
  /** "14 more new leads", behind the ones on it. Empty when that is everybody. */
  more: string;
}
/** A visit still to come that day. Nothing to do about it: the caller knows who walks in. */
export interface Coming {
  ref: string;
  name: string;
  at: string;
  what: string;
  /** They came before */
  isBack: boolean;
}

const TITLE: Record<Exclude<Section, "visits">, string> = { new: "New leads", waiting: "Waiting on us", earlier: "Earlier visits, not reached", starred: "Starred", kilo: "Tasks in Kilo" };
/** "Yesterday's visits". After a weekend, or with one of this morning, since when. */
function visitsTitle(some: Item[], today: string): string {
  const last = workdayBefore(today);
  const isYesterday = last === addDays(today, -1);
  if (isYesterday && some.every((i) => !i.about.visit || ptDay(i.about.visit.at) <= last)) return "Yesterday's visits";
  return `Visits since ${isYesterday ? "yesterday" : weekdayOf(last)}`;
}

const rowOf = ({ label, about: { fact = "", act, how } }: Item): PictureRow => ({ name: label, fact, ...(act && how && { button: { how, words: act } }) });
function comingRows(coming: Coming[], items: Item[]): PictureRow[] {
  const people = coming.map((c): Pick<Candidate, "kind" | "ref" | "name"> => ({ kind: "lead", ref: c.ref, name: c.name }));
  const here = new Map(items.map((i) => [keyOf(i), i.label]));
  // Somebody with two classes that day is one person
  const once = new Map(people.map((p) => [keyOf(p), p]));
  const others = labels([...once.values()].filter((p) => !here.has(keyOf(p))), items);
  return coming.map((c, i) => {
    const key = keyOf(people[i]!);
    return { name: here.get(key) ?? others.get(key)!, fact: listOf(c.isBack ? "Has been here before" : "First visit", plain(c.what)), button: { how: "time", words: timeOf(Date.parse(c.at)) } };
  });
}

function toDo(open: Item[]): string {
  const n = (how: Item["about"]["how"]) => open.filter((i) => i.about.how === how).length;
  const parts = [[n("call"), "call"], [n("text"), "text"], [open.filter((i) => !i.about.how).length, "task"]] as const;
  return listOf(...parts.map(([some, one]) => some > 0 && count(some, one)));
}
function behind(items: Item[]): string {
  const pile = items.filter((i) => i.status === "pile");
  const fresh = pile.filter((i) => i.about.section === "new").length;
  if (!pile.length) return "";
  if (!fresh) return `${pile.length} more waiting`;
  const others = pile.length - fresh;
  return listOf(`${fresh} more new ${fresh === 1 ? "lead" : "leads"}`, others > 0 && `${count(others, "other")} waiting`);
}

/** Null when nothing is left to do */
export function pictureOf({ shift, items }: State, coming: Coming[] = []): ListPicture | null {
  const open = stillOpen(items);
  if (!open.length) return null;
  const groups: [string, Item[]][] = SECTIONS.map((s) => {
    const some = open.filter((i) => i.kind === "lead" && (i.about.section ?? "waiting") === s);
    return [s === "visits" ? visitsTitle(some, shift.day) : TITLE[s], some];
  });
  const tasks = open.filter((i) => i.kind === "task");
  groups.push([tasks.length === 1 ? "Your task" : "Your tasks", tasks], ["Members", open.filter((i) => groupOf(i.kind) === "members")]);
  const listed = [...groups.map(([title, some]) => ({ title, rows: some.map(rowOf) })), { title: "Coming today", rows: comingRows(coming, items) }];
  return {
    title: `${weekdayOf(shift.day)} ${shift.half}`,
    toDo: toDo(open),
    when: `${shift.practice ? "Practice, " : ""}${dateOf(shift.day)}`,
    groups: listed.filter((g) => g.rows.length),
    more: behind(items),
  };
}
