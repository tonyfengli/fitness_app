/**
 * The members' part of the sales list in words: one line for payments, the four with what became of them, and everybody who
 * wrote back. The gym
 * app writes every line but one: what somebody said is told by the assistant that read it, in the places marked [ ].
 * No network; tests in list.test.ts.
 */

import type { Booked } from "./facts";
import { ptDay } from "../kilo-leads-core";
import { dollars } from "./facts";
import { workdayBefore } from "../sales-process/half-days";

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

/** What the assistant has to put into words */
export const TO_FILL = "[ ]";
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

/** Of somebody who only rang there is nothing to put into words */
const rang = (r: MembersNow["replies"][number]) => (r.theirs.every((t) => t.call) ? (r.theirs.some((t) => t.call === "voicemail") ? "called, left a voicemail" : "called, nobody picked up") : null);
export const needsWords = (r: MembersNow["replies"][number]) => !rang(r);
/** "Wrote back today", or since when, if somebody did so before today */
export function repliesTitle(d: MembersNow): string {
  const isToday = d.replies.every((r) => ptDay(r.theirs.at(-1)!.at) === d.day);
  if (isToday) return "Wrote back today";
  const from = workdayBefore(d.day);
  return `Wrote back since ${new Date(`${d.day}T12:00:00Z`).getTime() - new Date(`${from}T12:00:00Z`).getTime() <= 86_400_000 ? "yesterday" : longDayName(from)}`;
}

/** The part of the message under the leads. `d` is null when the members couldn't be read. */
export function membersText(d: MembersNow | null): string {
  if (!d) return "Members: couldn't be read";
  const lines = [`Members: ${standOf(d)}`, d.payments.length ? `🔲 Payments: ${paymentNames(d).join(", ")}` : "✅ Payments: clear", ...d.picks.map((p) => `${p.done ? "✅" : "🔲"} ${p.label}: ${pickLine(p, d.day)}`)];
  if (d.replies.length) lines.push("", repliesTitle(d), ...d.replies.map((r) => `💬 ${r.label}: ${rang(r) ?? TO_FILL}`));
  return lines.join("\n");
}
