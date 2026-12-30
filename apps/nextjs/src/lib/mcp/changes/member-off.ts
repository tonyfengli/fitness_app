/**
 * Taking a member off the sales list, and putting them back, for an assistant that works for a founder. Off means off until
 * somebody puts them back, however much they owe. It is kept in the gym's own record alone: nothing here changes Kilo or
 * GymMaster or messages anyone, and every other answer counts them as before. What it does to a list: ../../member-list/facts.ts.
 */

import { z } from "zod/v4";

import type { offNow, putBack, takeOff } from "../../member-list/store";
import type { toPutBack, toTakeOff } from "../../member-list/views";
import type { recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { GymTool } from "../gym-mcp";
import { dollars } from "../../member-list/facts";
import { MemberAskError } from "../../member-list/views";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { fillThePlace } from "../look-ups/sales-list";
import { pacificDay } from "../look-ups/wording";
import { actingFor, through } from "./acting";

export interface MembersOff {
  founders: typeof founders;
  toTakeOff: typeof toTakeOff;
  toPutBack: typeof toPutBack;
  offNow: typeof offNow;
  takeOff: typeof takeOff;
  putBack: typeof putBack;
  recordActivity: typeof recordActivity;
}

const INPUT = {
  who: z.string().min(1).max(80).describe("Their member number from call_list, or the name they said"),
  action: z.enum(["take_off", "put_back"]),
  reason: z.string().max(300).optional().describe("take_off: why, in their words, when they said it. Never ask for one."),
};

const IN_ONE_LINE = "Answer in one short line, by name. Don't send the whole list unless they ask for it.";

const memberOff = (gym: MembersOff): GymTool => ({
  name: "member_off",
  title: "Take a member off the sales list, or put them back",
  description:
    "CHANGES who can be on the sales list: take_off keeps one member off it, off the payments line and off the four of the day, from now until somebody puts them back, however much they owe; put_back ends that. " +
    "Use it when the person you work for says it about a member: 'take Ada off the payments', 'leave Ben out', 'I don't want to see her on the list', 'put Ada back'. Never on your own idea, and never only in your own text: the app leaves them out of every list from then on. " +
    "It is about this list alone: they stay a member, and who owes money still counts them everywhere else. It changes nothing in Kilo or GymMaster and messages nobody. " +
    "Who is off now is under the list in call_list. When two people could be meant, ask which one first. A lead can't be taken off here: they leave the list when somebody moves their card in Kilo. A task is task_update.",
  input: inputOf(INPUT),
  changes: "replaces",
  notKept: ["who", "reason"],
  run: async (given, caller) => {
    const { who, action, reason } = given as z.infer<z.ZodObject<typeof INPUT>>; // checked against `input` before it gets here
    const { me } = await actingFor(caller, gym.founders);
    const note = (member: { memberId: string }, summary: string) => gym.recordActivity({ userId: me.userId, kind: "member_list_changed", subjectType: "member", subjectId: member.memberId, summary: `${summary} ${through(caller)}` });
    try {
      if (action === "put_back") {
        const member = gym.toPutBack(who, await gym.offNow());
        if (!(await gym.putBack(member.memberId, me.userId))) throw new MemberAskError(`${member.name} was put back a moment ago already`);
        await note(member, `Put ${member.name} back on the sales list`);
        return `Back: ${member.name} (member ${member.memberId}). With money owed they are on the payments line again, unless they have just written back. Without, they can be chosen again tomorrow morning, and are one of today's four only if nobody got their place. ${IN_ONE_LINE}`;
      }
      const member = await gym.toTakeOff(who);
      if (!member.isCurrent) throw new MemberAskError(`${member.name} (member ${member.memberId}) isn't a current member, so they aren't on the list anyway`);
      const { isNew, since } = await gym.takeOff(member, reason?.replace(/\s+/g, " ").trim() ?? null, me.userId);
      if (!isNew) return `Nothing to change: ${member.name} (member ${member.memberId}) has been off the list since ${pacificDay(since.toISOString())}. ${IN_ONE_LINE}`;
      await note(member, `Took ${member.name} off the sales list`);
      return [
        `Off the list: ${member.name} (member ${member.memberId}), until somebody puts them back.${member.owes ? ` They still owe ${dollars(member.owes)}, and who asks who owes money is still told.` : ""}`,
        ...(member.isPicked ? ["", ...fillThePlace(1)] : [IN_ONE_LINE]),
      ].join("\n");
    } catch (err) {
      if (err instanceof MemberAskError) throw new AskError(`Nothing was changed: ${err.message.replace(/\.$/, "")}.${action === "take_off" ? " A lead can't be taken off here: that is their card in Kilo." : ""}`);
      throw err;
    }
  },
});

export const memberOffTools = (gym: MembersOff): GymTool[] => [memberOff(gym)];
