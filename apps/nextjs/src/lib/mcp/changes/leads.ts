/**
 * Keeping what an assistant found when it read a lead, so nobody has to read them again and the answers
 * can be counted (lead_funnel). The pages come from lead_pages; the choices from lib/lead-record/answers.ts.
 * It only adds to the gym's own record. Nothing here writes to Kilo or messages anyone.
 */

import { z } from "zod/v4";

import type { Question } from "../../lead-record/answers";
import type { GivenAnswers, saveAnswers } from "../../lead-record/views";
import type { GymTool } from "../gym-mcp";
import { ANSWERS, LeadAskError, SUMMARY_CHARS } from "../../lead-record/answers";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { traceOfCall } from "./acting";

const AT_ONCE = 20;

const choice = <Q extends Question>(question: Q, about: string) => {
  const choices = ANSWERS[question] as Record<string, string>;
  return z.enum(Object.keys(choices) as [string, ...string[]]).describe(`${about} ${Object.entries(choices).map(([k, means]) => `${k} = ${means}`).join("; ")}.`);
};

const ANSWER = z.object({
  code: z.string().max(40).describe("The code on the page's first line, copied exactly"),
  wants: choice("wants", "What they are after."),
  blocker: choice("blocker", "What is in the way of booking or joining, going by their own words."),
  interest: choice("interest", "How keen they are now."),
  promised: choice("promised", "The last thing we said we'd do that the page doesn't show done."),
  summary: z.string().min(5).max(400).describe(`One plain sentence, at most ${SUMMARY_CHARS} characters: where it stands and what would move it. No phone numbers or addresses.`),
  notALead: z.boolean().optional().describe("true only for someone who was never a possible member: selling something, looking for work, a wrong number. It only flags them (lead_fixes, kind not_a_lead): they count until a person closes the card in Kilo as 'Not a real lead'."),
});

const leadAnswers = (save: typeof saveAnswers): GymTool => ({
  name: "lead_answers",
  title: "Keep what you found in the leads you read",
  description:
    "ADDS to the gym's own lead record: what you found on each page from lead_pages. The second half of reading leads: whenever you have read pages, save one answer for every page before you ask for more, without being asked. " +
    "It changes nothing in Kilo and messages nobody. The answers are what lead_funnel counts for 'why don't they book?', and a lead you have answered isn't handed out again until they write again. " +
    "Pick from the lists going by what the page says, never by a guess: for a thing they never said there is a choice too. Saving a page again replaces what counts; the older answer stays on record.",
  input: inputOf({ answers: z.array(ANSWER).min(1).max(AT_ONCE).describe(`One for each page, up to ${AT_ONCE}`) }),
  changes: "adds",
  run: async (given, caller) => {
    const { answers } = given as { answers: GivenAnswers[] }; // checked against `input` before it gets here
    try {
      const { saved } = await save(answers, traceOfCall(caller));
      return `Saved ${saved.length} lead${saved.length === 1 ? "" : "s"}: ${saved.join(", ")}.`;
    } catch (err) {
      if (err instanceof LeadAskError) throw new AskError(`Nothing was changed: ${err.message}`);
      throw err;
    }
  },
});

export const leadTools = (gym: { saveAnswers: typeof saveAnswers }): GymTool[] => [leadAnswers(gym.saveAnswers)];
