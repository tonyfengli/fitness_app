/**
 * The tasks on the sales list (Tony, December 29, 2026): for each founder whose tasks are on it, three to do today. The
 * assistant chooses them once, with the first list of the morning, and calls them by a short name; when they are due and what
 * became of them is worked out here, each time, from the task itself. Which founders: LIST_TASKS_OF, in Vercel.
 * No network, no database; tests in task-list.test.ts. Rules: docs/SALES-PROCESS.md, "Tasks on the list".
 */

import type { TaskStatus } from "./tasks";
import { addDays, ptDay } from "../kilo-leads-core";
import { daysBetween } from "../sales-process/half-days";

/** On the list each day, for each founder */
export const PICKS = 3;
export const OPEN: TaskStatus[] = ["open", "in_progress", "blocked"];

/** A choice as it is saved, and the task as it stands now */
export interface Picked {
  label: string;
  status: TaskStatus;
  ownerId: string | null;
  /** Whose list it was chosen for */
  chosenFor: string;
  dueAt: Date | null;
  /** When it was due as it was chosen */
  wasDueAt: Date | null;
}
/** "open" is still to do, "off" needs nothing more today without being done */
export interface Stand {
  state: "open" | "done" | "off";
  says: string;
}

/** As the page sends one founder's part (task-picks.ts) */
export interface TasksNow {
  name: string;
  /** "yet" = nobody chose today; "early" = too early to; "unreadable" = what was chosen can't be read */
  pick: "done" | "yet" | "early" | "unreadable";
  /** Everything open they have, on today's list or not */
  open: number;
  picks: ({ label: string } & Stand)[];
}

const inWords = (day: string, how: Intl.DateTimeFormatOptions) => new Date(`${day}T20:00:00Z`).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", ...how });
/** "tomorrow", "Fri", "Jan 12" */
function dayName(day: string, today: string): string {
  if (day === addDays(today, 1)) return "tomorrow";
  return daysBetween(today, day) < 7 ? inWords(day, { weekday: "short" }) : inWords(day, { month: "short", day: "numeric" });
}
/** "due today", "due Fri", "9 days late", and in weeks from two of them on */
export function dueSays(dueAt: Date | null, today: string): string {
  if (!dueAt) return "no date";
  const day = ptDay(dueAt);
  const late = daysBetween(day, today);
  if (late <= 0) return `due ${late ? dayName(day, today) : "today"}`;
  return late < 14 ? `${late} ${late === 1 ? "day" : "days"} late` : `${Math.floor(late / 7)} weeks late`;
}

/** What the list says behind the name. A tick is only for what was done. */
export function standOf(p: Picked, today: string, nameOf: (userId: string) => string | undefined): Stand {
  if (p.status === "done") return { state: "done", says: "done" };
  if (!OPEN.includes(p.status)) return { state: "off", says: "dropped" };
  if (p.ownerId !== p.chosenFor) return { state: "off", says: p.ownerId ? `now with ${nameOf(p.ownerId) ?? "someone else"}` : "nobody has it now" };
  const isMoved = p.dueAt?.getTime() !== p.wasDueAt?.getTime();
  if (isMoved && !p.dueAt) return { state: "off", says: "no date any more" };
  if (isMoved && p.dueAt && ptDay(p.dueAt) > today) return { state: "off", says: `moved to ${dayName(ptDay(p.dueAt), today)}` };
  return { state: "open", says: dueSays(p.dueAt, today) };
}

// ---------------------------------------------------------------------------
// In words

const toDo = (t: TasksNow) => t.picks.filter((p) => p.state === "open").length;
/** "3 to do, 7 open", "1 of 3 done, 6 open", "all done, 4 open", and "1 to do" when that is all there is. What is off for today isn't counted. */
function tasksSay(t: TasksNow): string {
  const open = t.open ? `, ${t.open} open` : "";
  if (t.pick === "unreadable") return `today's couldn't be read${open}`;
  if (!t.picks.length) return t.open ? `${t.pick === "early" ? "picked in the morning" : "not picked yet today"}${open}` : "none open";
  const left = toDo(t);
  const done = t.picks.filter((p) => p.state === "done").length;
  if (left) return `${done ? `${done} of ${done + left} done` : `${left} to do`}${t.open > left ? open : ""}`;
  return `${t.picks.every((p) => p.state === "done") ? "all done" : "none left today"}${open}`;
}
const tasksTitle = ({ name }: Pick<TasksNow, "name">) => `Tasks (${name})`;
const MARK = { open: "🔲", done: "✅", off: "➖" };
/** One founder's part of the message */
export const tasksText = (t: TasksNow) => [`${tasksTitle(t)}: ${tasksSay(t)}`, ...t.picks.map((p) => `${MARK[p.state]} ${p.label}: ${p.says}`)].join("\n");
