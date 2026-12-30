/**
 * Keeping which tasks the assistant chose for today's sales list. It only adds to the gym's own record, once a day for each
 * founder whose tasks are on it: no task is changed and nobody is messaged. What there is to choose from comes with call_list
 * (../look-ups/sales-tasks.ts); the answer is the finished list.
 */

import { z } from "zod/v4";

import type { saveTaskPicks, TaskPick, TasksToday } from "../../team/task-picks";
import type { GymTool } from "../gym-mcp";
import type { Read } from "../look-ups/read";
import { PICKS } from "../../team/task-list";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { currentList } from "../look-ups/sales-list";
import { MOST_WORDS, tasksToPick } from "../look-ups/sales-tasks";
import { traceOfCall } from "./acting";

export interface TaskPicking {
  saveTaskPicks: typeof saveTaskPicks;
  read: Read;
}

const PICK = z.object({
  task: z.string().regex(/^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$/).describe("The task's id, as call_list gave it"),
  name: z.string().min(3).max(60).describe(`What the list calls it, in at most ${MOST_WORDS} words: "Office Mac computer". Not when it is due.`),
  why: z.string().min(10).max(300).describe("One sentence for whoever asks later: why this one today"),
});
type Chosen = z.infer<typeof PICK>;
type Person = TasksToday["people"][number];

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** A short name as the list writes it */
export const labelOf = (said: string) => oneLine(said.replace(/\p{Extended_Pictographic}|\uFE0F/gu, "")).replace(/[.:]$/, "");

/** It has to stay on one line of a phone */
export const isTooLong = (label: string) => !label || label.split(" ").length > MOST_WORDS;

/** The choice as it is saved, or an AskError that says what to change */
export function checked(chosen: Chosen[], people: Person[]): TaskPick[] {
  const refuse = (why: string) => new AskError(`Nothing was saved: ${why}`);
  const ids = chosen.map((c) => c.task.toLowerCase());
  if (new Set(ids).size !== ids.length) throw refuse("a task is on it twice.");
  const strange = ids.find((id) => !people.some((p) => p.tasks.some((t) => t.id === id)));
  if (strange) throw refuse(`${strange} isn't one of the open tasks to choose from. Use the ids call_list gave you.`);
  const tooLong = chosen.map((c) => labelOf(c.name)).filter(isTooLong);
  if (tooLong.length) throw refuse(`a name of 1 to ${MOST_WORDS} words, so it stays on one line: ${tooLong.map((name) => `"${name}"`).join(", ")}.`);
  return people.flatMap((p) => {
    const theirs = chosen.filter((c) => p.tasks.some((t) => t.id === c.task.toLowerCase()));
    if (theirs.length !== p.toPick) throw refuse(`it takes exactly ${p.toPick} of ${p.name}'s tasks, and you passed ${theirs.length}.`);
    return theirs.map((c, i) => ({ ownerId: p.userId, place: i + 1, taskId: c.task.toLowerCase(), label: labelOf(c.name), why: oneLine(c.why) }));
  });
}

const taskPicks = (gym: TaskPicking): GymTool => ({
  name: "task_picks",
  title: "Save today's tasks for the sales list",
  description:
    `ADDS to the gym's own record: which tasks you chose for today's sales list, ${PICKS} for each founder whose tasks are on it. Use it when call_list says today's tasks aren't picked yet, right away and without being asked. It answers with the finished list, which is what you send. ` +
    "Once a day: they stay the same until tomorrow and are only ticked off, so none can be swapped afterwards; if someone wants that, say it isn't possible yet. It changes no task and messages nobody: a task that is done, moved or dropped is task_update.",
  input: inputOf({ picks: z.array(PICK).min(1).max(PICKS * 5).describe("As many as call_list says, the most important first.") }),
  changes: "adds",
  run: async (given, caller) => {
    const { picks } = given as { picks: Chosen[] }; // checked against `input` before it gets here
    const { day, people } = (await gym.read("tasks/today")) as TasksToday;
    const unreadable = people.find((p) => p.pick === "unreadable");
    if (unreadable) throw new AskError(`Nothing was saved: what was picked today can't be read (${unreadable.unreadable}). Send what call_list gives you.`);
    const toPick = tasksToPick(people) as Person[];
    const isThere = people.some((p) => p.pick === "done");
    if (!toPick.length && !isThere) throw new AskError("Nothing was saved: there is no task to choose now. Send what call_list gives you.");
    const { savedFor } = toPick.length ? await gym.saveTaskPicks(day, checked(picks, toPick), traceOfCall(caller)) : { savedFor: [] };
    const list = await currentList(gym.read);
    return `${savedFor.length ? "Saved." : "Today's tasks were picked already, so yours weren't saved: the ones on this list count all day."}\n\n${list.text}`;
  },
});

export const taskPickTools = (gym: TaskPicking): GymTool[] => [taskPicks(gym)];
