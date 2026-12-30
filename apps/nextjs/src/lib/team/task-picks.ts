/**
 * Today's tasks on the sales list, read and saved: what everybody whose tasks are on it has open, the three of each that
 * were chosen, and saving a choice (table `team_task_pick`). For /api/agent/tasks/today, call_list and task_picks.
 * The rules and the words are in task-list.ts. Nothing here changes a task or messages anyone.
 */

import { and, asc, eq, gte, inArray, sql } from "@acme/db";
import { db, separateDb } from "@acme/db/client";
import { TeamTask, TeamTaskPick } from "@acme/db/schema";

import type { Founder } from "./people";
import type { Task } from "./tasks";
import { getGymBusinessId } from "../business";
import { shortError } from "../error-text";
import { addDays, ptDay, ptHour } from "../kilo-leads-core";
import { PICKED_FROM_HOUR } from "../member-list/facts";
import { firstName, founderNamed, founders } from "./people";
import { dueSays, OPEN, PICKS, standOf } from "./task-list";

/** How far back it is told that a task was on the list before */
const BEFORE_DAYS = 14;
const DETAIL_CHARS = 300;

export interface TaskPick {
  ownerId: string;
  place: number;
  taskId: string;
  label: string;
  why: string;
}

/** The founders named in LIST_TASKS_OF ("Ada" or "Ada, Ben"), in that order. Without it no tasks are on the list. */
export function peopleOnList(all: Founder[], setting = process.env.LIST_TASKS_OF): Founder[] {
  const said = (setting ?? "").split(",").map((name) => name.trim()).filter(Boolean);
  const people = said.map((name) => {
    const founder = founderNamed(all, name);
    if (!founder) throw new Error(`LIST_TASKS_OF in Vercel says "${name}", which isn't the first name of one founder`);
    return founder;
  });
  return people.filter((p, i) => people.indexOf(p) === i);
}

/** What was chosen from one day on, the oldest first, each with its task as it stands now */
async function picksSince(day: string) {
  return db
    .select({ pick: TeamTaskPick, task: TeamTask })
    .from(TeamTaskPick)
    .innerJoin(TeamTask, eq(TeamTask.id, TeamTaskPick.taskId))
    .where(and(eq(TeamTaskPick.businessId, await getGymBusinessId()), gte(TeamTaskPick.day, day)))
    .orderBy(asc(TeamTaskPick.day), asc(TeamTaskPick.place));
}

const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

/** Everybody's part as it stands now. Read-only. */
export async function tasksToday(now = new Date()) {
  const day = ptDay(now);
  const all = process.env.LIST_TASKS_OF?.trim() ? await founders() : [];
  const people = peopleOnList(all);
  const empty = { asOf: now.toISOString(), day, people: [] };
  if (!people.length) return empty;
  const businessId = await getGymBusinessId();
  let why: string | null = null;
  const [tasks, picks] = await Promise.all([
    db
      .select()
      .from(TeamTask)
      .where(and(eq(TeamTask.businessId, businessId), inArray(TeamTask.ownerId, people.map((p) => p.userId)), inArray(TeamTask.status, OPEN)))
      .orderBy(asc(TeamTask.dueAt), asc(TeamTask.createdAt)),
    picksSince(addDays(day, -BEFORE_DAYS)).catch((err) => {
      why = shortError(err);
      console.warn("[task-picks] today's tasks couldn't be read:", why);
      return null;
    }),
  ]);
  const nameOf = (userId: string) => all.filter((f) => f.userId === userId).map(firstName)[0];
  const asOpen = (t: Task) => ({
    id: t.id,
    title: t.title,
    due: t.dueAt && ptDay(t.dueAt),
    says: dueSays(t.dueAt, day),
    isLate: !!t.dueAt && ptDay(t.dueAt) < day,
    hard: t.hardDeadline,
    status: t.status,
    waitingOn: t.status === "blocked" ? [t.blockedOnId && nameOf(t.blockedOnId), t.blockedReason].filter(Boolean).join(": ") : null,
    details: t.details ? cut(t.details.replace(/\s+/g, " ").trim(), DETAIL_CHARS) : null,
    madeBy: (t.creatorId && nameOf(t.creatorId)) ?? null,
    madeOn: ptDay(t.createdAt),
    onListBefore: (picks ?? []).filter((p) => p.pick.taskId === t.id && p.pick.day < day).map((p) => p.pick.day),
  });
  return {
    ...empty,
    people: people.map(({ userId, name }) => {
      const open = tasks.filter((t) => t.ownerId === userId);
      const chosen = (picks ?? []).filter((p) => p.pick.day === day && p.pick.ownerId === userId);
      return {
        userId,
        name: firstName({ name }),
        pick: !picks ? ("unreadable" as const) : chosen.length ? ("done" as const) : ptHour(now) < PICKED_FROM_HOUR ? ("early" as const) : ("yet" as const),
        unreadable: why,
        open: open.length,
        toPick: Math.min(PICKS, open.length),
        picks: chosen.map(({ pick, task }) => ({
          taskId: task.id,
          title: task.title,
          label: pick.label,
          why: pick.why,
          ...standOf({ label: pick.label, status: task.status, ownerId: task.ownerId, chosenFor: userId, dueAt: task.dueAt, wasDueAt: pick.dueAt }, day, nameOf),
        })),
        tasks: open.map(asOpen),
      };
    }),
  };
}
export type TasksToday = Awaited<ReturnType<typeof tasksToday>>;

/** Save the choice of a day. Whoever has one already keeps it. Of two calls in the same moment only one saves. Answers with whose was saved. */
export async function saveTaskPicks(day: string, picks: TaskPick[], pickedBy: string): Promise<{ savedFor: string[] }> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`task-picks:${day}`}))`);
    const there = await tx.select({ ownerId: TeamTaskPick.ownerId }).from(TeamTaskPick).where(and(eq(TeamTaskPick.businessId, businessId), eq(TeamTaskPick.day, day)));
    const fresh = picks.filter((p) => !there.some((t) => t.ownerId === p.ownerId));
    if (!fresh.length) return { savedFor: [] };
    const due = await tx.select({ id: TeamTask.id, dueAt: TeamTask.dueAt }).from(TeamTask).where(inArray(TeamTask.id, fresh.map((p) => p.taskId)));
    await tx.insert(TeamTaskPick).values(fresh.map((p) => ({ businessId, day, ...p, dueAt: due.find((t) => t.id === p.taskId)?.dueAt ?? null, pickedBy })));
    return { savedFor: [...new Set(fresh.map((p) => p.ownerId))] };
  });
}

const todaysPick = async (taskId: string) => and(eq(TeamTaskPick.businessId, await getGymBusinessId()), eq(TeamTaskPick.day, ptDay(new Date())), eq(TeamTaskPick.taskId, taskId));
/** What today's list calls a task, or null when it isn't on it */
export async function nameOnList(taskId: string): Promise<string | null> {
  const [pick] = await db.select({ label: TeamTaskPick.label }).from(TeamTaskPick).where(await todaysPick(taskId));
  return pick?.label ?? null;
}
/** Give a task on today's list another short name. Tomorrow's is chosen anew, from the task as it is called then. */
export async function renameOnList(taskId: string, label: string): Promise<void> {
  await db.update(TeamTaskPick).set({ label }).where(await todaysPick(taskId));
}
