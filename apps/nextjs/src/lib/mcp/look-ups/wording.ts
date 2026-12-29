/**
 * How the look-ups write money, days and names. Everything is said in Pacific time: the app's
 * servers run on UTC, where a Pacific evening is already tomorrow.
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- the gym's pages aren't typed for callers; read.ts checks the fields instead */

import type { Json } from "./read";

/** For whoever writes about a member or a lead (Tony, December 28, 2026); the lists write it like this themselves: labelOf in sales-process/board.ts */
export const HOW_TO_NAME = "Write a name as the first name and the first letter of the last one, 'Ada O.'; the whole last name only when they ask for it.";

const PACIFIC = "America/Los_Angeles";
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

export function money(n: unknown): string {
  if (typeof n !== "number") return n === null || n === undefined ? "—" : String(n as string);
  return `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}
export const signed = (n: number) => `${n > 0 ? "+" : n < 0 ? "-" : ""}${money(Math.abs(n))}`;

export const monthName = (m: number) => MONTHS[m - 1] ?? String(m);
/** "2026-11" as "November 2026" */
export const monthLabel = (ym: string) => new Date(`${ym}-15T12:00:00Z`).toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });

/** Today, YYYY-MM-DD */
export const pacificToday = (now = new Date()) => now.toLocaleDateString("en-CA", { timeZone: PACIFIC });
export function pacificMonth(now = new Date()): { year: number; month: number } {
  const [year = 0, month = 0] = pacificToday(now).split("-").map(Number);
  return { year, month };
}

/** "Dec 24, 2026, 2:00 PM" */
export const pacific = (iso?: string | null) => (iso ? new Date(iso).toLocaleString("en-US", { timeZone: PACIFIC, dateStyle: "medium", timeStyle: "short" }) : "unknown time");
/** "Thu, Dec 24" */
export const pacificDay = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString("en-US", { timeZone: PACIFIC, weekday: "short", month: "short", day: "numeric" }) : "no date");
/** "Thu, Dec 24, 2:00 PM" */
export const pacificAt = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: PACIFIC, weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });

const RESTS_MS = 9 * 3600 * 1000; // the hourly job stops from 10 PM to 4 AM
/** What to add to an answer from a record that job keeps, once it has stopped renewing it */
export const stale = (savedAt: string) => (Date.now() - Date.parse(savedAt) > RESTS_MS ? " It should be renewed every hour and hasn't been: say so." : "");

export const who = (m: Json) => `${m.name}${m.memberId ? ` (member #${m.memberId})` : ""}`;

/**
 * Every live view ends with where the data came from and when. Member lists are the dashboard's
 * current members (rolled through the latest finalized month); the details are live.
 */
export const liveLine = (data: Json) =>
  `Data: live from GymMaster, generated ${pacific(data?._meta?.generatedAt)} (Pacific). Live figures, not a month's finalized totals; the member list is the dashboard's current members (see the members tool).`;

// For answers whose exact fields aren't pinned down: print what is there, one line each

export const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const isScalar = (v: unknown) => v === null || v === undefined || ["string", "number", "boolean"].includes(typeof v);

/** allMoney: every number in the object is dollars (e.g. the `revenue` block) */
export function kvLines(obj: Record<string, unknown>, skip = new Set<string>(), allMoney = false): string[] {
  return Object.entries(obj)
    .filter(([k, v]) => !skip.has(k) && isScalar(v))
    .map(([k, v]) => `  ${k}: ${typeof v === "number" && (allMoney || /revenue|arm|amount|mrr/i.test(k)) ? money(v) : String(v as string)}`);
}

export function topLevelLines(data: unknown): string[] {
  if (!isObj(data)) return [];
  const lines = kvLines(data);
  for (const [k, v] of Object.entries(data)) {
    if (!isObj(v)) continue;
    const inner = kvLines(v, new Set(), /revenue/i.test(k));
    if (inner.length) lines.push(`  ${k}:`, ...inner.map((l) => `  ${l}`));
  }
  return lines;
}
