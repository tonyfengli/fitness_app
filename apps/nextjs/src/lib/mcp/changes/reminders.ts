/**
 * The one message a founder gets about a task on its day: who is due one, and sending it in the assistant's
 * words. lib/team/dayof.ts decides whether it may go out (its time has come, it hasn't been sent, it
 * isn't quiet hours); nothing goes out without it.
 *
 * Off while the gym's reminders are (REMINDERS_PAUSED): /api/mcp then leaves both tools out.
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment -- the gym's pages aren't typed for callers; read.ts checks the fields instead */

import { z } from "zod/v4";

import type { sendDayOf } from "../../team/dayof";
import type { founders } from "../../team/people";
import type { GymTool } from "../gym-mcp";
import type { Json, Read } from "../look-ups/read";
import { NudgeRefused } from "../../team/dayof";
import { firstName } from "../../team/people";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { lookUp } from "../look-ups/look-up";
import { pacific, pacificAt, pacificDay } from "../look-ups/wording";
import { actingFor, named, traceOfCall } from "./acting";

export interface Reminders {
  founders: typeof founders;
  read: Read;
  sendDayOf: typeof sendDayOf;
}

function formatDayOf(data: Json): string {
  const lines = [`Messages due now (the next meeting is ${pacificAt(data._meta.nextMeeting as string)})`];
  if (!data.people.length) lines.push("", "Nobody is due a message right now.");
  for (const p of data.people as Json[]) {
    lines.push("", `${p.name}: ${p.tasks.length} task${p.tasks.length === 1 ? "" : "s"}`);
    for (const t of p.tasks as Json[]) {
      lines.push(`- ${t.title} — due ${pacificDay(t.dueAt as string | null)}${t.blockedReason ? ` — blocked: ${t.blockedReason}` : ""} — id ${t.id}`);
      if (t.details) lines.push(`  ${t.details}`);
      if (t.celebration) lines.push(`  Its birthday card goes along as a picture (${t.celebration.occasionDate}, ${t.celebration.status}).`);
      for (const h of (t.history ?? []) as Json[]) lines.push(`  ${pacific(h.at as string)}: ${h.what}${h.said ? ` — "${String(h.said).slice(0, 120)}"` : ""}`);
    }
  }
  if (data.skipped.length) lines.push("", "Held back, and why:", ...(data.skipped as Json[]).map((s) => `- ${s.title}: ${s.reason}`));
  return lines.join("\n");
}

const dayOf = (team: Reminders): GymTool =>
  lookUp({
    name: "day_of",
    title: "Reminders due now",
    description:
      "Which founders are due their one message about a task right now (a hard deadline that falls today, or a reminder time that has come), with each task's facts and history to write it from. " +
      "Use it in the reminder routine, before day_of_send.",
    run: async () => {
      const data: Json = await team.read("tasks/day-of");
      return { data: data as unknown, text: formatDayOf(data) };
    },
  });

const SEND = {
  to: z.string().max(60).describe("The founder day_of listed, by first name"),
  taskIds: z.array(z.string().uuid()).min(1).max(20).describe("The tasks the message is about, from day_of"),
  text: z.string().min(1).max(1500).describe("The message, exactly as it should read"),
};

const dayOfSend = (team: Reminders): GymTool => ({
  name: "day_of_send",
  title: "Send a founder their reminder",
  description:
    "MESSAGES a founder: sends one Slack message about the tasks day_of lists for them. Only in the reminder routine, or when the person you work for asks for it. One message for each founder, with all their tasks in it. " +
    "Start with '🤖 Elev8 Ops —' and their first name. Say what is due and one useful detail from its history, and end with one question they can answer in a word. Two to four sentences, no links, no pressure. " +
    "The gym checks that each task is due a message and that it isn't quiet hours. If it says no, nothing was sent: don't try again.",
  input: inputOf(SEND),
  changes: "sends",
  run: async (given, caller) => {
    const { to, taskIds, text } = given as z.infer<z.ZodObject<typeof SEND>>; // checked against `input` before it gets here
    const founder = named(to, await actingFor(caller, team.founders));
    if (!founder.slackUserId) throw new AskError(`Nothing was sent: ${firstName(founder)} has no Slack account on file.`);
    try {
      const sent = await team.sendDayOf({ slackUserId: founder.slackUserId, taskIds, text, traceId: traceOfCall(caller) });
      return `Sent to ${firstName(founder)} in Slack, about ${sent.tasks} task${sent.tasks === 1 ? "" : "s"}${sent.imagesAttached ? `, with ${sent.imagesAttached} card${sent.imagesAttached === 1 ? "" : "s"}` : ""}.`;
    } catch (err) {
      if (err instanceof NudgeRefused) throw new AskError(`Nothing was sent: ${err.message}. Don't try again.`);
      throw err;
    }
  },
});

export const reminderTools = (team: Reminders): GymTool[] => [dayOf(team), dayOfSend(team)];
