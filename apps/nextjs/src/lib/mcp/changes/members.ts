/**
 * Writing down that a founder reached out to a member, for an assistant that works for one of them. The
 * checks are G1 Bot's (lib/outreach.ts): a current member, a day that has come, not already on
 * record, with names and money from the gym's own lists. Nothing here contacts anyone.
 */

import { z } from "zod/v4";

import type { checkedOutreach, saveOutreach } from "../../outreach";
import type { recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { GymTool } from "../gym-mcp";
import { OutreachRefused } from "../../outreach";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { outreachLine } from "../look-ups/retention";
import { pacificAt } from "../look-ups/wording";
import { actingFor, named, through } from "./acting";

export interface Members {
  founders: typeof founders;
  checkedOutreach: typeof checkedOutreach;
  saveOutreach: typeof saveOutreach;
  recordActivity: typeof recordActivity;
}

const METHODS = { call: "phone", text: "sms", email: "email", in_person: "in_person" } as const;
const DAY = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const OUTREACH = {
  memberId: z.string().regex(/^\d+$/).max(12).describe("The member's number, from at_risk, members, billing or outreach"),
  method: z.enum(["call", "text", "email", "in_person"]),
  outcome: z.enum(["reached", "no_answer", "voicemail"]).optional().describe("A call needs it: did they pick up? For a text or an email, only when the member answered (reached)."),
  note: z.string().max(500).optional().describe("What was said about it, in the founder's words: 'travelling, back on the 15th'. Leave out when they said nothing more."),
  followUpOn: DAY.optional().describe("Only when they gave a day to check back."),
  date: DAY.optional().describe("The day it happened, when that wasn't today. Never a day to come."),
  by: z.string().max(60).optional().describe("The founder who reached out, by first name, when it wasn't the person you work for. In a group chat that is whoever wrote the message."),
};

const outreachLog = (gym: Members): GymTool => ({
  name: "outreach_log",
  title: "Write down a call, text or talk with a member",
  description:
    "CHANGES the gym's outreach record: adds one contact with one member that a founder has already made ('called her, no answer', 'just texted him about his payment', 'talked to her at the desk, she's back next week'). It doesn't contact anyone. " +
    "Their word is enough, from their own phone too: Kilo doesn't see that. Save it as soon as they say it, because that moment is kept as the time; for somebody who owes money or isn't being charged it then stands behind their name on the sales list. " +
    "Only what a founder tells you happened, never your own guess. For a call with no result given, ask 'did they pick up?'. When the name could be two members, ask which. " +
    "One call for each member and each contact: 'called, then texted' is two. A line can't be taken back from here, so be sure of the member first. " +
    "Afterwards say in one line what the answer says was saved. If it says no, nothing was saved: say why.",
  input: inputOf(OUTREACH),
  changes: "adds",
  run: async (given, caller) => {
    const args = given as z.infer<z.ZodObject<typeof OUTREACH>>; // checked against `input` before it gets here
    if (args.method === "call" && !args.outcome) throw new AskError("Nothing was changed: for a call, say what happened (reached, no_answer or voicemail). Ask them if they didn't say.");
    if (args.method !== "call" && args.outcome && args.outcome !== "reached") throw new AskError(`Nothing was changed: ${args.outcome} is for a call. For ${args.method}, use reached or leave it out.`);
    const outcome = args.outcome ?? { call: undefined, text: "texted" as const, email: "emailed" as const, in_person: "reached" as const }[args.method];
    const { all, me } = await actingFor(caller, gym.founders);
    const founder = args.by ? named(args.by, { all, me }) : me;
    const said = { memberId: args.memberId, outreachMethod: METHODS[args.method], outcome, notes: args.note?.trim(), followUpOn: args.followUpOn, eventDate: args.date };
    try {
      const outreach = await gym.checkedOutreach(said, founder.name);
      await gym.saveOutreach(outreach);
      const line = outreachLine(outreach);
      await gym.recordActivity({ userId: me.userId, kind: "outreach_logged", subjectType: "member", subjectId: args.memberId, summary: `Wrote down an outreach: ${line} ${through(caller)}` });
      return `Saved ${pacificAt(new Date().toISOString())}: ${line}. If they owe money or aren't being charged, it now stands behind their name on the sales list${args.date ? "" : ", with that time"}.`;
    } catch (err) {
      if (err instanceof OutreachRefused) throw new AskError(`Nothing was changed: ${err.message}`);
      throw err;
    }
  },
});

export const memberTools = (gym: Members): GymTool[] => [outreachLog(gym)];
