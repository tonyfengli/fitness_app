/**
 * One lasting thing about working with the founder an assistant works for, on their profile, where G1 Bot
 * reads it too. Marked as an assistant's note, so it shows in the weekly check on the Team tab,
 * where a founder can take it off.
 */

import { z } from "zod/v4";

import type { recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { addNote, getProfile } from "../../team/profile";
import type { GymTool } from "../gym-mcp";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { actingFor, CHANNEL, through, traceOfCall } from "./acting";
import { dayText } from "./days";

export interface Profiles {
  founders: typeof founders;
  getProfile: typeof getProfile;
  addNote: typeof addNote;
  recordActivity: typeof recordActivity;
}

const NOTE = {
  kind: z.enum(["preference", "responsibility", "focus", "pattern", "fact"]).describe("preference = how they like things. responsibility = what they own. focus = what they're on right now. pattern = how they tend to work. fact = something else about their role."),
  text: z.string().min(5).max(500).describe("One specific line: 'Wants churn as a rate and as names, never only one of them'"),
};

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const founderNote = (team: Profiles): GymTool => ({
  name: "founder_note",
  title: "Remember something about how they work",
  description:
    "CHANGES the founder's profile (founder_profile): adds one dated line about the person you work for, which the gym's other assistants read too. " +
    "Use it when they ask you to remember something about how they work, or tell you something about it that will still be true next month. Only about their work at the gym: nothing personal, nothing about another founder, no gym numbers, nothing they asked you not to keep. " +
    "Read founder_profile first, so you don't repeat what is there. The founders see every note, and can take it off.",
  input: inputOf(NOTE),
  changes: "adds",
  run: async (given, caller) => {
    const { kind, ...rest } = given as z.infer<z.ZodObject<typeof NOTE>>; // checked against `input` before it gets here
    const text = rest.text.replace(/\s+/g, " ").trim();
    if (text.length < 5) throw new AskError("Nothing was changed: the note is empty.");
    const { me } = await actingFor(caller, team.founders);
    const profile = await team.getProfile(me.userId);
    if (!profile) throw new Error("the founder has no profile");
    const there = profile.notes.find((n) => plain(n.text) === plain(text));
    if (there) return `Already on their profile since ${dayText(new Date(there.createdAt))}: "${there.text}"`;
    await team.addNote(me.userId, { kind, text }, { kind: "agent" }, CHANNEL, traceOfCall(caller));
    await team.recordActivity({ userId: me.userId, kind: "profile_updated", subjectType: "profile", subjectId: me.userId, summary: `Added to their profile (${kind}): "${text}" ${through(caller)}` });
    return `Noted (${kind}): "${text}"\nIt's on the Team tab, where a founder can take it off.`;
  },
});

export const founderNoteTools = (team: Profiles): GymTool[] => [founderNote(team)];
