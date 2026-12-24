/**
 * Look-up about leads: Kilo follow-up, and the morning brief's data in one answer.
 * Wording moved from G1 Bot's tools (ai-crew gym/gym-mcp/server.mjs).
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/prefer-nullish-coalescing -- the gym's pages aren't typed for callers; read.ts checks the fields instead; an empty text falls back too, so || is meant */

import { z } from "zod/v4";

import type { GymTool } from "../gym-mcp";
import type { Json, Read } from "./read";
import { day, lookUp, words } from "./look-up";
import { pacific, pacificDay, pacificToday, who } from "./wording";

// The morning brief's data in one answer: Kilo's lead part (built by the gym app), then failed
// payments, the at-risk count and one person's open tasks. Every line is code; an assistant writes
// the messages from it.
const RETENTION_URL = "https://app.g1fitnessoc.com/kpi?tab=retention";

async function leadBrief(read: Read, date: string | undefined, person: string) {
  const past = date !== undefined && date < pacificToday();
  const soft = (p: Promise<Json>): Promise<Json> => p.catch((err: unknown) => ({ _error: err instanceof Error ? err.message : String(err) }));
  const [leads, payments, atRisk, tasks] = await Promise.all([
    read("leads", { view: "brief", date }),
    soft(read("payments")),
    soft(read("at-risk")),
    soft(read("tasks")),
  ]);
  const lines = [leads.text.replace(/\nData: live from Kilo[^\n]*$/, "")];
  if (past) lines.push("", "(Payments, at-risk and tasks below are as of now: there is no history of them for past days.)");

  lines.push("");
  if (payments._error) lines.push(`FAILED PAYMENTS: could not read (${payments._error})`);
  else {
    const failed = (payments.members ?? [])
      .map((m: Json) => ({ m, f: (m.ledger ?? []).flatMap((l: Json) => l.failed ?? []).filter((f: Json) => !f.recovered) }))
      .filter((x: Json) => x.f.length);
    const other = (payments.members ?? []).filter((m: Json) => m.needsAttention).length - failed.length;
    lines.push(`FAILED PAYMENTS (a failed charge not recovered since; amounts left out on purpose): ${failed.length}`);
    for (const { m, f } of failed) {
      const last = f[f.length - 1];
      lines.push(`- ${who(m)} | ${f.length} failed charge${f.length === 1 ? "" : "s"}, last ${last.date}${last.reason ? ` (${last.reason})` : ""}`);
    }
    if (other > 0) lines.push(`Other billing that needs attention (owes, no card, short billing): ${other}. Ask "which members' billing needs attention right now" for them.`);
  }

  lines.push("");
  if (atRisk._error) lines.push(`AT RISK: could not read (${atRisk._error})`);
  else lines.push(`AT RISK: ${atRisk.summary?.totalAtRisk ?? (atRisk.atRiskMembers ?? []).length} members right now. Full list: ${RETENTION_URL}`);

  lines.push("");
  if (tasks._error) lines.push(`OPEN TASKS FOR ${person.toUpperCase()}: could not read (${tasks._error})`);
  else {
    const first = person.trim().toLowerCase();
    const mine = (tasks.tasks ?? []).filter((t: Json) => (t.owner ?? "").toLowerCase().split(" ")[0] === first);
    lines.push(`OPEN TASKS FOR ${person.toUpperCase()} (soonest due first): ${mine.length}`);
    for (const t of mine) {
      const flags = [t.hardDeadline ? "hard deadline" : "", t.status !== "open" ? t.status : ""].filter(Boolean).join(", ");
      lines.push(`- ${t.title} | due ${pacificDay(t.dueAt)}${flags ? ` | ${flags}` : ""}`);
    }
  }
  lines.push("", `Data: leads live from Kilo, payments from GymMaster, at-risk and tasks from the gym app. Generated ${pacific(new Date().toISOString())} (Pacific).`);
  return { data: { leads: leads.data, payments, atRisk, tasks }, text: lines.join("\n") };
}

export const leadLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "lead_followup",
    title: "Lead follow-up in Kilo",
    description:
      "Live, read-only lead follow-up data from Kilo (the lead CRM), as a finished answer to relay. Views: " +
      "summary = all of the below in one answer (use when unsure); waiting = leads whose last message is theirs, longest wait first; " +
      "new = leads added yesterday and today, with who touched each first and how soon; appointments = the day's tours and trials with show/no-show, plus the day before's no-shows; " +
      "activity = each person's hand-sent texts, emails, calls and notes for the day, total and inside 9-12 (automated messages not counted); " +
      "story = one lead's full timeline (lead = name, phone or Kilo id); " +
      "brief = the morning brief's data in one answer: every waiting lead with their last message in full, our last reply and flags, new leads nobody has touched, " +
      "today's activity (so far), failed payments, the at-risk count and one person's open tasks (person, default David); with date, the leads part is as of the end of that day. " +
      "Use for: leads, CRM follow-up, who replied to leads, the 9 to 12 window, no-shows, trial or tour appointments, a lead's history.",
    input: {
      view: z.enum(["summary", "waiting", "new", "appointments", "activity", "story", "brief"]).describe("Which answer."),
      date: day("Day, YYYY-MM-DD (default today, Pacific; activity goes back 14 days)."),
      person: words("activity: one person's first name, e.g. 'David'. brief: whose open tasks (default David)."),
      lead: words("story only: the lead's name, phone or Kilo contact id."),
    },
    note: "Send the text above as it is: same numbers, names, times and labels, nothing added. No sums, percentages or judgement of anyone's work. If it does not answer the question, ask the tool again with another view.",
    run: async ({ view, date, person, lead }) => {
      if (view === "brief") return leadBrief(read, date, person?.trim() || "David");
      const { text, data } = await read("leads", { view, date, person, lead });
      return { data, text };
    },
  }),
];
