/**
 * The members' part of the sales list in words: one line for payments, the four with what became of them, and what members
 * wrote back. The gym app writes all of it but the last: the assistant reads what everybody wrote and puts the five that
 * matter most in the place marked [ ].
 * No network; tests in list.test.ts.
 */

import type { Booked } from "./facts";
import { addDays } from "../kilo-leads-core";
import { workdayBefore } from "../sales-process/half-days";
import { dollars } from "./facts";

/** As the page sends it (todayView in views.ts) */
export interface MembersNow {
  day: string;
  pick: "done" | "yet" | "early" | "unreadable";
  nobody: boolean;
  payments: { label: string; owes: number; tried: string | null }[];
  picks: { label: string; line: string; done: string | null; tried: string | null; booked: Booked | null }[];
  repliesFrom: string;
  replies: { label: string; theirs: { at: string; text: string; call?: string }[] }[];
}

/** Where the assistant puts what it chose */
export const TO_FILL = "[ ]";
/** No more lines than this under Wrote back; the assistant decides which (Tony, December 29, 2026) */
export const HIGHLIGHTS = 5;
const dayName = (day: string, today: string) => (day === today ? "today" : new Date(`${day}T20:00:00Z`).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "short" }));
const longDayName = (day: string) => new Date(`${day}T20:00:00Z`).toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "long" });

const PAYMENTS_NAMED = 5;
/** "Ada $426", "Ben $112 (texted)", and how many more there are */
export function paymentNames({ payments }: MembersNow, most = PAYMENTS_NAMED): string[] {
  const names = payments.map((p) => `${p.label} ${dollars(p.owes)}${p.tried ? ` (${p.tried})` : ""}`);
  return names.length > most ? [...names.slice(0, most), `${names.length - most} more`] : names;
}
/** All payments together are one thing to do, and each of the four */
export const openMembers = (d: MembersNow) => d.picks.filter((p) => !p.done).length + (d.payments.length ? 1 : 0);
/** "3 to do", "all done" */
export function standOf(d: MembersNow): string {
  if (d.pick === "done" || (d.nobody && d.pick !== "unreadable")) return openMembers(d) ? `${openMembers(d)} to do` : "all done";
  return { yet: "not picked yet today", early: "picked in the morning", unreadable: "today's picks couldn't be read" }[d.pick];
}
/** Behind the name: why they are on it and what was tried, or how it was settled */
export const pickLine = (p: MembersNow["picks"][number], today: string) =>
  p.done ?? [p.line, p.tried, p.booked && `booked ${dayName(p.booked.day, today)}`].filter(Boolean).join(", ");

/** Since when is told: repliesFrom in facts.ts */
export function repliesTitle({ day }: Pick<MembersNow, "day">): string {
  const from = workdayBefore(day);
  return from === addDays(day, -1) ? "Wrote back yesterday and today" : `Wrote back since ${longDayName(from)}`;
}
/** For the picture, which nobody chose for: the newest, and how many more there are */
export function replyNames({ replies }: MembersNow): string[] {
  const names = replies.map((r) => r.label);
  return names.length > HIGHLIGHTS ? [...names.slice(0, HIGHLIGHTS), `${names.length - HIGHLIGHTS} more`] : names;
}

/** Said, not left out: a list without the heading reads as if it was forgotten (Tony, December 29, 2026) */
export const NO_REPLIES = "Nobody yet";
/** The members' own part of the message. `d` is null when they couldn't be read. */
export function membersText(d: MembersNow | null): string {
  if (!d) return "Members: couldn't be read";
  return [`Members: ${standOf(d)}`, d.payments.length ? `🔲 Payments: ${paymentNames(d).join(", ")}` : "✅ Payments: clear", ...d.picks.map((p) => `${p.done ? "✅" : "🔲"} ${p.label}: ${pickLine(p, d.day)}`)].join("\n");
}
/** What members wrote back: the last part, under everything there is to do */
export const repliesText = (d: MembersNow) => [repliesTitle(d), d.replies.length ? TO_FILL : `💬 ${NO_REPLIES}`].join("\n");
