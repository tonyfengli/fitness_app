/**
 * The members' part of the sales list in words: who owes money, who isn't being charged, the four with what became of them,
 * and who wrote back and who didn't. The gym app writes all of it but what they wrote: the assistant reads that and puts the five that matter
 * most in the place marked [ ].
 * No network; tests in list.test.ts.
 */

import type { Cleared } from "../payments/rules";
import type { Booked, Contact } from "./facts";
import { addDays } from "../kilo-leads-core";
import { dayName as dateName, dollars } from "../payments/rules";

type LastContact = Pick<Contact, "how" | "at" | "isDayOnly"> | null;
/** As the page sends it (todayView in views.ts) */
export interface MembersNow {
  day: string;
  pick: "done" | "yet" | "early" | "unreadable";
  nobody: boolean;
  payments: { label: string; owes: number; contact: LastContact }[];
  /** Their sign-up was never finished */
  notCharged: { label: string; contact: LastContact }[];
  /** Off the payments line since `clearedSince`, and how; `until`: the last day of a hold */
  cleared: { label: string; how: Cleared["how"]; until: string | null }[];
  clearedSince: string;
  picks: { label: string; line: string; done: string | null; tried: string | null; booked: Booked | null }[];
  /** The quiet ones we got in touch with before today, and how many of them answered; null when there were none */
  reached: { of: number; answered: number; by: "texted" | "called" | "reached"; since: string; sameDay: boolean } | null;
  /** Who wrote back or still waits for our answer, those first */
  replies: { label: string; waiting: boolean }[];
  /** Those of the quiet ones who haven't answered, the shortest away first; `days` up to 60 */
  silent: { label: string; days: number; last: string | null }[];
}

/** Where the assistant puts what it chose */
export const TO_FILL = "[ ]";
/** No more people than this among what members wrote; the assistant decides who (Tony, December 29, 2026) */
export const HIGHLIGHTS = 5;
/** And no more lines than this with those who haven't answered, who get what is left of them (December 30, 2026) */
const MOST_LINES = 6;
const dayName = (day: string, today: string) => (day === today ? "today" : new Date(`${day}T20:00:00Z`).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short" }));

const pacific = (at: string, how: Intl.DateTimeFormatOptions) => new Date(at).toLocaleString("en-US", { timeZone: "America/Los_Angeles", ...how });
/** "texted Wed 12:50 PM"; without the hour when nobody knows it */
const contactNote = (c: LastContact) =>
  c ? ` (${[c.how, pacific(c.at, { weekday: "short" }), !c.isDayOnly && pacific(c.at, { hour: "numeric", minute: "2-digit" })].filter(Boolean).join(" ")})` : "";
/** "Ada $426, Ben $112 (texted Wed 12:50 PM)": everybody who owes, on one line (Tony, December 30, 2026) */
const paymentsLine = ({ payments }: MembersNow) => payments.map((p) => `${p.label} ${dollars(p.owes)}${contactNote(p.contact)}`).join(", ");
/** "Ada (paid), Ben (on hold to Feb 1)" */
const clearedLine = ({ cleared, clearedSince, day }: MembersNow) =>
  `➖ Off since ${clearedSince === addDays(day, -1) ? "yesterday" : dayName(clearedSince, day)}: ${cleared.map((c) => `${c.label} (${c.how}${c.until ? ` to ${dateName(c.until)}` : ""})`).join(", ")}`;
/** What is about money, line by line: each of the first two is one thing to do, and that somebody came off says for a day why they are gone */
const moneyLines = (d: MembersNow) => [
  d.payments.length ? `🔲 Payments: ${paymentsLine(d)}` : "✅ Payments: clear",
  ...(d.notCharged.length ? [`🔲 Not being charged: ${d.notCharged.map((m) => `${m.label}${contactNote(m.contact)}`).join(", ")}`] : []),
  ...(d.cleared.length ? [clearedLine(d)] : []),
];
/** All payments together are one thing to do, whoever isn't charged another, and each of the four */
const openMembers = (d: MembersNow) => d.picks.filter((p) => !p.done).length + (d.payments.length ? 1 : 0) + (d.notCharged.length ? 1 : 0);
/** "5 to do", "2 of 5 done", "all done": the ticks under it are what it counts, payments that are clear too */
export function standOf(d: MembersNow): string {
  if (d.pick === "done" || (d.nobody && d.pick !== "unreadable")) {
    const [open, all] = [openMembers(d), d.picks.length + 1 + (d.notCharged.length ? 1 : 0)];
    if (!open) return "all done";
    return open === all ? `${open} to do` : `${all - open} of ${all} done`;
  }
  return { yet: "not picked yet today", early: "picked in the morning", unreadable: "today's picks couldn't be read" }[d.pick];
}
/** Behind the name: why they are on it and what was tried, or how it was settled */
export const pickLine = (p: MembersNow["picks"][number], today: string) =>
  p.done ?? [p.line, p.tried, p.booked && `booked ${dayName(p.booked.day, today)}`].filter(Boolean).join(", ");

/** "Wrote back: 6 of 12 texted Mon", or only "Wrote back" when we got in touch with nobody quiet these days */
const repliesTitle = ({ reached: r, day }: MembersNow) => (r ? `Wrote back: ${r.answered} of ${r.of} ${r.by}${r.sameDay ? "" : " since"} ${dayName(r.since, day)}` : "Wrote back");

const TWO_MONTHS = 60; // nothing further back is looked at
const FOUR_WEEKS = 28;
const howLong = (days: number) => (days >= TWO_MONTHS ? "2 months or more" : days >= FOUR_WEEKS ? `${Math.floor(days / 7)} weeks` : `${days} days`);
/** Who hasn't answered: by name as far as there is room, the others counted. The shortest away first: they are the easiest to get back. */
function silentLines(silent: MembersNow["silent"], room: number): string[] {
  const named = silent.length > room ? room - 1 : silent.length;
  const others = silent.slice(named);
  const atLeast = others[0]?.days ?? 0;
  const line = (m: MembersNow["silent"][number]) => `⏳ ${m.label}: no answer, ${m.last === null && m.days < TWO_MONTHS ? "no class yet" : `away ${howLong(m.days)}`}`;
  const counted = named ? `⏳ ${others.length} more, away ${howLong(atLeast)}${atLeast >= TWO_MONTHS ? "" : " or more"}` : `⏳ ${others.length} with no answer yet`;
  return [...silent.slice(0, named).map(line), ...(others.length ? [counted] : [])];
}

/** The members' own part of the message. `d` is null when they couldn't be read. */
export function membersText(d: MembersNow | null): string {
  if (!d) return "Members: couldn't be read";
  return [`Members: ${standOf(d)}`, ...moneyLines(d), ...d.picks.map((p) => `${p.done ? "✅" : "🔲"} ${p.label}: ${pickLine(p, d.day)}`)].join("\n");
}
/**
 * What members wrote back and who hasn't answered: the last part, under everything there is to do. The heading is always
 * there: a list without it reads as if it was forgotten (Tony, December 29, 2026).
 */
export function repliesText(d: MembersNow): string {
  const lines = [...(d.replies.length ? [TO_FILL] : []), ...silentLines(d.silent, MOST_LINES - Math.min(d.replies.length, HIGHLIGHTS))];
  return [repliesTitle(d), ...(lines.length ? lines : [d.reached?.answered ? "💬 Nothing new" : "💬 Nobody yet"])].join("\n");
}
