/**
 * The checklist as one picture, for who asks to see it: the same lines as the text (checklist.ts), and with them the names,
 * crossed off once they are done. What is on it is decided here; draw.ts draws it. No network; tests in picture.test.ts.
 */

import type { Box, Line } from "./checklist";
import type { State } from "./talk";
import type { Candidate, Item } from "./types";
import { briefOf, checklist, doing, onList } from "./checklist";
import { isNameless, labels, upper } from "./list";
import { timeOf, weekdayOf } from "./times";
import { keyOf } from "./types";
import { count } from "./words";

export interface Name {
  name: string;
  done: boolean;
}
/** A line with a box: a column with whoever is in it, or one member or own task */
export type PictureLine = { box: Box } & ({ title: string; names: Name[]; /** "2 leads", "4 left" */ says: string } | { name: string; fact: string; button?: "Call" | "Text" });
export interface ListPicture {
  /** "Monday" */
  day: string;
  /** "8:45 AM" */
  when: string;
  /** "18 leads, 4 members": what is still to do */
  left: string;
  parts: { title?: string; lines: PictureLine[] }[];
  /** "Coming today: Eve 9:30 AM". Nothing to do about it: the caller knows who walks in. */
  coming: string;
}
/** A visit still to come that day */
export interface Coming {
  ref: string;
  name: string;
  at: string;
}

type ColumnLine = Extract<Line, { title: string }>;
/** Whoever has no name is counted, behind the others */
function namesIn(leads: ColumnLine["leads"]): Name[] {
  const nameless = leads.filter((l) => isNameless(l.item.name));
  const counted = [true, false].flatMap((done): Name[] => {
    const n = nameless.filter((l) => l.done === done).length;
    return n ? [{ name: `${n} with no name`, done }] : [];
  });
  return [...leads.filter((l) => !nameless.includes(l)).map(({ item, done }) => ({ name: item.label, done })), ...counted];
}
function lineOf(line: Line): PictureLine {
  if ("item" in line) {
    const button = line.box === "open" ? doing(line.item) : null; // nothing left to do once it is ticked
    return { box: line.box, name: line.item.label, fact: upper(briefOf(line.item)), ...(button && { button }) };
  }
  const { box, title, leads, left, passedOn } = line;
  return { box, title, names: namesIn(leads), says: !leads.length ? (passedOn ? "handed over" : "nobody") : !left ? "all done" : left < leads.length ? `${left} left` : count(left, "lead") };
}
function comingWords(coming: Coming[], items: Item[]): string {
  const people = coming.map((c): Pick<Candidate, "kind" | "ref" | "name"> => ({ kind: "lead", ref: c.ref, name: c.name }));
  const here = new Map(items.map((i) => [keyOf(i), i.label]));
  // Somebody with two classes that day is one person
  const once = new Map(people.map((p) => [keyOf(p), p]));
  const others = labels([...once.values()].filter((p) => !here.has(keyOf(p))), items);
  return coming.length ? `Coming today: ${coming.map((c, i) => `${here.get(keyOf(people[i]!)) ?? others.get(keyOf(people[i]!))} ${timeOf(Date.parse(c.at))}`).join(", ")}` : "";
}

/** Null when nobody is on the list */
export function pictureOf({ shift, items }: State, now: number, coming: Coming[] = []): ListPicture | null {
  if (!onList(items).length) return null;
  const lines = checklist(items, shift.day);
  const of = (group: Line["group"]) => lines.filter((l) => l.group === group);
  const open = (group: Line["group"]) => of(group).filter((l) => l.box === "open").length;
  const leads = lines.reduce((n, l) => n + ("item" in l ? 0 : l.left), 0);
  const left = [leads && count(leads, "lead"), open("tasks") && count(open("tasks"), "task"), open("members") && count(open("members"), "member")].filter(Boolean).join(", ");
  return {
    day: weekdayOf(shift.day),
    when: `${shift.practice ? "Practice, " : ""}${timeOf(now)}`,
    left: left || (lines.some((l) => l.box === "done") ? "All done" : "All handed over"),
    parts: [{ lines: of("leads").map(lineOf) }, { title: of("tasks").length === 1 ? "Your task" : "Your tasks", lines: of("tasks").map(lineOf) }, { title: "Members", lines: of("members").map(lineOf) }, { lines: of("human").map(lineOf) }].filter((p) => p.lines.length),
    coming: comingWords(coming, items),
  };
}
