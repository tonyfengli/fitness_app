/**
 * A note about a lead, on their Notes tab in Kilo. It only adds: nothing here changes or deletes a note
 * that is there. Asked once it shows the lead and the exact words and saves nothing; asked again with the
 * code it gave for exactly that, it saves. Its words stay in Kilo: neither our call log nor the activity
 * record keeps them. Kilo has one login for all of it, so the note itself begins with who said it, and ends
 * with how it got there: that is also how the gym app knows whose it is (lead-record/notes.ts).
 */

import { createHash } from "node:crypto";
import { z } from "zod/v4";

import type { noteOn, staff } from "../../kilo-leads";
import type { LeadRow, savedLeads } from "../../lead-record/store";
import type { recordActivity } from "../../team/activity";
import type { founders } from "../../team/people";
import type { GymTool } from "../gym-mcp";
import { contactUrl } from "../../kilo";
import { ptDate } from "../../kilo-leads-core";
import { GONE } from "../../lead-record/facts";
import { savedThrough } from "../../lead-record/notes";
import { findLeads } from "../../lead-record/page";
import { firstName } from "../../team/people";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { actingFor, through } from "./acting";

export interface LeadNotes {
  founders: typeof founders;
  savedLeads: typeof savedLeads;
  staff: typeof staff;
  noteOn: typeof noteOn;
  recordActivity: typeof recordActivity;
}

const NOTE = {
  lead: z.string().min(2).max(80).describe("The lead: their full name, or the code or Kilo id from another tool"),
  said_by: z.string().min(1).max(40).describe("First name of the one who knows it: who had the talk or gave the information, even when someone else passes it on. 'me' = the person you work for, when it is their own. Not clear who? Ask first."),
  note: z.string().min(3).max(600).describe("What they told you, on one line, in their words: what the lead said, what holds them back, what comes next. Nothing they didn't say. Leave out who said it: that is put in front. When a card was closed: begin with the reason, e.g. 'Price. Too much for twice a week'"),
  code: z.string().max(20).optional().describe("Only for saving: the code of the note you showed, after their yes to exactly those words"),
};

const MOST_NAMED = 6; // when a name fits several leads: past this a full name is quicker than a list
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
/** Its words and numbers only, however Kilo dresses them up */
const bare = (s: string) => s.replace(/<[^<>]+>/g, " ").replace(/&(\w+|#x?[\da-f]+);/gi, " ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Asked for again because nobody was sure it went through. The same words on another day are another note. */
const AGAIN_MS = 3600_000;
const codeOf = (kiloId: string, body: string) => createHash("sha256").update(`${kiloId}\n${body}`).digest("hex").slice(0, 8);
const about = (l: LeadRow) => `came in ${ptDate(l.cameInAt)}, ${l.source}, ${l.card ? `card ${l.card} (${l.cardStatus ?? "open"})` : "no card"}${l.leftOut ? `, not counted as a lead (${l.leftOut})` : ""}`;

function theOne(leads: LeadRow[], said: string): LeadRow {
  const found = findLeads(leads.filter((l) => l.leftOut !== GONE), said);
  if (found.length === 1) return found[0]!;
  if (!found.length) throw new AskError(`Nothing was changed: no lead called "${said}". Someone new shows up here within the hour; until then the note goes into Kilo by hand. Check the spelling, or look them up with lead_pages.`);
  if (found.length > MOST_NAMED) throw new AskError(`Nothing was changed: ${found.length} leads fit "${said}". Ask for the full name.`);
  throw new AskError(`Nothing was changed: ${found.length} leads fit "${said}". Ask which one, then use their Kilo id:\n${found.map((l) => `- ${l.name}: ${about(l)}. Kilo id ${l.kiloId}`).join("\n")}`);
}

const leadNote = (gym: LeadNotes): GymTool => ({
  name: "lead_note",
  title: "Save a note about a lead in Kilo",
  description:
    "ADDS a note to a lead in Kilo, where everyone who works with the lead sees it. It can't change or delete a note, and it messages nobody. " +
    "Use it when someone tells you how a call or a visit went, why a card was closed, or anything else about a lead worth knowing, and wants it kept. Never for something a lead wrote, something you worked out yourself, or on your own account. " +
    "Two steps. First without code: nothing is saved, and you get the lead and the exact words. Show both, and ask. Only after a yes to exactly that, ask again with the same inputs and the code. Anything changed means showing it again. " +
    "It doesn't make a task: if the note says to call back, say that somebody has to put a task with a day on the lead in Kilo.",
  input: inputOf(NOTE),
  changes: "adds",
  notKept: ["note"],
  run: async (given, caller) => {
    const asked = given as z.infer<z.ZodObject<typeof NOTE>>; // checked against `input` before it gets here
    const { me } = await actingFor(caller, gym.founders);
    const who = oneLine(/^(me|myself|i)$/i.test(asked.said_by.trim()) ? firstName(me) : asked.said_by);
    if (!/^\p{L}[\p{L}'’. -]*$/u.test(who)) throw new AskError("Nothing was changed: said_by has to be the first name of a person. Ask who it is from.");
    const name = `${who.charAt(0).toUpperCase()}${who.slice(1)}`;
    const typed = oneLine(asked.note);
    const text = typed.toLowerCase().startsWith(`${name.toLowerCase()}:`) ? typed.slice(name.length + 1).trim() : typed;
    if (!/\p{L}{2}/u.test(text)) throw new AskError("Nothing was changed: the note is empty.");
    const body = `${name}: ${text} ${savedThrough(caller.id)}`;

    const lead = theOne(await gym.savedLeads(), asked.lead);
    const code = codeOf(lead.kiloId, body);
    if (asked.code?.trim().toLowerCase() !== code) {
      return [
        asked.code ? "NOT SAVED: that code was for another lead or other words. This is what would be saved now:" : "NOT SAVED YET. This is what would be saved:",
        `Lead: ${lead.name} (${about(lead)})`,
        `Note: "${body}"`,
        `Show the lead and the note word for word, and ask if you should save it. After a yes: lead_note again with the same lead, said_by and note, and code = ${code}.`,
      ].join("\n");
    }

    // Kilo shows whose login a note was written with. Without it Kilo shows nobody, and the note still says who said it.
    const login = (await gym.staff().catch(() => null))?.persons.find((p) => firstName(p).toLowerCase() === firstName(me).toLowerCase())?.userIds[0];
    const { added } = await gym.noteOn(lead.kiloId, body, login, (there) => bare(there.body ?? "") === bare(body) && Date.now() - Date.parse(there.dateAdded) < AGAIN_MS);
    const link = contactUrl(lead.kiloId);
    if (!added) return `Already in Kilo, so it wasn't added again. ${lead.name}: "${body}"\n${link}`;
    // Without its words: those stay in Kilo
    await gym.recordActivity({ userId: me.userId, kind: "lead_note_added", subjectType: "lead", subjectId: lead.kiloId, summary: `Added a note from ${name} to the lead ${lead.name} in Kilo ${through(caller)}` });
    return `Saved in Kilo on ${lead.name}: "${body}"\n${link}\nIt can only be changed or taken out in Kilo itself.`;
  },
});

export const leadNoteTools = (gym: LeadNotes): GymTool[] => [leadNote(gym)];
