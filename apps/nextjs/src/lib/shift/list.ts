/**
 * Who and what is on a shift's list. First everybody on the board in Kilo, however many, with the visits since the last
 * working day and whoever we promised a call: the founders work that board from top to bottom (December 28, 2026). Then
 * failed payments, members who stay away, new members to welcome and the caller's own tasks: four, or more while the
 * leads leave room. The rest is the pile behind it, for a caller who wants more. No network; tests in shift.test.ts.
 */

import type { LeadRow } from "../lead-record/store";
import type { Column, OnList, Reason, Spot } from "../sales-process/call-list";
import type { Topic } from "../lead-record/words";
import type { HalfDay } from "../sales-process/half-days";
import type { About, Candidate, Item, Kind, Outcome, Section } from "./types";
import type { PaymentRow } from "~/app/save-calls/types";
import { NO_NAME } from "../lead-record/facts";
import { logOf } from "../lead-record/funnel";
import { ptDay } from "../kilo-leads-core";
import { BOARD, TO_CALL } from "../sales-process/call-list";
import { daysBetween, dueFor, halfOf, workdayBefore } from "../sales-process/half-days";
import { callsTo } from "../sales-process/scorecard";
import { dateOf, dayAhead, dayBefore, shortDay } from "./times";
import { groupOf, GROUPS, keyOf, KINDS, SECTIONS } from "./types";

/** With fewer leads than this, members and own tasks fill it up */
export const MOST = 8;
export const MORE = 4;
/** So many members and own tasks, also behind a long list of leads */
const OTHERS = 4;
/** The places after the leads, in turn */
const AFTER_LEADS: Kind[] = ["payment", "quiet", "welcome", "task", "quiet"];
/** And the pile */
const WHAT_IS_LEFT: Kind[] = ["lead", "lead", "payment", "welcome", "quiet", "task"];

export const onBoard = <T extends Pick<About, "spot">>(about: T): about is T & { spot: Column } => (BOARD as string[]).includes(about.spot ?? "");
/** They stand in one of its columns: also a new lead without a card yet */
export const inColumn = ({ section = "new" }: Pick<About, "section">) => (BOARD as string[]).includes(section);
/** Somebody a word in writing will do for: they wrote last, or their card asks for a person and not for a call */
export const canBeWrittenTo = ({ spot, how }: About) => spot === "waiting" || (onBoard({ spot }) && (how === "text" || !TO_CALL.includes(spot!)));
/** On the list however many there are. The other leads are on the pile, also when they were left over: Kilo has moved the card of somebody "new" on. */
const isOnIt = ({ about }: Candidate) => (!!about.carried && about.section !== "new") || about.spot === "callback" || about.section === "visits" || inColumn(about);

/** The list and the pile, each in the order it is worked through. `carried`: left over from the shift before, so they come first. */
export function pick(candidates: Candidate[], carried = new Set<string>()): { list: Candidate[]; pile: Candidate[] } {
  const seen = new Set<string>();
  const queue = { lead: [], payment: [], quiet: [], welcome: [], task: [] } as Record<Kind, Candidate[]>;
  const early = (c: Candidate) => carried.has(keyOf(c));
  for (const c of [...candidates.filter(early), ...candidates.filter((c) => !early(c))]) {
    // One call to a member covers everything about them
    const who = c.kind === "lead" || c.kind === "task" ? keyOf(c) : `member:${c.ref}`;
    if (seen.has(who)) continue;
    seen.add(who);
    queue[c.kind].push(early(c) ? { ...c, about: { ...c.about, carried: true } } : c);
  }
  /** One of each in turn, until there are enough or nobody is left */
  const inTurn = (kinds: Kind[], most = Infinity) => {
    const some: Candidate[] = [];
    while (some.length < most && kinds.some((k) => queue[k].length)) for (const k of kinds) if (some.length < most) some.push(...queue[k].splice(0, 1));
    return some;
  };
  const leads = queue.lead.filter(isOnIt);
  queue.lead = queue.lead.filter((c) => !isOnIt(c));
  const others = inTurn(AFTER_LEADS, Math.max(OTHERS, MOST - leads.length));
  return { list: inOrder([...leads, ...others]), pile: inTurn(WHAT_IS_LEFT) };
}

/** Of the visits, first whoever came, then who didn't show up, then who called it off */
const VISITS = ["came", "unmarked", "missed", "cancelled"];
const placeIn = (c: Candidate) => [GROUPS.indexOf(groupOf(c)), KINDS.indexOf(c.kind), ...placeAmong(c)];
const placeAmong = ({ about }: Candidate) => [about.section ? SECTIONS.indexOf(about.section) : SECTIONS.length, about.section === "visits" || about.section === "earlier" ? VISITS.indexOf(about.visit?.result ?? "unmarked") : 0];
const inOrder = (some: Candidate[]): Candidate[] => some.map((c, i) => ({ c, at: [...placeIn(c), i] })).sort((a, b) => a.at.map((n, i) => n - b.at[i]!).find((n) => n !== 0) ?? 0).map(({ c }) => c);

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

export const upper = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
const lower = (text: string) => `${text.charAt(0).toLowerCase()}${text.slice(1)}`;
export const listOf = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(", ");

// ---------------------------------------------------------------------------
// Leads: the founders' call list (sales-process/call-list.ts). Everybody gets what to do and what happened last, on the
// picture ("Call", "No answer yesterday") and in the texts ("call, no answer yesterday"). Somebody new who isn't on the
// board goes by tries: one is a call nobody picked up, so the number only goes up when we call (Tony, December 2026).
// What there is to know about them is for whoever asks.

const WANTS: Record<string, string> = { classes: "classes", open_gym: "open gym", personal_training: "personal training" };
export const wantsText = (wants?: string | null) => (wants ? (WANTS[wants] ?? null) : null);
/** "Elev8 Performance Anaheim Small Group Trial Class" is "Small Group Trial" to whoever calls */
export const plain = (what: string) =>
  what
    .replace(/^Elev8( Performance)?( Anaheim)?\s+/i, "")
    .replace(/\s*[-–|]\s*Anaheim.*$/i, "")
    .replace(/\s+Class$/i, "")
    .replace(/\s+/g, " ")
    .trim();

/** What the picture and the texts say about somebody: `why` is the text's */
type Words = Required<Pick<About, "how" | "act" | "fact">> & { section?: Section; why: string };
const callOr = (noNumber: boolean | undefined, act = "Call") => (noNumber ? ({ how: "text", act: "Message" } as const) : ({ how: "call", act } as const));
/** "yesterday", or "this morning" for whoever calls in the afternoon */
const tried = (at: string, { day, half }: HalfDay) => (ptDay(at) === day && half === "afternoon" && halfOf(at).half === "morning" ? "this morning" : dayBefore(ptDay(at), day));

function newWords({ cameInAt, wants, noNumber, tries = 0, lastTry }: About, half: HalfDay): Words {
  const came = `New ${dayBefore(ptDay(cameInAt!), half.day)}`;
  const isLate = dueFor(Date.parse(cameInAt!)).day < half.day;
  const does = callOr(noNumber, `Call, Try ${tries + 1}`);
  const want = wantsText(wants);
  return {
    section: "new",
    ...does,
    why: noNumber ? lower(listOf(does.act, lower(came))) : lower(does.act),
    fact: noNumber ? listOf(came, "no phone number") : lastTry ? `No answer ${tried(lastTry, half)}` : listOf(came, isLate ? "not called yet" : want && `wants ${want}`),
  };
}
const CAME: Record<string, string> = { came: "Came", missed: "No-show", cancelled: "Cancelled", unmarked: "Class" };
/** Yesterday's, or what came in since the last working day: these are called today. The others weren't reached yet. */
const visitSection = (day: string, today: string): Section => (day >= workdayBefore(today) ? "visits" : "earlier");
/** "Came yesterday", "Cancelled for tomorrow" when it was called off before it was */
const cameWords = ({ at, result }: NonNullable<About["visit"]>, today: string) => `${CAME[result] ?? CAME.unmarked!} ${ptDay(at) > today ? "for " : ""}${dayBefore(ptDay(at), today)}`;
function visitWords({ visit, noNumber, lastTry }: About, half: HalfDay): Words {
  const { at, what, result } = visit!;
  const came = cameWords(visit!, half.day);
  const does = callOr(noNumber);
  return {
    section: visitSection(ptDay(at), half.day),
    ...does,
    why: lower(listOf(does.act, lower(came))),
    fact: listOf(came, lastTry ? `no answer ${tried(lastTry, half)}` : CAME[result] && result !== "unmarked" ? plain(what) : "nobody marked if they came"),
  };
}
/** With the calls the thread was told about and Kilo doesn't have: made from somebody's own phone, they count as well */
export function withTold(c: Candidate, told: number[], half: HalfDay): Candidate {
  const { about } = c;
  const isInColumn = inColumn(about);
  if (isInColumn && !about.visit) {
    const at = Math.max(0, ...told);
    if (!at || at <= Date.parse(about.lastAt ?? about.cameInAt!)) return c;
    const fact = `No answer ${tried(new Date(at).toISOString(), half)}`;
    return { ...c, why: `call, ${lower(fact)}`, about: { ...about, lastAt: new Date(at).toISOString(), ...callOr(false), fact } };
  }
  const isNew = about.spot === "new";
  const since = isNew ? 0 : Date.parse(about.visit?.from ?? about.visit?.at ?? "");
  const calls = told.filter((at) => at > since);
  if (!calls.length || (!isNew && !isInColumn && !["visit", "not_reached"].includes(about.spot ?? ""))) return c;
  const last = Math.max(...calls, about.lastTry ? Date.parse(about.lastTry) : 0);
  const now: About = { ...about, tries: (about.tries ?? 0) + calls.length, lastTry: new Date(last).toISOString() };
  const { why, ...words } = (isNew ? newWords : visitWords)(now, half);
  return { ...c, why, about: { ...now, ...words, ...(isInColumn && { section: about.section }) } };
}

const THEY: Record<string, string> = { call: "Called us", text: "Texted us", email: "Emailed us", Instagram: "Wrote on Instagram", Facebook: "Wrote on Facebook" };
const ANSWER: Record<string, string> = { text: "Text", email: "Email" };
/** "Texted us yesterday" */
const wroteWords = (r: Reason, today: string) => `${r.voicemail ? "Left a voicemail" : (THEY[r.how ?? ""] ?? "Wrote")} ${dayBefore(ptDay(r.at), today)}`;
function waitingWords(r: Reason, l: Known, noNumber: boolean, today: string): Words {
  const since = `waiting since ${dayBefore(ptDay(r.since ?? r.at), today)}`;
  const section = "waiting" as const;
  const topic = lastTopic(r, l);
  const does = r.how === "call" ? callOr(noNumber, "Call back") : ({ how: "text", act: ANSWER[r.how ?? ""] ?? "Message" } as const);
  return {
    section,
    ...does,
    why: lower(listOf(does.act, r.maybeNo ? "may be a no" : since)),
    fact: listOf(wroteWords(r, today), r.maybeNo ? "may be a no" : topic && ASKED[topic]),
  };
}

/** Waiting for us, and maybe with a visit to call about: "Texted us yesterday, no-show Sunday" */
function waitsToo(r: Reason, about: About, l: Known, half: HalfDay): Words {
  const words = waitingWords(r, l, !!about.noNumber, half.day);
  if (!about.visit) return words;
  const came = lower(cameWords(about.visit, half.day));
  return { ...words, section: visitSection(ptDay(about.visit.at), half.day), why: `${words.why}, ${came}`, fact: listOf(wroteWords(r, half.day), r.maybeNo && "may be a no", came) };
}

/** A text right after a call belongs to it */
const SAME_TALK_MS = 30 * 60_000;
/** Somebody on the board, in their column, with what happened last */
function boardWords(section: Column, reasons: OnList["reasons"], about: About, l: Known, half: HalfDay): Words {
  const { noNumber } = about;
  if (reasons.waiting) return { ...waitsToo(reasons.waiting, about, l, half), section };
  if (about.visit) return { ...visitWords(about, half), section };
  const { touches, visits } = logOf(l);
  const last = touches.at(-1);
  const says = (fact: string, more?: string | false, writes = false): Words => {
    const does = writes ? ({ how: "text", act: ANSWER[last!.how] ?? "Message" } as const) : callOr(noNumber);
    return { section, ...does, why: lower(listOf(does.act, lower(fact))), fact: listOf(fact, more) };
  };
  const wrote = last?.by === "them" && last.how !== "call";
  const ahead = visits.find((v) => v.result === "ahead" && ptDay(v.at) >= half.day);
  if (ahead) return says(`Visit booked for ${dayAhead(ptDay(ahead.at), half.day)}`, false, wrote);
  if (!last) {
    const { fact, why } = newWords(about, half);
    return { section, ...callOr(noNumber), why: noNumber ? why : lower(listOf("Call", lower(`New ${dayBefore(ptDay(about.cameInAt!), half.day)}`))), fact };
  }
  const near = (some: typeof touches) => some.filter((t) => Date.parse(last.at) - Date.parse(t.at) < SAME_TALK_MS).at(-1);
  const talk = near(touches.filter((t) => t.spoke && (t.by === "us" || t.asks === "no"))); // a voicemail they left isn't one
  if (talk) return says(`Talked ${tried(talk.at, half)}`);
  if (last.by === "them") return says(`${last.ended === "voicemail" ? "Left a voicemail" : (THEY[last.how] ?? "Wrote")} ${tried(last.at, half)}`, false, wrote);
  const calls = touches.filter((t) => t.by === "us" && t.how === "call");
  const call = near(calls);
  return call ? says(`No answer ${tried(call.at, half)}`) : says(`No reply since ${tried(last.at, half)}`, !calls.length && !noNumber && "never called");
}

const DAYS = ["day1", "day2", "day3"] as const;
type Known = Pick<LeadRow, "log" | "cameInAt" | "wants" | "source"> & Partial<Pick<LeadRow, "card">>;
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
    case "day1":
    case "day2":
    case "day3":
    case "awaiting":
    case "human":
      return `their card is in "${r.column}"${r.since ? ` since ${dayBefore(ptDay(r.since), today)}` : ""}`;
    case "waiting": {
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

/** Left over at the end of a shift, these go to the next caller. The others can wait for the next day. */
const CANT_WAIT: Spot[] = [...BOARD, "new", "waiting", "visit"];
export function leadCandidate(p: OnList, l: Known, half: HalfDay): Candidate {
  const r = p.reasons[p.spot]!;
  const isOn = onBoard(p);
  // Of somebody on the board also what else there is to call about
  const visited = r.visit ? r : isOn ? (p.reasons.visit ?? p.reasons.not_reached) : undefined;
  const waits = p.reasons.waiting;
  const lastAt = isOn ? logOf(l).touches.at(-1)?.at : undefined;
  const detail = [detailOf(p.spot, r, l, half.day), p.spot !== "waiting" && waits && detailOf("waiting", waits, l, half.day), isOn && visited && detailOf("visit", visited, l, half.day)];
  const about: About = { spot: p.spot, conversationId: p.conversationId, wants: l.wants, source: l.source, cameInAt: l.cameInAt.toISOString(), ...(!p.canCall && { noNumber: true }), ...(visited && { visit: visited.visit }), ...(lastAt && { lastAt }), ...(isOn && r.since && { movedAt: r.since }), detail: listOf(...detail) };
  if (p.spot === "new" || visited) {
    // Of a visit only the calls since then
    const n = (visited ?? r).calls;
    const calls = n ? callsTo({ ...l, kiloId: p.kiloId, loaded: false, joinedOn: null, optedOut: p.optedOut }).slice(-n) : [];
    if (calls.length) Object.assign(about, { tries: calls.length, lastTry: calls.at(-1)!.at });
  }
  const when = dayBefore(ptDay(r.at), half.day);
  const { act } = callOr(about.noNumber);
  const words = (): Words => {
    if (onBoard(p)) return boardWords(p.spot, p.reasons, about, l, half);
    switch (p.spot) {
      case "new":
        // Without a card they stand where Kilo would have put them
        return l.card ? newWords(about, half) : boardWords(DAYS[r.day! - 1]!, p.reasons, about, l, half);
      case "waiting":
        return waitingWords(r, l, !p.canCall, half.day);
      case "starred":
        return { section: "starred", ...callOr(about.noNumber), why: lower(listOf(act, "starred")), fact: `Last in touch ${when}` };
      case "task":
        return { section: "kilo", ...callOr(about.noNumber), why: lower(listOf(act, "task in Kilo")), fact: `Due ${when}` };
      default:
        return waits ? waitsToo(waits, about, l, half) : visitWords(about, half);
    }
  };
  const { why, ...shown } = words();
  return { kind: "lead", ref: p.kiloId, name: p.name, why, cantWait: CANT_WAIT.includes(p.spot) && !waits?.maybeNo, about: { ...about, ...shown } };
}
/** Came in while the shift was on */
export function arrived(l: Pick<LeadRow, "kiloId" | "name" | "log" | "cameInAt" | "wants" | "source">): Candidate {
  const about: About = { spot: "new", conversationId: logOf(l).conversationId, wants: l.wants, source: l.source, cameInAt: l.cameInAt.toISOString(), arrived: true, ...(!logOf(l).canCall && { noNumber: true }) };
  const { fact } = newWords(about, halfOf(l.cameInAt.getTime()));
  const does = callOr(about.noNumber);
  return { kind: "lead", ref: l.kiloId, name: l.name, why: lower(listOf(does.act, "new today")), cantWait: true, about: { ...about, section: "day1", ...does, fact } }; // Kilo puts them in Day 1
}
const LAST: Partial<Record<Outcome, string>> = { no_answer: "No answer", voicemail: "Left a voicemail", texted: "Texted" };
/** What the thread itself put off to this day, or whose visit it was told about and Kilo doesn't show */
export function backWords({ last, on, due }: NonNullable<About["promise"]>, noNumber: boolean | undefined, today: string): Words {
  if (last === "visit") {
    const came = `Was coming ${dayBefore(due, today)}`;
    return { section: visitSection(due, today), ...callOr(noNumber), why: lower(listOf(callOr(noNumber).act, lower(came))), fact: listOf(came, "nobody marked if they came") };
  }
  const does = callOr(noNumber, "Call back");
  const before = `${LAST[last] ?? "Talked"} ${dayBefore(on, today)}`;
  return { section: "waiting", ...does, why: lower(listOf(does.act, lower(before))), fact: listOf(before, due === today ? "call back today" : `we said ${dayBefore(due, today)}`) };
}

// ---------------------------------------------------------------------------
// Members

export const DECLINED = "card declined";
const monthName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString("en-US", { month: "long", timeZone: "UTC" });
/** The first charge that failed and wasn't made good */
const failed = (m: PaymentRow) => m.ledger.flatMap((l) => l.failed.filter((f) => !f.recovered)).sort((a, b) => a.date.localeCompare(b.date))[0];
/** What to call about; null when there is nothing. Somebody on hold isn't chased. */
export function whyPayment(m: PaymentRow): string | null {
  if (m.onHold) return null;
  const first = failed(m);
  if (first) return `${DECLINED} ${dateOf(first.date)}`;
  if (m.owed > 0) return `owes ${money(m.owed)}`;
  if (m.cardStatus === "none") return "no card saved";
  if (m.signupIncomplete) return "sign-up not finished";
  const gap = m.billingGaps[0];
  return gap ? `${monthName(gap.date)} not charged` : null;
}
const money = (n: number) => `$${n % 1 ? n.toFixed(2) : n}`;
export function paymentCandidates(members: PaymentRow[]): Candidate[] {
  const rank = (why: string) => [/^card/, /^owes/, /^no card/, /^sign-up/, /not charged$/].findIndex((w) => w.test(why));
  return members
    .flatMap((m) => {
      const why = whyPayment(m);
      return why ? [{ m, why }] : [];
    })
    .sort((a, b) => rank(a.why) - rank(b.why))
    .map(({ m, why }) => {
      const facts = [`plan ${m.plan} ${m.planPrice ?? m.price}`, m.owed > 0 && `owes $${m.owed}`, m.nextCharge && `next charge ${m.nextCharge}`, m.paidBy && `${m.paidBy.name} pays for them, so that is who to call`, m.phone && `phone ${m.phone}`].filter(Boolean).join("; ");
      const first = failed(m);
      // With who pays, because that is who to call
      const fact = listOf(upper(why), first && money(first.amount), m.paidBy && `${capital(m.paidBy.name.trim().split(/\s+/)[0]!)} pays`);
      return { kind: "payment", ref: m.memberId, name: m.name, why: `call, ${why}`, cantWait: true, about: { facts, fact, brief: listOf(first ? DECLINED : why, first && money(first.amount), m.paidBy && `${capital(m.paidBy.name.trim().split(/\s+/)[0]!)} pays`), ...callOr(false) } };
    });
}

export interface Quiet {
  memberId: string;
  name: string;
  /** Their last class, YYYY-MM-DD */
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
export const quietCandidates = (members: Quiet[]): Candidate[] =>
  [...members]
    .sort((a, b) => b.returnRate - a.returnRate || b.monthlyRevenue - a.monthlyRevenue)
    .map((m) => ({ ...m, last: m.lastAttendance ? `last class ${dateOf(m.lastAttendance)}` : `no class in ${m.daysGone} days` }))
    .map((m) => ({
      kind: "quiet",
      ref: m.memberId,
      name: m.name,
      why: `text, ${m.last}`,
      cantWait: false,
      about: { facts: [m.lastClass && `last class: ${m.lastClass}`, m.membershipType && `plan ${m.membershipType} ${m.planPrice ?? ""}`.trim(), m.phone && `phone ${m.phone}`].filter(Boolean).join("; "), fact: `Quiet, ${m.last}`, brief: m.last, how: "text", act: "Text" },
    }));

/** A welcome call is for the first two weeks. Later there is nothing to welcome them to, and before their plan starts neither. */
const WELCOME_DAYS = 14;
export interface NewMember {
  memberId: string;
  name: string;
  signedUp: string;
  /** The day their plan starts, which can be after they signed up */
  memberSince?: string;
  onboardedOn: string | null;
  membershipType: string | null;
  phone: string | null;
}
/** Who joined first comes first: nobody's two weeks run out unnoticed */
export const welcomeCandidates = (members: NewMember[], today: string): Candidate[] =>
  members
    .map((m) => ({ ...m, startsLater: !!m.memberSince && m.memberSince > m.signedUp, from: m.memberSince && m.memberSince > m.signedUp ? m.memberSince : m.signedUp }))
    .filter((m) => !m.onboardedOn && !(m.startsLater && m.from > today) && daysBetween(m.from, today) <= WELCOME_DAYS)
    .sort((a, b) => a.from.localeCompare(b.from))
    .map((m) => {
      const began = `${m.startsLater ? "started" : "joined"} ${dateOf(m.from)}`;
      const facts = [`signed up ${m.signedUp}`, m.startsLater && `plan starts ${m.from}`, m.membershipType && `plan ${m.membershipType}`, m.phone && `phone ${m.phone}`].filter(Boolean).join("; ");
      return { kind: "welcome", ref: m.memberId, name: m.name, why: `welcome call, ${began}`, cantWait: true, about: { day: m.from, facts, fact: `${upper(began)}, welcome call`, brief: "welcome call", ...callOr(false) } };
    });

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
    .map((t) => ({ kind: "task", ref: t.id, name: t.title, why: `due ${shortDay(t.day, today)}`, cantWait: false, about: { day: t.day, fact: listOf(`Due ${shortDay(t.day, today)}`, t.hardDeadline && "its day can't move"), ...(t.hardDeadline && { facts: "its day can't move" }) } }));
