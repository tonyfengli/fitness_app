/**
 * The list as one picture, sent once, with the first text of a shift: the same people, words and order as in the
 * texts, with one fact under each name and a red dot for who can't wait. What is on it is decided here; draw.ts
 * draws it. No network; tests in picture.test.ts.
 */

import type { State } from "./talk";
import type { Item } from "./types";
import type { Group } from "./words";
import { stillOpen } from "./talk";
import { dateOf, dayAhead, nextDay, timeOf, timesOf, weekdayOf } from "./times";
import { groupOf, GROUPS, upper, wantsText } from "./words";

export interface PictureRow {
  name: string;
  /** "new, day 1", as in the texts */
  word: string;
  fact: string;
  cantWait: boolean;
}
export interface ListPicture {
  /** "Monday morning" */
  title: string;
  /** "Dec 28, 9 AM to 1 PM" */
  when: string;
  count: number;
  groups: { title: string; rows: PictureRow[] }[];
  /** The day everybody else can wait for: "tomorrow", "Monday" */
  until: string;
}

const TITLE: Record<Group, (n: number) => string> = { leads: () => "Leads", members: () => "Members", tasks: (n) => (n === 1 ? "Your task" : "Your tasks") };

function factOf({ about }: Item): string {
  const wants = about.spot === "new" && wantsText(about.wants);
  const facts = [about.noNumber && "no phone number", about.fact, wants && `wants ${wants}`].filter(Boolean);
  return upper(facts.join(", "));
}

/** Null when nothing is left to do */
export function pictureOf({ shift, items }: State): ListPicture | null {
  const open = stillOpen(items);
  if (!open.length) return null;
  const { from, to } = timesOf(shift);
  return {
    title: `${weekdayOf(shift.day)} ${shift.half}`,
    when: `${shift.practice ? "Practice, " : ""}${dateOf(shift.day)}, ${timeOf(from)} to ${timeOf(to)}`,
    count: open.length,
    groups: GROUPS.flatMap((g) => {
      const some = open.filter((i) => groupOf(i.kind) === g);
      return some.length ? [{ title: TITLE[g](some.length), rows: some.map((i) => ({ name: i.label, word: i.why, fact: factOf(i), cantWait: i.cantWait })) }] : [];
    }),
    until: dayAhead(nextDay(shift.day), shift.day),
  };
}
