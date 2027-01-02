/** Look-up on the gym's daily record: what changed between two days (lib/daily-record). */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- the gym's pages aren't typed for callers; read.ts checks the fields instead */

import type { ChangeKind } from "../../daily-record/changes";
import type { GymTool } from "../gym-mcp";
import type { Json, Read } from "./read";
import { CHANGES } from "../../daily-record/changes";
import { day, lookUp, words } from "./look-up";
import { money, monthLabel, pacific, pacificDay, stale } from "./wording";

const on = (d: string) => pacificDay(`${d}T20:00:00Z`);
const person = (m: Json) => `${m.name} (#${m.memberId})`;
const list = (title: string, lines: string[]) => (lines.length ? [`${title}: ${lines.length}`, ...lines.map((l) => `- ${l}`)] : []);
const without = (rows: Json, others: Json) => rows.filter((r: Json) => !others.some((o: Json) => o.memberId === r.memberId));
const KINDS = Object.keys(CHANGES) as ChangeKind[];

/** Changes from the daily record, of one kind */
const recorded = (changes: Json, kind: ChangeKind, title: string = CHANGES[kind]) =>
  list(title, changes.filter((c: Json) => c.kind === kind).map((c: Json) => `${person(c)}, ${on(c.day)}: ${c.detail}`));

/** For days without a daily record: what the payments, classes and finalized months tell, next to what the record does know */
function datedLines({ joined, listed, lost, atRisk }: Json, changes: Json): string[] {
  const left = changes.filter((c: Json) => c.kind === "left");
  return [
    ...list("Joined (first membership payment)", joined.map((m: Json) => `${person(m)}, ${on(m.day)}${m.plan ? `: ${m.plan}` : ""}`)),
    ...list("Joined without a payment of their own (another member pays)", listed.map((m: Json) => `${person(m)}: new on ${monthLabel(m.month)}'s list`)),
    ...recorded(without(changes, [...joined, ...listed]), "joined", "Joined, by the daily record"),
    ...list("Left (counted per finalized month, without a day)", without(lost, left).map((m: Json) => `${person(m)}: ${m.type === "hold" ? "on hold" : "lost"} in ${monthLabel(m.month)}`)),
    ...recorded(left, "left", "Left, by the daily record"),
    ...KINDS.slice(KINDS.indexOf("left") + 1).filter((kind) => !atRisk || !kind.startsWith("at_risk")).flatMap((kind) => recorded(changes, kind)),
    ...list(CHANGES.at_risk_on, (atRisk?.on ?? []).map((m: Json) => `${person(m)}: ${m.daysGone} days gone`)),
    ...list(CHANGES.at_risk_off, (atRisk?.off ?? []).map((m: Json) => `${person(m)}: ${m.why}`)),
  ];
}

/** Which of the days asked for the daily record says nothing about */
function unrecorded({ from, to, record: { failed, span, compared } }: Json): string {
  if (failed) return "for these days";
  if (!span) return "yet: the daily record is still empty";
  if (!compared) return `for these days: the daily record runs from ${on(span.first)} to ${on(span.last)}`;
  return [compared.from >= from && `before ${on(compared.from)}`, compared.to < to && `after ${on(compared.to)}`].filter(Boolean).join(" and ");
}

/** What this answer can't say, so nobody takes silence for "nothing happened" */
function gaps(d: Json, member?: string): string[] {
  const { record, dated, holds } = d;
  const out = [record, dated, holds].filter((part: Json) => part?.failed).map((part: Json) => `Could not read ${part.failed} just now, so this isn't everything.`);
  if (dated && !dated.failed) {
    if (!dated.monthsClosed.length) out.push(`Who left isn't known ${unrecorded(d)}. A loss is counted when a month is finalized, and none that ended in these days is.`);
    else if (!dated.lost.length && !member) out.push(`Nobody was lost in ${dated.monthsClosed.map(monthLabel).join(", ")}.`);
    if (!dated.atRisk) out.push(`The at-risk list can't be worked out for days before ${on(dated.atRiskFrom)}.`);
    if (!record.failed) out.push(`Prices, plans, balances, cards and next charges aren't known ${unrecorded(d)}.`);
  }
  const { span } = record;
  if (span && span.last <= d.to && (span.last < d.to || stale(span.savedAt))) out.push(`The daily record goes up to ${pacific(span.savedAt)}.${stale(span.savedAt)}`);
  return out;
}

function memberLines(d: Json, member?: string): string[] {
  const { dated, holds } = d;
  const { compared = null, changes = [] } = d.record;
  const lines = [
    ...(dated && !dated.failed ? datedLines(dated, changes) : KINDS.flatMap((kind) => recorded(changes, kind))),
    ...(holds.failed ? [] : list("Holds", holds.map((h: Json) => `${person(h)}: ${on(h.from)} ${h.until ? `to ${on(h.until)}` : "on, no end date"}`))),
  ];
  const readAll = ![d.record, dated, holds].some((part: Json) => part?.failed);
  if (!lines.length && readAll) lines.push(member ? `No change on record for anyone called ${member}.` : "Nothing changed.");
  // The gym's own counts would say nothing about one member
  const counts = member ? "" : dated?.atRisk ? `: ${dated.atRisk.now} on the at-risk list, ${dated.atRisk.before} before` : compared ? `: ${compared.now} on the list, ${compared.before} at the end of ${on(compared.from)}` : "";
  return [`MEMBERS${counts}`, ...lines, ...gaps(d, member)];
}

function leadLines(leads: Json): string[] {
  if (!leads) return ["LEADS: the lead record is still empty."];
  if (leads.failed) return [`LEADS: could not read ${leads.failed} just now.`];
  const names = (rows: Json) => rows.map((l: Json) => `${l.name}, ${on(l.day)} (${l.source}${l.owner ? `, ${l.owner}'s` : ""})`);
  return [
    `LEADS: ${leads.cameIn} came in, ${leads.reachedOut} ${leads.reachedOut === 1 ? "was" : "were"} reached for the first time, ${leads.talked} talked to us for the first time`,
    ...list("Booked", names(leads.booked)),
    ...list("Showed up", names(leads.showed)),
    ...list("Joined", names(leads.joined)),
    ...(stale(leads.asOf) ? [`The lead record goes up to ${pacific(leads.asOf)}.${stale(leads.asOf)}`] : []),
  ];
}

/** Only what is about one member, by number or by part of the name */
function onlyFor(d: Json, member: string): Json {
  const q = member.trim().toLowerCase().replace(/^#/, "");
  const mine = (rows: Json) => rows.filter((m: Json) => String(m.memberId) === q || m.name.toLowerCase().includes(q));
  const part = (p: Json, narrow: (p: Json) => Json) => (!p || p.failed ? p : narrow(p));
  return {
    ...d,
    record: part(d.record, (r) => ({ ...r, changes: mine(r.changes) })),
    dated: part(d.dated, (t) => ({ ...t, joined: mine(t.joined), listed: mine(t.listed), lost: mine(t.lost), atRisk: t.atRisk && { ...t.atRisk, on: mine(t.atRisk.on), off: mine(t.atRisk.off) } })),
    holds: part(d.holds, mine),
  };
}

export const historyLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "what_changed",
    title: "What changed between two days",
    description:
      "What changed at the gym between two days, in one answer: who joined and left, prices, plans, holds, what is unpaid, cards, next charges, who came on and off the at-risk list, how the leads moved, and the membership payments. The last seven days when no days are given. " +
      "Use for: 'what changed this week', 'what's new since Monday', 'since our last meeting', 'when did her price change', what moved in a month. " +
      "Goes back to August 2, 2026 for joins, losses, holds and payments, to August 31 for the at-risk list and to October 9 for leads. Prices, plans, what is unpaid, cards and next charges are only known since the daily record began: the answer says when.",
    input: { from: day("First day, YYYY-MM-DD (default: seven days ending on the last day)."), to: day("Last day, YYYY-MM-DD (default today)."), member: words("Only one member: their name or number.") },
    note: "Relay names, days and dollars as printed; lead with what someone should act on (left, a card problem, a bill that isn't paid, new on the at-risk list). It says what changed, never why: don't guess a reason. If it says something isn't known for those days, say that too.",
    run: async ({ from, to, member }) => {
      const whole = await read("what-changed", { from, to });
      const data = member ? onlyFor(whole, member) : whole;
      const lines = [`WHAT CHANGED, ${on(data.from)} to ${on(data.to)}${member ? `, for ${member}` : ""}`, "", ...memberLines(data, member)];
      if (!member) lines.push("", ...leadLines(data.leads), "", data.payments ? `PAYMENTS: ${data.payments.count} membership payments, ${money(data.payments.total)}` : "PAYMENTS: could not be read just now.");
      lines.push("", `Compared with how the day before ended. Generated ${pacific(data._meta?.generatedAt)} (Pacific).`);
      return { data, text: lines.join("\n") };
    },
  }),
];
