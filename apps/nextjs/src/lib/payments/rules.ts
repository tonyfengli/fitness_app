/**
 * The payments rule (Tony, January 1, 2027). One rule for the Payments tab on /kpi, the sales list, Grok, the morning brief
 * and the text groups, so that they can't disagree.
 *
 * Who counts: everybody on the last finalized list, plus anyone new who has paid for a plan or signed up (lib/live-roster.ts).
 * Whoever a founder took off stays off: marked lost, left out of a month by hand, or taken off the sales list.
 *
 * Who of them needs attention:
 * - owes: a charge in the new GymMaster is still unpaid. Charge by charge, never by GymMaster's balance, which says $0 during
 *   a hold and as long as a sign-up isn't finished. A bill of today counts once the card was refused.
 * - not charged: their sign-up was never finished, so GymMaster doesn't run their bills.
 * Somebody on hold waits until the hold ends, and is back then if it is still unpaid. Somebody whose card was refused and who
 * owes nothing any more isn't flagged: a chip behind the name and a story say what happened (settled, bill cancelled, on hold).
 *
 * This file has the rule, the chips and the stories. No network, no database (rules.test.ts). rows.ts reads the numbers.
 */

import type { OffRoster } from "../kpi-roster";
import type { BillingAttempt, BillingPlan, ChargeLine, MemberBilling, UnpaidCharge } from "../member-billing";
import { addDays } from "../kilo-leads-core";

/** Plans that don't make anybody a member. (Costa Mesa's members carry an add-on here.) */
export const NO_MEMBER_PLAN = /add-on|trial|staff/i;
/** GymMaster asks a refused card once more by itself after this many days */
const RETRY_DAYS = 2;
/** The old account took a little more or less for the same bill ($135.96 for $132) */
const NEARLY = 5;

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/** "Dec 31" */
export const dayName = (day: string) => `${MONTHS[Number(day.slice(5, 7)) - 1]!.slice(0, 3)} ${Number(day.slice(8, 10))}`;
export const monthName = (month: number) => MONTHS[month - 1]!;
/** "$112", "$112.27" */
export const dollars = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(n) ? 0 : 2, maximumFractionDigits: 2 })}`;
const cents = (n: number) => Math.round(n * 100) / 100;
const sum = (list: { amount: number }[]) => cents(list.reduce((total, x) => total + x.amount, 0));
const byDate = (a: { date: string }, b: { date: string }) => a.date.localeCompare(b.date);
const firstName = (name: string) => name.trim().split(/\s+/)[0]!;

// ---------------------------------------------------------------------------
// Who counts

/** On the last finalized list (also when the plan has ended since) or new since then, and taken off neither by a correction of the months (`roster.off`) nor from the sales list (`off`) */
export function countsIn(roster: { members: { memberId: string }[]; finalized: { memberId: string }[]; off: Map<string, unknown> }, off: { memberId: string }[]): Set<string> {
  const now = roster.members.map((m) => m.memberId);
  const counted = new Set([...roster.finalized.map((m) => m.memberId).filter((id) => !roster.off.has(id)), ...now]);
  for (const { memberId } of off) counted.delete(memberId);
  return counted;
}

// ---------------------------------------------------------------------------
// The rule

type Hold = MemberBilling["hold"];
type PlanState = Pick<BillingPlan, "name" | "signupCompleted">;

export interface Owes {
  total: number;
  charges: UnpaidCharge[];
}

/** The tries where the card said no. GymMaster also lists the ones it never sent (during a hold, without a card) and refunds. */
export const refusedIn = <T extends Pick<BillingAttempt, "status">>(attempts: T[]) => attempts.filter((a) => /^(refused|failed)$/i.test(a.status));

/** What they owe: every charge up to today that isn't paid. GymMaster writes today's down before it asks the card, so that one counts once the card said no. */
export function owesOf(bill: Pick<MemberBilling, "unpaidCharges" | "failedAttempts">, today: string): Owes | null {
  const refusedToday = refusedIn(bill.failedAttempts).some((a) => a.date === today);
  const charges = bill.unpaidCharges.filter((c) => c.date < today || (c.date === today && refusedToday));
  const total = sum(charges);
  return total > 0 ? { total, charges } : null;
}

/** On hold today. GymMaster's list also has the ones still to come. */
export const isOnHold = (hold: Hold, today: string) => !!hold && (!hold.from || hold.from <= today) && (!hold.to || hold.to >= today);

export const memberPlans = <P extends { name: string }>(plans: P[]) => plans.filter((p) => !NO_MEMBER_PLAN.test(p.name));
/** They have a plan, and not one that is signed for: GymMaster runs none of their bills */
export function isNotCharged(plans: PlanState[]) {
  const own = memberPlans(plans);
  return own.length > 0 && own.every((p) => !p.signupCompleted);
}

export type Flag = "owes" | "not_charged";
/** Why somebody needs attention, or null */
export function flagOf({ counts, owes, hold, plans }: { counts: boolean; owes: Owes | null; hold: Hold; plans: PlanState[] }, today: string): Flag | null {
  if (!counts || isOnHold(hold, today)) return null;
  return owes ? "owes" : isNotCharged(plans) ? "not_charged" : null;
}

// ---------------------------------------------------------------------------
// What happened to a refused card

export interface Refusal {
  date: string;
  amount: number;
  reason: string | null;
}
export interface Paid {
  date: string;
  amount: number;
}

/** GymMaster's refusals and Stripe's in one list. The same amount within a day is the same try, told by both. */
export function mergeRefusals(gymMaster: Refusal[], stripe: Refusal[]): Refusal[] {
  const isTold = (s: Refusal) => gymMaster.some((g) => Math.abs(g.amount - s.amount) < 0.01 && g.date >= addDays(s.date, -1) && g.date <= addDays(s.date, 1));
  return [...gymMaster, ...stripe.filter((s) => !isTold(s))].sort(byDate);
}

/** Why, in a few words, from the sentence GymMaster or Stripe has for it */
export function whyRefused(reason: string | null): string {
  const said = reason ?? "";
  if (/insufficient/i.test(said)) return "not enough funds";
  if (/expired/i.test(said)) return "card expired";
  if (/incorrect.*number|number.*incorrect/i.test(said)) return "wrong card number";
  if (/limit/i.test(said)) return "over the card's limit";
  if (/does not support/i.test(said)) return "card can't be used for this";
  return "card declined";
}

/** A line of a bill. What a single class cost says nothing about the plan (`what`, GymMaster's name for it). */
type Charge = Pick<ChargeLine, "date" | "charged"> & { what?: string };
interface BillDay extends Paid {
  /** What was taken off that day */
  off: number;
}
/** Each day's charges with what was taken off them that day */
function billDays(charges: Charge[]): BillDay[] {
  const days = new Map<string, BillDay>();
  for (const { date, charged } of charges) {
    const day = days.get(date) ?? { date, amount: 0, off: 0 };
    days.set(date, { date, amount: cents(day.amount + charged), off: cents(day.off + Math.max(0, -charged)) });
  }
  return [...days.values()].sort(byDate);
}
/** Nothing was left of that day's bill, or money was credited on top */
const isCancelled = (day: BillDay) => day.off > 0 && day.amount <= 0;

/** Refusals that belong together, and how it ended */
export interface Run {
  refusals: Refusal[]; // oldest first
  /** What is unpaid of it */
  unpaid: number;
  /** The day it was paid or cancelled; null as long as some of it is unpaid. `credited`: what was forgiven on that day. */
  end: { on: string; paid: boolean; credited: number } | null;
}
/** One after the other: a run goes on until something is paid or the bill is cancelled */
export function runsOf(refusals: Refusal[], payments: Paid[], charges: Charge[], unpaid: UnpaidCharge[]): Run[] {
  const tries = [...refusals].sort(byDate);
  const cancelled = billDays(charges).filter(isCancelled);
  const ends = [...new Set([...payments, ...cancelled].map((x) => x.date))].sort();
  const runs: Refusal[][] = [];
  for (const r of tries) {
    const run = runs.at(-1);
    if (run && !ends.some((d) => d >= run[0]!.date && d < r.date)) run.push(r);
    else runs.push([r]);
  }
  return runs.map((run) => {
    const last = run.at(-1)!.date;
    const mine = unpaid.filter((u) => run.includes(tries.find((r) => r.date >= u.date)!)); // the first try of a bill says whose it is
    if (mine.length) return { refusals: run, unpaid: sum(mine), end: null };
    // The day the whole bill was paid, in one piece or more, or the day it was cancelled; else the first time anything was paid
    const since = payments.filter((p) => p.date >= last).sort(byDate);
    const paidOn = since.find((_, i) => sum(since.slice(0, i + 1)) >= run.at(-1)!.amount - NEARLY)?.date;
    const on = [paidOn, cancelled.find((d) => d.date >= last)?.date].filter((d) => d !== undefined).sort()[0] ?? ends.find((d) => d >= last);
    if (!on) return { refusals: run, unpaid: 0, end: unpaid.length ? null : { on: last, paid: false, credited: 0 } };
    return { refusals: run, unpaid: 0, end: { on, paid: payments.some((p) => p.date === on), credited: Math.max(0, -(cancelled.find((d) => d.date === on)?.amount ?? 0)) } };
  });
}

/** The last refusal of what is unpaid now. One of an earlier bill, paid since, isn't why somebody owes. */
export const openRefusal = (runs: Run[]): Refusal | null => runs.filter((run) => run.unpaid).at(-1)?.refusals.at(-1) ?? null;

// ---------------------------------------------------------------------------
// One person: the chip behind the name, the story, what stands under it

export interface Person {
  today: string;
  /** The first day of the months shown */
  since: string;
  /** On the list of members, and nobody took them off */
  counts: boolean;
  plans: BillingPlan[];
  hold: Hold;
  /** What was billed since then, with what is dated ahead */
  charges: Charge[];
  owes: Owes | null;
  refusals: Refusal[];
  /** In both accounts, a day's together */
  payments: Paid[];
  paidBy: string | null;
  paysFor: string[];
  /** Off the list since a month was finalized: counted as lost there, or marked lost or left out by hand */
  cameOff: Pick<OffRoster, "how" | "month" | "year" | "isOpen"> | null;
  /** A founder took them off the sales list */
  offList: { on: string; reason: string | null } | null;
  /** The day their last plan ended */
  endedOn: string | null;
}

export interface Chip {
  tone: "bad" | "warn" | "mute";
  text: string;
}
/** What the list says behind a name, in a few words. Whoever is simply paid up has none. */
export function chipOf(p: Person): Chip | null {
  const flag = flagOf(p, p.today);
  if (flag === "owes") return { tone: "bad", text: `Owes ${dollars(p.owes!.total)}` };
  if (flag === "not_charged") return { tone: "warn", text: "Sign-up unfinished" };
  const text = ((): string | null => {
    if (isOnHold(p.hold, p.today)) return p.hold!.to ? `On hold to ${dayName(p.hold!.to)}` : "On hold";
    if (p.cameOff) return `${{ lost: "Lost in", marked_lost: "Marked lost in", left_out: "Left out of" }[p.cameOff.how]} ${monthName(p.cameOff.month)}`;
    if (p.offList && flagOf({ ...p, counts: true }, p.today)) return `Taken off ${dayName(p.offList.on)}`;
    if (p.endedOn) return `Plan ended ${dayName(p.endedOn)}`;
    // How it ended is told until the next bill went through
    const end = runsOf(p.refusals, p.payments, p.charges, p.owes?.charges ?? []).at(-1)?.end;
    if (!end || (end.paid && !end.credited) || p.payments.some((x) => x.date > end.on)) return null;
    return `${end.paid ? "Settled" : "Bill cancelled"} ${dayName(end.on)}`;
  })();
  return text === null ? null : { tone: "mute", text };
}

export interface Cleared {
  how: "paid" | "settled" | "bill cancelled" | "on hold";
  on: string;
}
type ComingOff = Pick<Person, "today" | "counts" | "plans" | "hold" | "charges" | "owes" | "refusals" | "payments">;
/** How somebody who was on the list came off it, and on which day */
export function clearedOf(p: ComingOff): Cleared | null {
  if (!p.counts || flagOf(p, p.today)) return null;
  const run = runsOf(p.refusals, p.payments, p.charges, p.owes?.charges ?? []).at(-1);
  const [late, held] = [paidLate(p), heldSince(p, run)];
  const ways: (Cleared | null)[] = [late ? { how: "paid", on: late } : null, held ? { how: "on hold", on: held } : endOf(p, run)];
  return ways.filter((way) => way !== null).sort((a, b) => a.on.localeCompare(b.on)).at(-1) ?? null;
}
/** How a refusal ended. GymMaster asks the cards at night: refused and paid on the same day was on that morning's list. At the desk, on the day somebody signed up, it wasn't. */
function endOf({ plans }: ComingOff, run?: Run): Cleared | null {
  if (!run?.end) return null;
  const { on, paid, credited } = run.end;
  if (!paid) return { how: "bill cancelled", on };
  if (credited) return { how: "settled", on };
  return run.refusals[0]!.date === on && plans.some((p) => p.firstPayment === on) ? null : { how: "paid", on };
}
/** The day a hold took them off: a bill was open when it began. One that was entered later began, for the list, with the last refusal. */
function heldSince({ hold, today, owes }: ComingOff, run?: Run): string | null {
  const from = isOnHold(hold, today) ? hold!.from : null;
  if (!from) return null;
  if (run && (!run.end || (!run.end.paid && run.end.on >= from))) return [from, run.refusals.at(-1)!.date].sort().at(-1)!;
  return owes?.charges.some((c) => c.date < from) ? from : null;
}
/** The day they paid a bill their card was never asked for, as the one after a hold: more came in that day than was billed on it, and an earlier bill was still open */
function paidLate({ charges, payments }: ComingOff): string | null {
  const last = payments.at(-1);
  const days = billDays(charges);
  const bill = last && days.filter((d) => d.date < last.date && d.amount > 0).at(-1);
  if (!bill || last.amount - Math.max(0, days.find((d) => d.date === last.date)?.amount ?? 0) <= NEARLY) return null;
  return sum(payments.filter((x) => x.date >= bill.date && x.date < last.date)) < bill.amount - NEARLY ? last.date : null;
}

// --- The plan and its price ---

/** "28 days", "2 weeks", "week", "month"; null for a plan that was paid for at once */
export function everyOf(cycle: string | null): string | null {
  const [, count, unit] = /(\d+)\s*(day|week|mon)/i.exec(cycle ?? "") ?? [];
  const n = Number(count);
  if (!unit || !n) return null;
  const many = (n: number, one: string) => (n === 1 ? one : `${n} ${one}s`);
  if (/mon/i.test(unit)) return many(n, "month");
  if (/week/i.test(unit)) return many(n, "week");
  return n === 7 ? "week" : n === 14 ? "2 weeks" : many(n, "day");
}
function addCycle(date: string, cycle: string): string {
  const [, count, unit] = /(\d+)\s*(day|week|mon)/i.exec(cycle)!;
  const n = Number(count);
  if (!/mon/i.test(unit!)) return addDays(date, /week/i.test(unit!) ? n * 7 : n);
  const [y, m, d] = date.split("-").map(Number) as [number, number, number];
  const lastDay = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 + n, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

/** GymMaster's name for a plan, shortened: "Founders Special - Unlimited Classes Bi Weelkly" is "Unlimited Classes" */
export function shortPlan(name: string): string {
  const [, paid, free] = /buy (\d+) \/ get (\d+)/i.exec(name) ?? [];
  const months = Number(/\b(\d+)\s?mo\b/i.exec(name)?.[1] ?? 0);
  const length = paid ? `${Number(paid)} + ${Number(free)} months` : months ? `${months} month${months === 1 ? "" : "s"}` : /\bM2M\b/i.test(name) ? "month to month" : null;
  const words = name
    .replace(/\([^)]*\)/g, " ")
    .replace(/buy \d+ \/ get \d+( bogo)?|\b\d+\s?mo\b|\b(00 )?M2M\b|\bfounders( special)?\b|\bbi[- ]?we\w*ly\b|- january start/gi, " ")
    .replace(/\s+-(?=\s)|^\s*-\s/g, " ")
    .replace(/\s+/g, " ")
    .replace(/[\s-]+$/, "")
    .trim()
    .replace(/^(prepaid)( group)? classes\b|^(prepaid \w+) classes$/i, "$1$3");
  return [words || name.trim(), length].filter(Boolean).join(", ");
}

const priceOf = (p: Pick<BillingPlan, "price" | "cycle">) => (!p.price ? "no charge" : `${dollars(p.price)}${everyOf(p.cycle) ? ` / ${everyOf(p.cycle)}` : ", paid in full"}`);
/** Under the name: "Unlimited Classes · $132 / 28 days, on Ada's card". An add-on beside a plan of their own isn't named. */
export function helperOf({ plans, paidBy, paysFor }: Pick<Person, "paidBy" | "paysFor"> & { plans: Pick<BillingPlan, "name" | "price" | "cycle">[] }): string {
  const own = memberPlans(plans);
  return [
    (own.length ? own : plans).map((p) => `${shortPlan(p.name)} · ${priceOf(p)}`).join(" + ") || "No plan",
    ...(paidBy ? [`on ${firstName(paidBy)}'s card`] : []),
    ...(paysFor.length ? [`also pays for ${paysFor.map(firstName).join(" and ")}`] : []),
  ].join(", ");
}

// --- The next charge ---

export interface NextCharge {
  /** To sort by; null when there is none */
  date: string | null;
  /** "Jan 28", "Prepaid", "None" */
  text: string;
  note: "won't run" | "still runs" | null;
}
export function nextChargeOf({ plans, charges, cameOff, today }: Pick<Person, "plans" | "charges" | "cameOff" | "today">): NextCharge {
  const own = memberPlans(plans);
  const runs = own.filter((p) => p.signupCompleted);
  const dates = (runs.length ? runs : own).flatMap((p) => {
    if (!p.nextPayment) return [];
    let date = p.nextPayment;
    // GymMaster keeps the day of a bill as the next one until the day's run has settled
    while (p.signupCompleted && p.cycle && everyOf(p.cycle) && date <= today && charges.some((c) => c.date === date)) date = addCycle(date, p.cycle);
    return [date];
  });
  const date = dates.sort()[0] ?? null;
  if (!date) return { date, text: runs.some((p) => !everyOf(p.cycle)) ? "Prepaid" : "None", note: null };
  return { date, text: dayName(date), note: !runs.length ? "won't run" : cameOff ? "still runs" : null };
}

// --- The story ---

export interface StoryLine {
  when: string;
  what: string;
}
const TIMES = ["once", "twice", "three times", "four times", "five times", "six times", "seven times", "eight times", "nine times", "ten times"];

/** What happened in the months shown and what comes next, in the order of the days */
export function storyOf(p: Person): StoryLine[] {
  const { today, since, plans, hold, charges, payments, paidBy, cameOff, offList, endedOn } = p;
  const lines: { at: string; when: string; what: string }[] = [];
  const tell = (day: string, what: string, when = dayName(day)) => lines.push({ at: day, when, what });

  const unpaid = p.owes?.charges ?? [];
  const runs = runsOf(p.refusals, payments, charges, unpaid);
  const days = billDays(charges);
  const next = nextChargeOf(p);
  const own = memberPlans(plans);
  const signed = own.filter((x) => x.signupCompleted);
  const notCharged = isNotCharged(plans);
  const prepaid = signed.find((x) => !everyOf(x.cycle) && x.price > 0);
  const bill = days.filter((d) => d.date < (hold?.from ?? today) && d.amount > 0).at(-1); // the last ordinary one
  /** What the next charge comes to. Not said when something was taken off the last bill: nobody here knows for how long. */
  const price = signed.length === 1 && !bill?.off ? ` ${dollars(signed[0]!.price)}` : "";

  if (paidBy) lines.push({ at: "", when: "Every bill", what: notCharged ? `Belongs on ${paidBy}'s card` : `Goes on ${paidBy}'s card, together with ${firstName(paidBy)}'s own` });

  for (const run of runs) {
    const tried = [...new Set(run.refusals.map((r) => r.date))];
    const [first, last] = [tried[0]!, tried.at(-1)!];
    const [amount, why] = [run.refusals[0]!.amount, whyRefused(run.refusals.at(-1)!.reason)];
    const said = tried.length === 1 ? `${dollars(amount)} failed` : `Card refused ${TIMES[tried.length - 1] ?? `${tried.length} times`}`;
    const on = (day: string) => (first === day ? "the same day" : `on ${dayName(day)}`);
    const heldThatDay = isOnHold(hold, last) && hold?.from === last; // the line about the hold says what became of the bill
    const ended = !run.end
      ? run.unpaid && !heldThatDay && (tried.length > 1 || run.unpaid !== amount) ? `: ${why}, ${dollars(run.unpaid)} still unpaid` : `: ${why}`
      : run.end.credited && run.end.paid ? (tried.length === 1 ? `: ${why}` : "")
      : run.end.paid ? `, then paid ${on(run.end.on)}`
      : heldThatDay ? `: ${why}` : `: ${why}. The bill was cancelled ${on(run.end.on)}`;
    tell(first, said + ended, tried.length === 1 ? undefined : `${dayName(first)} to ${dayName(last)}`);
    if (run.end?.paid && run.end.credited) tell(run.end.on, `Paid ${dollars(sum(payments.filter((x) => x.date === run.end!.on)))}, and the rest was forgiven`);
  }
  for (const u of unpaid) if (!p.refusals.some((r) => r.date >= u.date)) tell(u.date, `${dollars(u.amount)} was billed and isn't paid`);
  // Credits on the plan that had nothing to do with a refused card: a vacation, a bill that was paid twice
  const credits = paidBy || notCharged ? [] : billDays(charges.filter((c) => !/^class:/i.test(c.what ?? ""))).filter((d) => d.date <= today && isCancelled(d) && d.date !== hold?.from && !runs.some((r) => r.end?.on === d.date));
  if (credits.length) tell(credits[0]!.date, `${dollars(cents(credits.reduce((total, d) => total + d.off, 0)))} credited`, credits.length === 1 ? undefined : `${dayName(credits[0]!.date)} to ${dayName(credits.at(-1)!.date)}`);

  const retry = flagOf(p, today) === "owes" && unpaid.length ? p.refusals.find((r) => r.date >= unpaid.at(-1)!.date) : undefined;
  if (retry && addDays(retry.date, RETRY_DAYS) >= today) tell(addDays(retry.date, RETRY_DAYS), "GymMaster should try the card again");

  if (hold) {
    const from = hold.from ?? since;
    const held = days.find((d) => d.date === from);
    const became = !held?.off ? "" : held.amount <= 0 ? ", and that day's bill was cancelled" : bill && held.amount < bill.amount ? `, and the bill was cut to ${dollars(held.amount)}` : "";
    tell(from, `${from > today ? "Goes" : "Put"} on hold${hold.to ? ` until ${dayName(hold.to)}` : ""}${became}`);
    if (hold.to) {
      const after = addDays(hold.to, 1);
      if (p.owes && !cameOff && !offList) tell(after, `Counts as owing if the ${dollars(p.owes.total)} is still unpaid`);
      const skipped = sum(days.filter((d) => d.date > today && d.date >= from && d.date <= hold.to! && d.amount > 0)); // GymMaster runs no card during a hold
      if (skipped) tell(after, `${dollars(skipped)} comes due and has to be charged by hand`, `After ${dayName(hold.to)}`);
    }
  }

  if (cameOff) {
    const how = { lost: "Counted as lost", marked_lost: "Marked lost", left_out: "Left out" }[cameOff.how];
    if (cameOff.isOpen) tell(today, `${how} by hand, the month isn't finalized yet`, monthName(cameOff.month));
    else tell(`${cameOff.year}-${String(cameOff.month).padStart(2, "0")}-31`, `${how} when the month was finalized`, monthName(cameOff.month));
  }
  if (offList) tell(offList.on, `Taken off the sales list${offList.reason ? `: "${offList.reason}"` : ""}`);
  if (endedOn) tell(endedOn, "Plan ended");

  const paidInFull = prepaid && payments.find((x) => x.amount >= prepaid.price);
  if (paidInFull) tell(paidInFull.date, `Paid ${dollars(paidInFull.amount)} in full`);
  const went = payments[0];
  if (!runs.length && !unpaid.length && !notCharged && !paidBy && !paidInFull && went) {
    const begun = went.date.slice(0, 7) === since.slice(0, 7) ? since : went.date;
    lines.push({ at: begun, when: `Since ${dayName(begun)}`, what: "Every charge went through" });
  }

  if (notCharged) {
    const last = payments.at(-1);
    if (last && !paidBy) tell(last.date, `Last payment, ${dollars(last.amount)}`);
    if (next.date && next.date > today) tell(next.date, `The next bill${paidBy ? ` of ${dollars(own[0]!.price)}` : ""} won't run until the sign-up is finished`);
    else tell(today, "No bill runs until the sign-up is finished", "Until then");
  } else if (next.date && next.date > today) {
    if (cameOff) tell(next.date, `GymMaster charges${price} again unless the plan is cancelled there`);
    else if (!went && !days.some((d) => d.date <= today)) tell(next.date, `First charge${price && `,${price}`}`);
    else if (hold || runs.at(-1)?.end?.credited || (runs.at(-1)?.end && !runs.at(-1)!.end!.paid)) tell(next.date, `Next charge${price && `,${price}`}`);
  }
  const startsOn = own.find((x) => !x.started)?.startDate;
  if (startsOn && !lines.some((l) => l.at === startsOn)) tell(startsOn, "The plan starts");
  if (!lines.length) lines.push(prepaid ? { at: since, when: `Before ${dayName(since)}`, what: "Paid in full" } : { at: today, when: "So far", what: "No charge" });

  const inOrder = lines.sort((a, b) => a.at.localeCompare(b.at));
  return inOrder.map(({ when, what }, i) => ({ when: when === inOrder[i - 1]?.when ? "Same day" : when, what }));
}

// ---------------------------------------------------------------------------
// The three months of charges

const REFUND = /^Refunded$|Payment Refund/i;
/**
 * What was paid, day by day. A payment that was given back and the entry that gives it back are left out. When the card
 * was charged more on a day than GymMaster shows, as after a settlement it spreads over several bills, the card is right.
 */
export function paidByDay(rows: { date: string; amount: number; details: string }[], taken: Map<string, number> = new Map()): Paid[] {
  const days = new Map<string, number>();
  for (const r of rows) if (r.date && r.amount > 0 && !REFUND.test(r.details.trim())) days.set(r.date, cents((days.get(r.date) ?? 0) + r.amount));
  return [...days].map(([date, amount]) => ({ date, amount: Math.max(amount, taken.get(date) ?? 0) })).sort(byDate);
}
