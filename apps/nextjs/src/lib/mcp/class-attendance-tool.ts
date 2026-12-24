/**
 * class_attendance: which classes are full or empty, for outside assistants. Same numbers as the
 * Retention > Classes view and G1 Bot (~/lib/class-attendance). Averages per class, no member names.
 * The wording follows G1 Bot's gym__classes (ai-crew gym/gym-mcp/server.mjs, formatClasses).
 */

import type { ClassAttendance } from "../class-attendance";
import type { GymTool } from "./gym-mcp";
import { addDays, attendanceRange, getClassAttendance } from "../class-attendance";
import { AskError } from "./gym-mcp";

const MAX_DAYS = 186;
const pacificToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** The days asked for, checked; both or neither */
export function askedRange(args: Record<string, unknown>, today = pacificToday()) {
  const { start, end } = args as { start?: string; end?: string };
  if ((start == null) !== (end == null)) throw new AskError("Give both start and end, or neither for the last 28 days.");
  if (start == null || end == null) return attendanceRange();
  // addDays(day, 0) rebuilds the date, so Feb 30 comes back as something else
  for (const day of [start, end]) if (isNaN(Date.parse(day)) || addDays(day, 0) !== day) throw new AskError(`${day} is not a real date.`);
  if (start > end) throw new AskError("start must be on or before end.");
  if (end > today) throw new AskError(`end can't be after today (${today}): this counts classes that already happened.`);
  if (addDays(start, MAX_DAYS) <= end) throw new AskError(`Ask for ${MAX_DAYS} days or fewer at a time.`);
  return attendanceRange(start, end);
}

export function attendanceText(data: ClassAttendance, readAt = new Date()): string {
  const { slots, range, previousRange } = data;
  const average = (period: "current" | "previous") => {
    const used = slots.flatMap((s) => s[period] ?? []);
    const sessions = used.reduce((t, p) => t + p.sessions, 0);
    const visits = used.reduce((t, p) => t + p.visits, 0);
    return { sessions, visits, avg: sessions ? (visits / sessions).toFixed(1) : "—" };
  };
  const all = average("current");
  return [
    `Class attendance by slot, ${range.start} to ${range.end} (${range.days} days)`,
    previousRange ? `Compared with ${previousRange.start} to ${previousRange.end}` : "No previous period (booking data before Aug 1, 2026 is unreliable).",
    "(Attendance = booked, showed or showed late. Open Gym is not included.)",
    `All classes: ${all.visits} visits over ${all.sessions} sessions, avg ${all.avg} per session${previousRange ? `; previous period avg ${average("previous").avg}` : ""}`,
    ...[...slots]
      .sort((a, b) => a.weekday - b.weekday || a.timeSort - b.timeSort)
      .map(
        (s) =>
          `- ${s.weekdayLabel} ${s.time} ${s.classType}: avg ${s.current.avg} (${s.current.visits} visits / ${s.current.sessions} sessions)` +
          (s.previous ? `; previous avg ${s.previous.avg}` : ""),
      ),
    "",
    `Data: live from GymMaster, read ${readAt.toLocaleString("en-US", { timeZone: "America/Los_Angeles", dateStyle: "medium", timeStyle: "short" })} (Pacific).`,
  ].join("\n");
}

const day = (description: string) => ({ type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$", description });

export const classAttendanceTool: GymTool = {
  name: "class_attendance",
  title: "Class attendance by slot",
  description:
    "Attendance per class slot (class type × weekday × time) for a date range, compared with the previous period of the same length: " +
    "visits, sessions and average attendance per session. Defaults to the last 28 days. " +
    "Use for: which classes are full or empty, best and worst time slots, is attendance up or down, schedule changes. No member names.",
  input: {
    type: "object",
    properties: { start: day("First day, YYYY-MM-DD. Give with end."), end: day("Last day, YYYY-MM-DD. Give with start.") },
  },
  run: async (args) => {
    const { start, end } = askedRange(args);
    return attendanceText(await getClassAttendance(start, end));
  },
};
