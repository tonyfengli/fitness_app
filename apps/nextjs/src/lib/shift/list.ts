/**
 * Who and what is on a shift's list: leads, failed payments, members who stay away, new members to
 * welcome, and the caller's own tasks. At most eight, so it fits in four hours; the rest is the pile
 * behind it, for a caller who wants more. No network; tests in shift.test.ts.
 */

import type { LeadRow } from "../lead-record/store";
import type { OnList, Reason, Spot } from "../sales-process/call-list";
import type { Topic } from "../lead-record/words";
import type { HalfDay } from "../sales-process/half-days";
import type { About, Candidate, Item, Kind } from "./types";
import type { PaymentRow } from "~/app/save-calls/types";
import { NO_NAME } from "../lead-record/facts";
import { logOf } from "../lead-record/funnel";
import { ptDay } from "../kilo-leads-core";
import { callAbout } from "../sales-process/duties";
import { daysBetween, dueFor } from "../sales-process/half-days";
import { dateOf, dayBefore, dayNumber, shortDay, timeOf } from "./times";
import { keyOf } from "./types";

export const MOST = 8;
export const MORE = 4;
/** At least this many leads. Somebody new is called the same day, so with more of them there are more, up to five. */
const LEADS = { least: 3, most: 5 };
/** The founders' order. Leads are listed by these, and what fits two of them stands together. */
const SORTS: string[][] = [["new"], ["waiting"], ["visit", "not_reached"], ["callback"], ["starred"], ["task"]];
/** One of each is always on the list: in December the visits stood behind the new and the waiting ones every single time */
const HAVE_A_PLACE = ["waiting", "visit", "callback"];
/** The places after the leads, in this order; then it starts over with whoever is left */
const AFTER_LEADS: Kind[] = ["payment", "quiet", "welcome", "task", "quiet"];
const WHAT_IS_LEFT: Kind[] = ["lead", "lead", "payment", "welcome", "quiet", "task"];

const sortOf = (c: Candidate) => {
  const at = SORTS.findIndex((s) => s.includes(c.about.spot ?? ""));
  return at < 0 ? SORTS.length : at;
};
/** The leads in the order they get a place: one of each sort that always has one, whoever is new or just visited, then the other sorts in turn */
function inTurn(leads: Candidate[]): { order: Candidate[]; places: number } {
  const sorts = SORTS.map((s) => leads.filter((c) => s.includes(c.about.spot ?? "")));
  const other = leads.filter((c) => sortOf(c) === SORTS.length);
  const kept = sorts.flatMap((some, i) => (HAVE_A_PLACE.includes(SORTS[i]![0]!) ? some.splice(0, 1) : []));
  const visits = sorts[2]!;
  const fresh = [...sorts[0]!.splice(0), ...visits.splice(0, visits.filter((c) => c.about.spot === "visit").length)];
  const turns: Candidate[] = [];
  // Whoever already has one waits for the second turn
  const round = (some: Candidate[][]) => some.forEach((s) => turns.push(...s.splice(0, 1)));
  round(sorts.filter((_, i) => !HAVE_A_PLACE.includes(SORTS[i]![0]!)));
  while (sorts.some((s) => s.length)) round(sorts);
  const carried = [...fresh, ...turns].filter((c) => c.about.carried);
  const rest = [...fresh, ...turns].filter((c) => !c.about.carried);
  return { order: [...kept, ...carried, ...rest, ...other], places: Math.min(Math.max(kept.length + fresh.length, LEADS.least), LEADS.most) };
}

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
  const { order: leads, places } = inTurn(queue.lead);
  queue.lead = leads;
  const order: Candidate[] = [];
  const take = (kind: Kind) => {
    const next = queue[kind].shift();
    if (next) order.push(next);
  };
  for (let i = 0; i < places; i++) take("lead");
  AFTER_LEADS.forEach(take);
  while (Object.values(queue).some((q) => q.length)) WHAT_IS_LEFT.forEach(take);
  return { list: inOrder(order.slice(0, MOST)), pile: order.slice(MOST) };
}

const ORDER: Record<Kind, number> = { lead: 0, payment: 1, quiet: 2, welcome: 3, task: 4 };
export const inOrder = <T extends Candidate>(some: T[]): T[] => some.map((x, i) => ({ x, i })).sort((a, b) => ORDER[a.x.kind] - ORDER[b.x.kind] || sortOf(a.x) - sortOf(b.x) || a.i - b.i).map(({ x }) => x);

/** Somebody without a name goes by the end of their number, which is how a caller finds them in Kilo */
export const byNumber = (digits: string) => `${NO_NAME}, number ends in ${digits}`;
const NUMBER = new RegExp(`^${NO_NAME}, number ends in (\\d{4})$`);
export const digitsOf = (name: string) => NUMBER.exec(name)?.[1] ?? null;
export const isNameless = (name: string) => name === NO_NAME || NUMBER.test(name);
/** No name, no number and not a word from them: there is nobody to reach */
export const canReach = (l: Pick<LeadRow, "name" | "log">) => l.name !== NO_NAME || logOf(l).canCall || logOf(l).touches.some((t) => t.by === "them");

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
    const digits = digitsOf(p.name);
    const name = digits ? `Number …${digits}` : first(p.name);
    const others = used.filter((u) => u === name.toLowerCase() || u.startsWith(`${name.toLowerCase()} `)).length > 1;
    const last = !digits && name !== NO_NAME && parts(p.name).length > 1 ? parts(p.name).at(-1)! : "";
    const label = others && last ? `${name} ${last.charAt(0).toUpperCase()}.` : name;
    const there = [...taken.map((t) => t.label), ...given.values()];
    let n = 1;
    while (there.includes(n === 1 ? label : `${label} ${n}`)) n++;
    given.set(keyOf(p), n === 1 ? label : `${label} ${n}`);
  }
  return given;
}

// ---------------------------------------------------------------------------
// Leads: the founders' call list (sales-process/call-list.ts). Everybody gets one word and a day, and never anything
// else: what they are, and which working day it is on which we could call or answer (Tony, December 2026).
// What there is to know about them is for whoever asks.

const VISITED: Record<string, string> = { came: "visited", missed: "no-show", cancelled: "cancelled" };
const WORD: Record<Spot, string> = { new: "new", waiting: "waiting", visit: "visited", not_reached: "visited", starred: "starred", task: "call back" };
/** "new, day 1" */
export const wordAndDay = (word: string, day: number) => `${word}, day ${day}`;

type Known = Pick<LeadRow, "log" | "cameInAt" | "wants" | "source">;
function whyLead(spot: Spot, r: Reason, l: Known, today: string): string {
  const since = (at: string) => dayNumber(dueFor(Date.parse(at)).day, today);
  if (spot === "new") return wordAndDay(WORD.new, r.day ?? 1);
  if (spot === "waiting") return wordAndDay(r.maybeNo ? "maybe no" : WORD.waiting, since(r.since ?? r.at));
  if (spot === "starred") return wordAndDay(WORD.starred, since(r.at));
  if (spot === "task") return wordAndDay(WORD.task, dayNumber(ptDay(r.at), today));
  const visit = logOf(l).visits.find((v) => v.at === r.visit!.at && v.what === r.visit!.what);
  return wordAndDay(VISITED[r.visit!.result] ?? "maybe visited", visit ? dayNumber(callAbout(visit, l.cameInAt).day, today) : since(r.at));
}

const ASKED: Record<Topic, string> = {
  hours: "asked about hours",
  price: "asked about the price",
  contract: "asked about a contract",
  distance: "asked where we are",
  trial: "asked for a free pass",
  gym: "asked about the gym",
  buildout: "asked about the bigger gym",
  injury: "mentioned an injury",
  kids: "asked about kids",
};
const HOW: Record<string, string> = { call: "called us", text: "texted us", email: "emailed us", Instagram: "wrote on Instagram", Facebook: "wrote on Facebook" };
const RESULT: Record<string, string> = { came: "came", missed: "didn't show up", cancelled: "called off" };
/** What they last asked about since they began to wait */
const lastTopic = (r: Reason, l: Known) =>
  Object.entries(logOf(l).broughtUp)
    .filter(([, at]) => at >= (r.since ?? r.at))
    .sort(([, a], [, b]) => a.localeCompare(b))
    .at(-1)?.[0] as Topic | undefined;
/** The same in more words, for a caller who asks who somebody is. Never on the list. */
function detailOf(spot: Spot, r: Reason, l: Known, today: string): string {
  const when = dayBefore(ptDay(r.at), today);
  switch (spot) {
    case "new":
      return [`came in ${dayBefore(ptDay(l.cameInAt), today)}`, r.calls ? `called ${r.calls === 1 ? "once" : `${r.calls} times`} so far` : "nobody called yet"].join(", ");
    case "waiting": {
      if (r.column) return `their card has been in "${r.column}" since ${when}`;
      const since = dayBefore(ptDay(r.since ?? r.at), today);
      const last = lastTopic(r, l);
      return [`${r.voicemail ? "left us a voicemail" : (HOW[r.how ?? ""] ?? "wrote")} ${when}`, last && ASKED[last], since !== when && `waiting since ${since}`, r.maybeNo && "it may be a no: read it first"].filter(Boolean).join(", ");
    }
    case "visit":
    case "not_reached":
      return `${r.visit!.what} ${when}: ${RESULT[r.visit!.result] ?? "nobody marked whether they came"}`;
    case "starred":
      return `starred in Kilo, last in touch ${when}`;
    case "task":
      return `a task in Kilo to get in touch, due ${when}`;
  }
}

/** One fact for the picture: what the word on the list doesn't say. What matters most comes first, because a long line is cut. Never on the list itself. */
function factOf(spot: Spot, r: Reason, l: Known, today: string): string {
  const when = dayBefore(ptDay(r.at), today);
  if (spot === "new") return [`came in ${dayBefore(ptDay(l.cameInAt), today)}`, r.calls && `called ${r.calls === 1 ? "once" : `${r.calls} times`}`].filter(Boolean).join(", ");
  if (spot === "starred") return `last in touch ${when}`;
  if (spot === "task") return `a task in Kilo, due ${when}`;
  if (spot !== "waiting") return `${when}, ${r.visit!.what}`;
  if (r.column) return `in "${r.column}" since ${when}`;
  const last = lastTopic(r, l);
  return [r.voicemail ? `left us a voicemail ${when}` : `${HOW[r.how ?? ""] ?? "wrote"} ${when}`, last && ASKED[last]].filter(Boolean).join(", ");
}

/** Left over at the end of a shift, these go to the next caller. The others can wait for the next day. */
const CANT_WAIT: Spot[] = ["new", "waiting", "visit"];
export function leadCandidate(p: OnList, l: Pick<LeadRow, "log" | "cameInAt" | "wants" | "source">, half: HalfDay): Candidate {
  const r = p.reasons[p.spot]!;
  const about: About = { spot: p.spot, conversationId: p.conversationId, wants: l.wants, source: l.source, cameInAt: l.cameInAt.toISOString(), ...(p.spot === "new" && r.calls && { tries: r.calls }), ...(!p.canCall && { noNumber: true }), ...(r.visit && { visit: r.visit }), detail: detailOf(p.spot, r, l, half.day), fact: factOf(p.spot, r, l, half.day) };
  return { kind: "lead", ref: p.kiloId, name: p.name, why: whyLead(p.spot, r, l, half.day), cantWait: CANT_WAIT.includes(p.spot) && !r.maybeNo, about };
}
/** Came in while the shift was on */
export const arrived = (l: Pick<LeadRow, "kiloId" | "name" | "log" | "cameInAt" | "wants" | "source">): Candidate => ({
  kind: "lead",
  ref: l.kiloId,
  name: l.name,
  why: wordAndDay(WORD.new, 1),
  cantWait: true,
  about: { spot: "new", conversationId: logOf(l).conversationId, wants: l.wants, source: l.source, cameInAt: l.cameInAt.toISOString(), arrived: true, fact: `came in at ${timeOf(l.cameInAt.getTime())}`, ...(!logOf(l).canCall && { noNumber: true }) },
});

// ---------------------------------------------------------------------------
// Members

export const DECLINED = "card declined";
const monthName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
/** What to call about; null when there is nothing. Somebody on hold isn't chased. Counted from the first charge that failed and wasn't made good. */
export function whyPayment(m: PaymentRow, today: string): string | null {
  if (m.onHold) return null;
  const [first] = m.ledger.flatMap((l) => l.failed.filter((f) => !f.recovered).map((f) => f.date)).sort();
  if (first) return wordAndDay(DECLINED, Math.max(1, daysBetween(first, today) + 1));
  if (m.owed > 0) return `owes ${money(m.owed)}`;
  if (m.cardStatus === "none") return "no card saved";
  if (m.signupIncomplete) return "sign-up not finished";
  const gap = m.billingGaps[0];
  return gap ? `${monthName(gap.date)} not charged` : null;
}
const money = (n: number) => `$${n % 1 ? n.toFixed(2) : n}`;
/** "$148, failed Dec 24", else their plan. With who pays, because that is who to call. */
function paymentFact(m: PaymentRow): string {
  const [first] = m.ledger.flatMap((l) => l.failed.filter((f) => !f.recovered)).sort((a, b) => a.date.localeCompare(b.date));
  const about = first ? `${money(first.amount)}, failed ${dateOf(first.date)}` : [m.planPrice ?? m.price, m.plan].filter(Boolean).join(", ");
  return [m.paidBy && `${capital(m.paidBy.name.trim().split(/\s+/)[0]!)} pays for them`, about].filter(Boolean).join(", ");
}
export function paymentCandidates(members: PaymentRow[], today: string): Candidate[] {
  const rank = (why: string) => [/^card/, /^owes/, /^no card/, /^sign-up/, /not charged$/].findIndex((w) => w.test(why));
  return members
    .flatMap((m) => {
      const why = whyPayment(m, today);
      const facts = [`plan ${m.plan} ${m.planPrice ?? m.price}`, m.owed > 0 && `owes $${m.owed}`, m.nextCharge && `next charge ${m.nextCharge}`, m.paidBy && `${m.paidBy.name} pays for them, so that is who to call`, m.phone && `phone ${m.phone}`].filter(Boolean).join("; ");
      return why ? [{ kind: "payment" as const, ref: m.memberId, name: m.name, why, cantWait: true, about: { facts, fact: paymentFact(m) } }] : [];
    })
    .sort((a, b) => rank(a.why) - rank(b.why));
}

export interface Quiet {
  memberId: string;
  name: string;
  /** Their last class, YYYY-MM-DD. The days are counted from it here, that day included like on the retention page, whose own count is a day ahead from 4 PM on. */
  lastAttendance?: string | null;
  daysGone: number;
  lastClass: string | null;
  returnRate: number;
  monthlyRevenue: number;
  planPrice?: string | null;
  phone: string | null;
  membershipType: string | null;
}
/** Whoever is likeliest to come back first, and of those who pays the most */
export const quietCandidates = (members: Quiet[], today: string): Candidate[] =>
  [...members]
    .sort((a, b) => b.returnRate - a.returnRate || b.monthlyRevenue - a.monthlyRevenue)
    .map((m) => ({
      kind: "quiet",
      ref: m.memberId,
      name: m.name,
      why: wordAndDay("quiet", m.lastAttendance ? daysBetween(m.lastAttendance, today) + 1 : m.daysGone),
      cantWait: false,
      about: { facts: [m.lastClass && `last class: ${m.lastClass}`, m.membershipType && `plan ${m.membershipType} ${m.planPrice ?? ""}`.trim(), m.phone && `phone ${m.phone}`].filter(Boolean).join("; "), fact: [m.lastAttendance && `last class ${dateOf(m.lastAttendance)}`, m.membershipType].filter(Boolean).join(", ") },
    }));

/** A welcome call is for the first two weeks. Later there is nothing to welcome them to. */
const WELCOME_DAYS = 14;
export interface NewMember {
  memberId: string;
  name: string;
  signedUp: string;
  onboardedOn: string | null;
  membershipType: string | null;
  phone: string | null;
}
/** Who joined first comes first: nobody's two weeks run out unnoticed */
export const welcomeCandidates = (members: NewMember[], today: string): Candidate[] =>
  members
    .filter((m) => !m.onboardedOn && daysBetween(m.signedUp, today) <= WELCOME_DAYS)
    .sort((a, b) => a.signedUp.localeCompare(b.signedUp))
    .map((m) => ({ kind: "welcome", ref: m.memberId, name: m.name, why: wordAndDay("welcome call", Math.max(1, daysBetween(m.signedUp, today) + 1)), cantWait: true, about: { day: m.signedUp, facts: [`signed up ${m.signedUp}`, m.membershipType && `plan ${m.membershipType}`, m.phone && `phone ${m.phone}`].filter(Boolean).join("; "), fact: [`joined ${dateOf(m.signedUp)}`, m.membershipType].filter(Boolean).join(", ") } }));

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
    .map((t) => ({ kind: "task", ref: t.id, name: t.title, why: `due ${shortDay(t.day, today)}`, cantWait: false, about: { day: t.day, ...(t.hardDeadline && { facts: "its day can't move", fact: "Its day can't move" }) } }));
