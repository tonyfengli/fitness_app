/**
 * Where something the caller said yes to goes on a real shift: a note in Kilo about a lead, the outreach record
 * about a member, "onboarded" for a welcome call, the team's tasks for their own. Each only once: the notes and
 * the record refuse the same thing twice. A visit isn't booked and a card isn't closed from here; when Kilo
 * doesn't show it yet, that is said.
 */

import type { kiloHas, noteOn, staff } from "../kilo-leads";
import type { Caller } from "../mcp/gym-mcp";
import type { checkedOutreach, saveOutreach, saveRetentionEvent } from "../outreach";
import type { recordActivity } from "../team/activity";
import type { founders } from "../team/people";
import type { changeDeadline, complete, getTask } from "../team/tasks";
import type { Save } from "./thread";
import type { Item, Result, Shift } from "./types";
import { ptDay } from "../kilo-leads-core";
import { savedThrough } from "../lead-record/notes";
import { actingFor, CHANNEL, through } from "../mcp/changes/acting";
import { pacificTime } from "../mcp/changes/days";
import { OutreachRefused } from "../outreach";
import { firstName } from "../team/people";
import { TeamRuleError } from "../team/tasks";
import { needsNoYes, TellError } from "./tell";
import { fullDay, noteFor } from "./words";

export interface Systems {
  founders: typeof founders;
  staff: typeof staff;
  noteOn: typeof noteOn;
  kiloHas: typeof kiloHas;
  checkedOutreach: typeof checkedOutreach;
  saveOutreach: typeof saveOutreach;
  saveRetentionEvent: typeof saveRetentionEvent;
  getTask: typeof getTask;
  complete: typeof complete;
  changeDeadline: typeof changeDeadline;
  recordActivity: typeof recordActivity;
}

/** Whose words they are, as the founders want it in the system: the shift, never a founder's name */
const callerOf = (shift: Shift) => (shift.half === "morning" ? "Morning caller" : "Afternoon caller");
const bare = (s: string) => s.replace(/<[^<>]+>/g, " ").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const AGAIN_MS = 3600_000;

export function realSaves(gym: Systems, caller: Caller): Save {
  const lead = async (item: Item, r: Result, shift: Shift) => {
    if (needsNoYes(r, item)) return { to: null }; // Kilo shows the call by itself
    const { me } = await actingFor(caller, gym.founders);
    const body = `${callerOf(shift)}: ${noteFor(r)} ${savedThrough(caller.id)}`;
    const login = (await gym.staff().catch(() => null))?.persons.find((p) => firstName(p).toLowerCase() === firstName(me).toLowerCase())?.userIds[0];
    const { added } = await gym.noteOn(item.ref, body, login, (there) => bare(there.body ?? "") === bare(body) && Date.now() - Date.parse(there.dateAdded) < AGAIN_MS);
    if (added) await gym.recordActivity({ userId: me.userId, kind: "lead_note_added", subjectType: "lead", subjectId: item.ref, summary: `Added a note from the ${callerOf(shift).toLowerCase()} to the lead ${item.name} in Kilo ${through(caller)}` });
    const naming = r.name ? `put the name ${r.name} on the contact` : null;
    const still = (what: string | null) => ({ to: "kilo", ...((what ?? naming) && { todo: [what, naming].filter(Boolean).join(", and ") }) });
    if (r.outcome !== "visit" && r.outcome !== "closed") return still(null);
    const has = await gym.kiloHas(item.ref, r.visitAt ? ptDay(r.visitAt) : null).catch(() => null); // not knowing is no reason to say it is missing
    if (r.outcome === "visit" && has && !has.booked) return still(`book ${r.name ?? item.label}'s visit on ${fullDay(ptDay(r.visitAt!))}`);
    if (r.outcome === "closed" && has?.cardOpen) return still(`close ${r.name ?? item.label}'s card`);
    return still(null);
  };

  const member = async (item: Item, r: Result) => {
    const { me } = await actingFor(caller, gym.founders);
    const outcome = ({ talked: "reached", no_answer: "no_answer", voicemail: "voicemail", texted: "texted" } as const)[r.outcome as "talked"];
    try {
      const outreach = await gym.checkedOutreach({ memberId: item.ref, outreachMethod: r.outcome === "texted" ? "sms" : "phone", outcome, notes: r.said ?? undefined, followUpOn: r.backOn ?? undefined, context: item.kind === "welcome" ? "new_members" : undefined }, me.name);
      await gym.saveOutreach(outreach);
      await gym.recordActivity({ userId: me.userId, kind: "outreach_logged", subjectType: "member", subjectId: item.ref, summary: `Wrote down an outreach to ${item.name} ${through(caller)}` });
    } catch (err) {
      if (!(err instanceof OutreachRefused)) throw err;
      if (!err.message.startsWith("Already on record")) throw new TellError(err.message);
    }
    if (item.kind === "welcome" && r.outcome === "talked") await gym.saveRetentionEvent({ memberId: item.ref, memberName: item.name, eventType: "onboarded", context: "new_members", eventDate: ptDay(Date.now()), createdBy: me.name });
    return { to: "outreach" };
  };

  const task = async (item: Item, r: Result) => {
    const [{ actor }, found] = await Promise.all([actingFor(caller, gym.founders), gym.getTask(item.ref)]);
    if (!found) throw new TellError("the task is gone");
    try {
      if (r.outcome === "done") await gym.complete(found, actor, CHANNEL, r.said ?? undefined);
      else await gym.changeDeadline(found, actor, CHANNEL, pacificTime(r.backOn!)!, r.said ?? undefined);
    } catch (err) {
      if (err instanceof TeamRuleError) throw new TellError(err.message);
      throw err;
    }
    return { to: "tasks" };
  };

  return (item, r, shift) => (item.kind === "lead" ? lead(item, r, shift) : item.kind === "task" ? task(item, r) : member(item, r));
}
