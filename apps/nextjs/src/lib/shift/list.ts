/**
 * Who and what is on a shift's list: leads, failed payments, members who stay away, new members to
 * welcome, and the caller's own tasks. At most eight, so it fits in four hours; the rest is the pile
 * behind it, for a caller who wants more. No network; tests in shift.test.ts.
 */

import type { LeadRow } from "../lead-record/store";
import type { OnList, Reason, Spot } from "../sales-process/call-list";
import type { Topic } from "../lead-record/words";
import type { About, Candidate, Item, Kind } from "./types";
import type { PaymentRow } from "~/app/save-calls/types";
import { NO_NAME } from "../lead-record/facts";
import { logOf } from "../lead-record/funnel";
import { ptDay } from "../kilo-leads-core";
import { dayBefore } from "./times";
import { keyOf } from "./types";

export const MOST = 8;
export const MORE = 4;
/** At least this many leads. Somebody new is called the same day, so with more of them there are more, up to five. */
const LEADS = { least: 3, most: 5 };
/** The places after the leads, in this order; then it starts over with whoever is left */
const AFTER_LEADS: Kind[] = ["payment", "quiet", "welcome", "task", "quiet"];
const WHAT_IS_LEFT: Kind[] = ["lead", "lead", "payment", "welcome", "quiet", "task"];

/** The list and the pile, each in the order it is worked through. `carried`: left over from the shift before, so they come first. */
export function pick(candidates: Candidate[], carried = new Set<string>()): { list: Candidate[]; pile: Candidate[] } {
  const seen = new Set<string>();
  const queue = { lead: [], payment: [], quiet: [], welcome: [], task: [] } as Record<Kind, Candidate[]>;
  const sorted = [...candidates.filter((c) => carried.has(keyOf(c))), ...candidates.filter((c) => !carried.has(keyOf(c)))];
  for (const c of sorted) {
    // One call to a member covers everything about them
    const who = c.kind === "lead" || c.kind === "task" ? keyOf(c) : `member:${c.ref}`;
    if (seen.has(who)) continue;
    seen.add(who);
    queue[c.kind].push(carried.has(keyOf(c)) ? { ...c, about: { ...c.about, carried: true } } : c);
  }
  const fresh = queue.lead.filter((c) => c.about.spot === "new").length;
  const order: Candidate[] = [];
  const take = (kind: Kind) => {
    const next = queue[kind].shift();
    if (next) order.push(next);
  };
  for (let i = 0; i < Math.min(Math.max(fresh, LEADS.least), LEADS.most); i++) take("lead");
  AFTER_LEADS.forEach(take);
  while (Object.values(queue).some((q) => q.length)) WHAT_IS_LEFT.forEach(take);
  return { list: inOrder(order.slice(0, MOST)), pile: order.slice(MOST) };
}

const ORDER: Record<Kind, number> = { lead: 0, payment: 1, quiet: 2, welcome: 3, task: 4 };
export const inOrder = <T extends Pick<Candidate, "kind">>(some: T[]): T[] => some.map((x, i) => ({ x, i })).sort((a, b) => ORDER[a.x.kind] - ORDER[b.x.kind] || a.i - b.i).map(({ x }) => x);

const capital = (word: string) => (word === word.toLowerCase() || word === word.toUpperCase() ? `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}` : word);
/** What the thread calls everyone: the first name, with the first letter of the last name when somebody else has it too, and a number when that isn't enough */
export function labels(people: Pick<Candidate, "kind" | "ref" | "name">[], taken: Pick<Item, "kind" | "ref" | "label">[] = []): Map<string, string> {
  const parts = (name: string) => name.trim().split(/\s+/);
  const first = (name: string) => (!name.trim() || name === NO_NAME ? NO_NAME : capital(parts(name)[0]!));
  const all = people.filter((p) => p.kind !== "task");
  const used = [...taken.map((t) => t.label.toLowerCase()), ...all.map((p) => first(p.name).toLowerCase())];
  const given = new Map<string, string>();
  for (const p of people) {
    if (p.kind === "task") {
      given.set(keyOf(p), p.name);
      continue;
    }
    const name = first(p.name);
    const others = used.filter((u) => u === name.toLowerCase() || u.startsWith(`${name.toLowerCase()} `)).length > 1;
    const last = parts(p.name).length > 1 ? parts(p.name).at(-1)! : "";
    const label = others && last ? `${name} ${last.charAt(0).toUpperCase()}.` : name;
    const there = [...taken.map((t) => t.label), ...given.values()];
    let n = 1;
    while (there.includes(n === 1 ? label : `${label} ${n}`)) n++;
    given.set(keyOf(p), n === 1 ? label : `${label} ${n}`);
  }
  return given;
}

// ---------------------------------------------------------------------------
// Leads: the founders' call list (sales-process/call-list.ts), a few words each

const ASKED: Record<Topic, string> = {
  hours: "asked about hours",
  price: "asked about price",
  contract: "asked about the contract",
  distance: "asked where we are",
  trial: "asked for a free pass",
  gym: "asked about the gym",
  buildout: "asked about the new space",
  injury: "wrote about an injury",
  kids: "asked about their kids",
};
const HOW: Record<string, string> = { call: "called us", text: "texted us", email: "emailed us", Instagram: "wrote on Instagram", Facebook: "wrote on Facebook" };
const VISIT: Record<string, (when: string) => string> = {
  came: (when) => `came ${when}`,
  missed: (when) => `missed their visit ${when}`,
  cancelled: (when) => `cancelled ${when}`,
  unmarked: (when) => `was booked ${when}`,
};

function whyLead(spot: Spot, r: Reason, l: Pick<LeadRow, "log" | "cameInAt">, today: string): string {
  const when = dayBefore(ptDay(r.at), today);
  switch (spot) {
    case "new":
      return `new ${dayBefore(ptDay(l.cameInAt), today)}${r.calls ? `, ${r.calls === 1 ? "tried once" : `tried ${r.calls} times`}` : ""}`;
    case "waiting": {
      if (r.column) return "needs a reply in Kilo";
      const topics = Object.entries(logOf(l).broughtUp).filter(([, at]) => at >= (r.since ?? r.at));
      const last = topics.sort(([, a], [, b]) => a.localeCompare(b)).at(-1)?.[0] as Topic | undefined;
      if (last) return ASKED[last];
      return r.voicemail ? `left us a voicemail ${when}` : `${HOW[r.how ?? ""] ?? "wrote"} ${when}`;
    }
    case "visit":
    case "not_reached":
      return VISIT[r.visit!.result]?.(when) ?? `was booked ${when}`;
    case "starred":
      return "starred in Kilo";
    case "task":
      return when === "today" ? "call back today" : `call back, due ${when}`;
  }
}

/** Left over at the end of a shift, these go to the next caller. The others can wait for the next day. */
const CANT_WAIT: Spot[] = ["new", "waiting", "visit"];
export function leadCandidate(p: OnList, l: Pick<LeadRow, "log" | "cameInAt" | "wants" | "source">, today: string): Candidate {
  const r = p.reasons[p.spot]!;
  const about: About = { spot: p.spot, conversationId: p.conversationId, wants: l.wants, source: l.source, cameInAt: l.cameInAt.toISOString(), ...(r.visit && { visit: r.visit }) };
  return { kind: "lead", ref: p.kiloId, name: p.name, why: `${whyLead(p.spot, r, l, today)}${p.canCall ? "" : ", no phone number"}`, cantWait: CANT_WAIT.includes(p.spot), about };
}
/** Came in while the shift was on */
export const arrived = (l: Pick<LeadRow, "kiloId" | "name" | "log" | "cameInAt" | "wants" | "source">): Candidate => ({
  kind: "lead",
  ref: l.kiloId,
  name: l.name,
  why: `new today${logOf(l).canCall ? "" : ", no phone number"}`,
  cantWait: true,
  about: { spot: "new", conversationId: logOf(l).conversationId, wants: l.wants, source: l.source, cameInAt: l.cameInAt.toISOString(), arrived: true },
});

// ---------------------------------------------------------------------------
// Members

const monthName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
/** What to call about; null when there is nothing. Somebody on hold isn't chased. */
export function whyPayment(m: PaymentRow): string | null {
  if (m.onHold) return null;
  if (m.ledger.some((l) => l.failed.some((f) => !f.recovered))) return "card declined";
  if (m.owed > 0) return `owes $${m.owed % 1 ? m.owed.toFixed(2) : m.owed}`;
  if (m.cardStatus === "none") return "no card on file";
  if (m.signupIncomplete) return "sign-up not finished, no card is charged";
  const gap = m.billingGaps[0];
  return gap ? `wasn't charged in ${monthName(gap.date)}` : null;
}
export function paymentCandidates(members: PaymentRow[]): Candidate[] {
  const rank = (why: string) => ["card", "owes", "no", "sign-up", "wasn't"].findIndex((w) => why.startsWith(w));
  return members
    .flatMap((m) => {
      const why = whyPayment(m);
      const facts = [`plan ${m.plan} ${m.planPrice ?? m.price}`, m.owed > 0 && `owes $${m.owed}`, m.nextCharge && `next charge ${m.nextCharge}`, m.paidBy && `${m.paidBy.name} pays for them, so that is who to call`, m.phone && `phone ${m.phone}`].filter(Boolean).join("; ");
      return why ? [{ kind: "payment" as const, ref: m.memberId, name: m.name, why, cantWait: true, about: { facts } }] : [];
    })
    .sort((a, b) => rank(a.why) - rank(b.why));
}

export interface Quiet {
  memberId: string;
  name: string;
  daysGone: number;
  lastClass: string | null;
  returnRate: number;
  monthlyRevenue: number;
  planPrice?: string | null;
  phone: string | null;
  membershipType: string | null;
}
/** Whoever is likeliest to come back first, and of those who pays the most */
export const quietCandidates = (members: Quiet[]): Candidate[] =>
  [...members]
    .sort((a, b) => b.returnRate - a.returnRate || b.monthlyRevenue - a.monthlyRevenue)
    .map((m) => ({
      kind: "quiet",
      ref: m.memberId,
      name: m.name,
      why: `${m.daysGone} days away`,
      cantWait: false,
      about: { facts: [m.lastClass && `last class: ${m.lastClass}`, m.membershipType && `plan ${m.membershipType} ${m.planPrice ?? ""}`.trim(), m.phone && `phone ${m.phone}`].filter(Boolean).join("; ") },
    }));

/** A welcome call is for the first two weeks. Later there is nothing to welcome them to. */
const WELCOME_DAYS = 14;
export interface NewMember {
  memberId: string;
  name: string;
  signedUp: string;
  daysSinceSignup: number;
  onboardedOn: string | null;
  membershipType: string | null;
  phone: string | null;
}
/** Who joined first comes first: nobody's two weeks run out unnoticed */
export const welcomeCandidates = (members: NewMember[]): Candidate[] =>
  members
    .filter((m) => !m.onboardedOn && m.daysSinceSignup <= WELCOME_DAYS)
    .sort((a, b) => b.daysSinceSignup - a.daysSinceSignup)
    .map((m) => ({ kind: "welcome", ref: m.memberId, name: m.name, why: "new, welcome call", cantWait: true, about: { day: m.signedUp, firstWeek: m.daysSinceSignup <= 7, facts: [`signed up ${m.signedUp}`, m.membershipType && `plan ${m.membershipType}`, m.phone && `phone ${m.phone}`].filter(Boolean).join("; ") } }));

// ---------------------------------------------------------------------------
// The caller's own tasks

export interface OwnTask {
  id: string;
  title: string;
  dueAt: Date | null;
  hardDeadline: boolean;
}
/** Those due today or before; the ones whose day can't move first */
export const taskCandidates = (tasks: OwnTask[], today: string, dueBy = today): Candidate[] =>
  tasks
    .flatMap((t) => (t.dueAt && ptDay(t.dueAt) <= dueBy ? [{ ...t, day: ptDay(t.dueAt) }] : []))
    .sort((a, b) => Number(b.hardDeadline) - Number(a.hardDeadline) || a.day.localeCompare(b.day))
    .map((t) => ({ kind: "task", ref: t.id, name: t.title, why: `due ${dayBefore(t.day, today)}`, cantWait: false, about: { day: t.day, ...(t.hardDeadline && { facts: "its day can't move" }) } }));
