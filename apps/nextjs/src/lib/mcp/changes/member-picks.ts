/**
 * Keeping which members the assistant chose for today's sales list. It only adds to the gym's own record, once a day, and
 * again for the place of somebody a founder took off the list (member-off.ts): nothing here writes to Kilo or GymMaster or
 * messages anyone. Whoever owes money or isn't being charged is on the list by a fixed rule and can't be chosen. The cards
 * come from member_cards; the answer is the finished list.
 */

import { z } from "zod/v4";

import type { MemberFacts, MemberPick, Reason, Sorted } from "../../member-list/facts";
import type { savePicks } from "../../member-list/store";
import type { sortedNow } from "../../member-list/views";
import type { GymTool } from "../gym-mcp";
import type { Read } from "../look-ups/read";
import { ptDay } from "../../kilo-leads-core";
import { PICKS } from "../../member-list/facts";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { currentList } from "../look-ups/sales-list";
import { traceOfCall } from "./acting";

/** With the name in front it has to stay on one line of a phone */
const MOST_WORDS = 4;

export interface MemberPicking {
  sortedNow: typeof sortedNow;
  savePicks: typeof savePicks;
  read: Read;
}

const PICK = z.object({
  member: z.string().regex(/^\d+$/).max(12).describe("The member number on their card"),
  line: z.string().min(3).max(60).describe(`Why them, for the list, in at most ${MOST_WORDS} words, without their name: "3 weeks quiet", "welcome, joined Dec 24", "new, no class yet", "healed from surgery"`),
  why: z.string().min(10).max(300).describe("One sentence for whoever asks later, with the facts from the card it rests on"),
});
type Chosen = z.infer<typeof PICK>;

const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** Without the name in front, a dot at the end or an emoji: the list adds what belongs there */
function lineOf(m: MemberFacts, said: string): string {
  const line = oneLine(said.replace(/\p{Extended_Pictographic}|\uFE0F/gu, ""));
  const [first = ""] = m.name.split(" ");
  const [name = "", ...rest] = line.split(":");
  const isTheirName = rest.length > 0 && name.split(" ")[0]!.toLowerCase() === first.toLowerCase();
  return (isTheirName ? rest.join(":").trim() : line).replace(/\.$/, "");
}
/** What ticks them off: somebody away has to come or answer, for somebody new a hello is enough */
const reasonFor = (m: MemberFacts): Reason => (m.quiet ? "come_back" : "welcome");

/** The four as they are saved, or an AskError that says what to change */
export function checked(chosen: Chosen[], { money, others, resting, toPick }: Sorted): Omit<MemberPick, "pickedAt" | "place">[] {
  const refuse = (why: string) => new AskError(`Nothing was saved: ${why}`);
  const ids = chosen.map((c) => c.member);
  const members = chosen.map((c) => {
    const member = others.find((m) => m.memberId === c.member);
    if (member) return { ...c, member };
    const rests = resting.find((r) => r.member.memberId === c.member);
    if (rests) throw refuse(`${rests.member.name} ${rests.why}. Choose somebody else.`);
    const onLine = money.find((m) => m.memberId === c.member);
    if (onLine) throw refuse(`${onLine.name} ${onLine.flag === "owes" ? "owes money and is on the payments line" : "isn't being charged and is on the line for that"} already. Choose somebody else.`);
    throw refuse(`member ${c.member} isn't on any card of today. Use the member numbers from member_cards.`);
  });
  if (new Set(ids).size !== ids.length) throw refuse("somebody is on it twice.");
  if (ids.length !== toPick) throw refuse(`it takes exactly ${toPick} of the cards, and you passed ${ids.length}.`);
  const tooLong = members.filter(({ member, line }) => lineOf(member, line).split(" ").length > MOST_WORDS);
  if (tooLong.length) throw refuse(`at most ${MOST_WORDS} words a line, so it stays on one: ${tooLong.map((t) => `"${t.line}"`).join(", ")}.`);
  return members.map(({ member, line, why }) => ({ memberId: member.memberId, name: member.name, reason: reasonFor(member), line: lineOf(member, line), why: oneLine(why) }));
}

const memberPicks = (gym: MemberPicking): GymTool => ({
  name: "member_picks",
  title: "Save today's members for the sales list",
  description:
    `ADDS to the gym's own record: which members you chose from member_cards for today's sales list. The second half of picking them: whenever you have read the cards, save your choice right away, without being asked. It answers with the finished list, which is what you send, or says what is still to be picked before that. ` +
    "Once a day: they stay the same until tomorrow and are only ticked off. Somebody the person you work for doesn't want on it is taken off with member_off, and then you choose one for the free place here. It changes nothing in Kilo or GymMaster and messages nobody. " +
    `Pass only the ones you chose, best first: ${PICKS}, or as many as member_cards says. Whoever owes money or isn't being charged is on the list by itself.`,
  input: inputOf({ picks: z.array(PICK).max(PICKS).describe("As many as member_cards says, the most important first.") }),
  changes: "adds",
  notKept: ["picks"],
  run: async (given, caller) => {
    const { picks } = given as { picks: Chosen[] }; // checked against `input` before it gets here
    const sorted = await gym.sortedNow();
    const isLater = sorted.isPicked; // the morning's choice is there: at most a place is free
    if (!sorted.toPick && !isLater) throw new AskError("Nothing was saved: there is nobody to choose today. Send what call_list gives you.");
    const rows = sorted.toPick ? checked(picks, sorted) : [];
    const { saved } = await gym.savePicks(ptDay(new Date()), rows, traceOfCall(caller), sorted.off);
    const { text } = await currentList(gym.read);
    if (!saved) return `Today's members were picked already, so yours weren't saved: the ones on this list count all day.\n\n${text}`;
    if (!isLater) return `Saved.\n\n${text}`;
    return [
      `Saved: ${rows.map((r) => `${r.name}, "${r.line}"`).join("; ")} ${rows.length > 1 ? "have the free places" : "has the free place"}.`,
      "If they have just asked you to take somebody off, answer in two short lines, by name: who is off until they are put back, and who is on the list instead. Don't send the whole list then.",
      "If the list itself was due or asked for:",
      "",
      text,
    ].join("\n");
  },
});

export const memberPickTools = (gym: MemberPicking): GymTool[] => [memberPicks(gym)];
