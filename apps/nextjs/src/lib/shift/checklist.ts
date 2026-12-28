/**
 * The list of a shift as a checklist (Tony, December 28, 2026): one line for every column of the board in Kilo, one for each
 * member and own task, and what needs a human at the end. Nothing moves when it is done, it only gets its tick. The text
 * that goes out at the start and the picture (picture.ts) are both made from the lines here. No network.
 */

import type { Group, Item, Section } from "./types";
import { addDays, ptDay } from "../kilo-leads-core";
import { SPOTS } from "../sales-process/call-list";
import { workdayBefore } from "../sales-process/half-days";
import { weekdayOf } from "./times";
import { groupOf, GROUPS, SECTIONS } from "./types";

/** Still to be called or done */
export const toDo = (i: Item) => i.status === "open" && !i.about.call?.answered;
/** On this shift's list, dealt with or not */
export const onList = (items: Item[]) => items.filter((i) => i.status !== "pile" && i.status !== "off");
/** From the top of the checklist to the bottom */
export const inTurn = (items: Item[]) => [...items].sort((a, b) => GROUPS.indexOf(groupOf(a)) - GROUPS.indexOf(groupOf(b)) || a.place - b.place);
/** Somebody else's now, or another day's: nothing to tick here */
const isPassedOn = (i: Item) => i.status === "handed_over" || i.status === "tomorrow" || i.outcome === "moved";

// ---------------------------------------------------------------------------
// The columns

/** These have a line of their own also with nobody in them: the board has them too */
const ALWAYS: Section[] = ["day1", "day2", "day3", "human"];
const TITLE: Partial<Record<Section, string>> = { day1: SPOTS.day1, day2: SPOTS.day2, day3: SPOTS.day3, human: SPOTS.human, waiting: "Waiting on us", new: "New, not on the board", earlier: "Earlier visits, not reached", starred: "Starred", kilo: "Tasks in Kilo" };
/** "Yesterday's visits". After a weekend, or with one of this morning, since when. */
function visitsTitle(some: Item[], today: string): string {
  const last = workdayBefore(today);
  const isYesterday = last === addDays(today, -1);
  if (some.length && some.every((i) => i.about.visit && ptDay(i.about.visit.at) === today)) return "This morning's visits";
  if (isYesterday && some.every((i) => !i.about.visit || ptDay(i.about.visit.at) <= last)) return "Yesterday's visits";
  return `Visits since ${isYesterday ? "yesterday" : weekdayOf(last)}`;
}
export interface Column {
  title: string;
  some: Item[];
}
/** Whoever waits for an answer by hand needs a human too: two columns in Kilo, one line here */
const sectionOf = ({ about: { section = "waiting" } }: Item): Section => (section === "awaiting" ? "human" : section);
/** The leads of one end of the list, column by column */
export const columnsOf = (group: Group, items: Item[], today: string): Column[] =>
  SECTIONS.filter((section) => (section === "human") === (group === "human"))
    .map((section) => ({ section, some: inTurn(items).filter((i) => i.kind === "lead" && sectionOf(i) === section) }))
    .filter(({ section, some }) => some.length > 0 || ALWAYS.includes(section))
    .map(({ section, some }) => ({ title: TITLE[section] ?? visitsTitle(some, today), some }));

// ---------------------------------------------------------------------------
// The lines

/** An empty box, a tick, or none: nobody is there, or they were handed over */
export type Box = "open" | "done" | "none";
export type Line = { group: Group; box: Box } & (
  | { title: string; leads: { item: Item; done: boolean }[]; left: number; /** There were some, and all were handed over */ passedOn: boolean }
  | { item: Item }
);
export function checklist(items: Item[], today: string): Line[] {
  const all = onList(items);
  return GROUPS.flatMap((group): Line[] => {
    if (group === "members" || group === "tasks") return inTurn(all).filter((i) => groupOf(i) === group && !isPassedOn(i)).map((item) => ({ group, box: toDo(item) ? "open" : "done", item }));
    return columnsOf(group, all, today).map(({ title, some }) => {
      const leads = some.filter((i) => !isPassedOn(i)).map((item) => ({ item, done: !toDo(item) }));
      const left = leads.filter((l) => !l.done).length;
      return { group, box: left ? "open" : leads.length ? "done" : "none", title, leads, left, passedOn: some.length > 0 };
    });
  });
}

const leadsIn = (n: number) => `${n} lead${n === 1 ? "" : "s"}`;
/** What to do about a member. Own tasks say it themselves. */
export const doing = ({ about: { how } }: Item) => (how === "text" ? "Text" : how ? "Call" : null);
/** "card declined, $112" */
export const briefOf = (i: Item) => i.about.brief ?? i.why.replace(/^(call|text), /, "");

const SIGN: Record<Box, string> = { open: "🔲", done: "✅", none: "➖" }; // an empty white box can't be seen on a gray bubble
function written(line: Line): string {
  const says = (text: string) => `${SIGN[line.box]} ${text}`;
  if ("item" in line) {
    const does = line.item.kind === "welcome" ? null : doing(line.item); // "welcome call" says it
    return says(`${line.item.label}: ${does ? `${does.toLowerCase()}, ` : ""}${briefOf(line.item)}`);
  }
  const { leads, left } = line;
  const n = leads.length;
  return says(`${line.title}: ${!n ? (line.passedOn ? "handed over" : "nobody") : left === n ? leadsIn(n) : `${n - left} of ${n} done`}`);
}
/** "Monday: 7 to do", and a line for each. Empty when nobody is on the list. */
export function checklistText(items: Item[], today: string): string {
  if (!onList(items).length) return "";
  const lines = checklist(items, today);
  const left = lines.filter((l) => l.box === "open").length;
  return `${weekdayOf(today)}: ${left ? `${left} to do` : lines.some((l) => l.box === "done") ? "all done" : "all handed over"}\n\n${lines.map(written).join("\n")}`;
}
