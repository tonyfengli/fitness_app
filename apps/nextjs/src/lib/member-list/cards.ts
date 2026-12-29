/**
 * A member in words, for the assistant: a card with what it needs to decide whether to reach out today, and the whole story
 * for questions about one of them. Facts only, each with its day, and nothing worked out by a model. (cards.test.ts)
 */

import type { MemberBilling } from "../member-billing";
import type { MemberFacts, Said } from "./facts";
import { ptDate, ptDay, ptStamp } from "../kilo-leads-core";
import { dollars, LOG_BEGINS, owesLine } from "./facts";

const CARD_MESSAGES = 8; // the last ones
const CARD_CHARS = 400; // of one message
const STORY_MESSAGES = 60;
const STORY_CHARS = 1200;

const noon = (day: string) => `${day}T20:00:00Z`;
/** "Mon, Dec 28" */
const dayOf = (day: string) => ptDate(noon(day));
/** With the year when it isn't this one */
const longDay = (day: string) => new Date(noon(day)).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", month: "short", day: "numeric", year: "numeric" });
const daysBetween = (from: string, to: string) => Math.round((Date.parse(noon(to)) - Date.parse(noon(from))) / 86_400_000);
const cut = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);
const plural = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`;
const spaced = (s: string) => s.replaceAll("_", " ");
/** "17:00" as "5 PM" */
const clock = (time: string | null) => {
  const [h = NaN, m = 0] = (time ?? "").split(":").map(Number);
  return Number.isNaN(h) ? "" : ` ${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "AM" : "PM"}`;
};

const saidLine = (s: Said, max: number) => `  ${ptStamp(s.at)} ${s.by === "them" ? "THEM" : (s.who ?? "us")}${s.call ? "" : ` (${s.how})`}: ${cut(s.text, max)}`;

function planLine(m: MemberFacts, today: string): string {
  return [
    m.plan ?? "plan unknown",
    m.price,
    m.since && m.since <= today && `with us since ${longDay(m.since)}`,
    m.startsOn && `THE PLAN ONLY STARTS ${longDay(m.startsOn)}`,
    m.signupUnfinished && "sign-up never finished in GymMaster",
    m.hold && `${m.hold.from && m.hold.from > today ? `HOLD FROM ${longDay(m.hold.from)}` : "ON HOLD"}${m.hold.until ? ` until ${longDay(m.hold.until)}` : ""}`,
    m.paidBy && `paid for by ${m.paidBy.name}${m.paidBy.owes ? `, who owes ${dollars(m.paidBy.owes)}` : ""}`,
    m.paysFor.length > 0 && `pays for ${m.paysFor.map((p) => p.name).join(" and ")}`,
    m.newSince && `NEW: signed up ${plural(daysBetween(m.newSince, today), "day")} ago`,
  ].filter(Boolean).join(", ");
}

const OPEN_GYM = "open gym members mostly don't book, so this doesn't say whether they come";
const bookedLine = ({ booked }: MemberFacts, most: number) =>
  `Booked ahead: ${!booked ? "not known, GymMaster didn't answer" : booked.length ? booked.slice(0, most).map((b) => `${dayOf(b.day)}${clock(b.time)} ${b.what}`).join("; ") : "nothing"}`;

function classLine({ habit: h, quiet, plan }: MemberFacts, today: string): string {
  const isOpenGym = /open gym/i.test(plan ?? "");
  if (!h?.total) return `Classes: none on record${isOpenGym ? ` (${OPEN_GYM})` : quiet ? `, on the quiet list for ${quiet.days} days` : ""}`;
  return `Classes: ${[
    `${h.total} since August`,
    `at best ${h.best} a week`,
    `last four weeks ${h.lately} a week`,
    h.classes[0] && `mostly ${h.classes[0]} ${h.weekdays.slice(0, 2).join("/")}${h.time ? ` at ${h.time}` : ""}`,
    h.last && `last one ${dayOf(h.last)} (${daysBetween(h.last, today)} days ago)`,
    isOpenGym && OPEN_GYM,
    h.breaks.length ? `earlier breaks: ${h.breaks.map((b) => `${b.days} days, back ${dayOf(b.to)}`).join("; ")}` : "no earlier break of two weeks",
    h.noShows > 0 && plural(h.noShows, "no-show"),
  ].filter(Boolean).join(", ")}`;
}

const leadLine = (l: NonNullable<MemberFacts["asLead"]>) =>
  `Came in as a lead: ${[longDay(l.cameIn), l.source, l.wants && `wanted ${spaced(l.wants)}`, l.broughtUp.length > 0 && `brought up ${l.broughtUp.map(spaced).join(", ")}`, l.read && `read then: "${l.read}"`].filter(Boolean).join(", ")}`;

const newestFirst = <T extends { at: string }>(list: T[]) => [...list].sort((a, b) => b.at.localeCompare(a.at));
/** What both a card and a story say, after the first lines */
function record(m: MemberFacts, most: { messages: number; chars: number; notes: number }): string[] {
  const { said, automatic, owed } = m.talk;
  const lines: string[] = [];
  if (m.tasks.length) lines.push("Tasks about them in Kilo:", ...m.tasks.slice(0, most.notes).map((t) => `  ${t.done ? "done" : "OPEN"}${t.due ? `, due ${dayOf(ptDay(t.due))}` : ""}: ${cut(t.title, most.chars)}`));
  if (m.notes.length) lines.push("Written down by our team (not said to them):", ...newestFirst(m.notes).slice(0, most.notes).map((n) => `  ${ptStamp(n.at)}${n.by ? `, ${n.by}` : ""}: ${cut(n.text, most.chars)}`));
  if (owed) lines.push(`THEIR LAST WORDS MAY STILL NEED AN ANSWER FROM US, since ${ptStamp(owed.at)}`);
  if (!said.length) lines.push(`Messages: nobody wrote or called by hand since October${automatic ? ` (${automatic} automatic)` : ""}${m.url ? "" : "; they have no contact in Kilo"}`);
  else lines.push(`Messages (${said.length} by people since October, ${automatic} automatic)${said.length > most.messages ? `, the last ${most.messages}` : ""}:`, ...said.slice(-most.messages).map((s) => saidLine(s, most.chars)));
  return lines;
}

/** Nobody of ours wrote to them or talked to them from the day they joined on. Of who joined before Kilo's log begins it can't be told. */
const isNeverWelcomed = ({ since, talk }: MemberFacts, today: string) => !!since && since >= LOG_BEGINS && since <= today && !talk.said.some((s) => ptDay(s.at) >= since && (s.by === "us" ? s.call !== "missed" : s.call === "talked"));

export function cardText(m: MemberFacts, now: Date): string {
  const today = ptDay(now);
  return [
    `## ${m.name} (member ${m.memberId})`,
    `Plan: ${planLine(m, today)}`,
    classLine(m, today),
    bookedLine(m, 3),
    ...(m.owes ? [`Money: ${owesLine(m.owes.total)}`] : m.cardFailed ? [`Money: card refused ${dayOf(m.cardFailed.day)}${m.cardFailed.reason ? ` (${m.cardFailed.reason})` : ""}, nothing unpaid`] : []),
    ...(m.asLead ? [leadLine(m.asLead)] : []),
    ...(m.pickedOn.length ? [`On the list before: ${m.pickedOn.map(dayOf).join("; ")}`] : []),
    ...(isNeverWelcomed(m, today) ? ["In Kilo nobody of ours has written or talked to them since they joined"] : []),
    ...record(m, { messages: CARD_MESSAGES, chars: CARD_CHARS, notes: 6 }),
  ].join("\n");
}

/** Somebody on the payments line, with what it is made of */
export const moneyLine = (m: Pick<MemberFacts, "memberId" | "name" | "owes" | "cardFailed">) =>
  `- ${m.name} (member ${m.memberId}) ${owesLine(m.owes!.total)}: ${m.owes!.charges.map((c) => `${dayOf(c.date)} ${c.what} ${dollars(c.amount)}`).join("; ")}${m.cardFailed ? `. Card refused ${dayOf(m.cardFailed.day)}${m.cardFailed.reason ? ` (${m.cardFailed.reason})` : ""}` : ""}`;

// ---------------------------------------------------------------------------
// The whole story

/** A payment as either GymMaster account has it */
export interface Payment {
  day: string;
  amount: number;
  what: string;
  how: string | null;
  account: "old" | "new";
}
export interface Story {
  member: MemberFacts;
  bill: MemberBilling | null;
  payments: Payment[];
  /** What the old account still shows as owed; null = nothing, or it couldn't be read */
  oldBalance: number | null;
  visits: { day: string; time: string; what: string; result: string }[];
  /** Whoever they pay for, or pays for them */
  household: { facts: MemberFacts; how: "they pay for" | "is paid for by" }[];
  meetings: { day: string; title: string; text: string; url: string }[];
}
const VISITS = 15;

function moneyText({ member: m, bill, payments, oldBalance }: Story): string[] {
  const lines = [m.owes ? `UNPAID NOW: ${dollars(m.owes.total)}` : bill ? "UNPAID NOW: nothing" : "UNPAID NOW: not known, they have no plan in the new GymMaster account"];
  for (const c of m.owes?.charges ?? []) lines.push(`  ${longDay(c.date)} ${c.what}: ${dollars(c.amount)}`);
  if (m.owes && bill && !bill.owes) lines.push("  (GymMaster's own balance says $0, which is wrong here: these charges were never paid.)");
  if (bill?.failedAttempts.length) lines.push("Card tries that failed:", ...bill.failedAttempts.map((a) => `  ${longDay(a.date)} ${dollars(a.amount)}: ${a.reason ?? a.status.toLowerCase()}`));
  const next = bill?.nextBills.find((b) => b.status === "upcoming");
  if (next) lines.push(`Next charge: ${dollars(next.amount)} on ${longDay(next.date)}`);
  lines.push(payments.length ? "Paid since August, the last first (old = the account before the move in November):" : "Paid since August: nothing, in either GymMaster account");
  for (const p of [...payments].sort((a, b) => b.day.localeCompare(a.day))) lines.push(`  ${longDay(p.day)} ${p.amount < 0 ? `-${dollars(-p.amount)}` : dollars(p.amount)}, ${p.what}${p.how ? `, ${p.how}` : ""} (${p.account} account)`);
  if (oldBalance) lines.push(`The old account still shows ${dollars(oldBalance)} owed. It raises bills it never sends, so that isn't counted as owed.`);
  return lines;
}

export function storyText(s: Story, now: Date): string {
  const { member: m } = s;
  const today = ptDay(now);
  return [
    `${m.name} (member ${m.memberId})${m.url ? ` | ${m.url}` : ""}`,
    `Plan: ${planLine(m, today)}`,
    "",
    "MONEY",
    ...moneyText(s),
    ...s.household.flatMap(({ facts: h, how }) => ["", how === "they pay for" ? `THEY PAY FOR ${h.name} (member ${h.memberId})` : `PAID FOR BY ${h.name} (member ${h.memberId})`, `Plan: ${planLine(h, today)}`, classLine(h, today), h.owes ? `Unpaid on ${h.name}: ${dollars(h.owes.total)}` : `Unpaid on ${h.name}: nothing`]),
    "",
    "CLASSES",
    classLine(m, today).replace(/^Classes: /, ""),
    ...s.visits.slice(-VISITS).reverse().map((v) => `  ${dayOf(v.day)} ${v.time} ${v.what}: ${v.result === "Booking" ? "booked, nobody marked whether they came" : v.result}`),
    bookedLine(m, 10),
    "",
    "WHAT WAS SAID AND NOTED",
    ...(m.asLead ? [leadLine(m.asLead)] : []),
    ...(m.pickedOn.length ? [`On the sales list: ${m.pickedOn.map(dayOf).join("; ")}`] : []),
    ...record(m, { messages: STORY_MESSAGES, chars: STORY_CHARS, notes: 25 }),
    ...(s.meetings.length ? ["", "IN THE FOUNDERS' MEETINGS", ...s.meetings.map((x) => `  ${dayOf(x.day)} ${x.title}: ${x.text} ${x.url}`)] : []),
  ].join("\n");
}
