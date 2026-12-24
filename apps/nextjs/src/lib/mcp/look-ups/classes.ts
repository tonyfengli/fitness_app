/**
 * Look-ups about classes: how full each slot is, and who is booked into one.
 * Wording moved from G1 Bot's tools (ai-crew gym/gym-mcp/server.mjs).
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-return -- the gym's pages aren't typed for callers; read.ts checks the fields instead */

import type { GymTool } from "../gym-mcp";
import type { Json, Read } from "./read";
import { AskError } from "../gym-mcp";
import { day, lookUp, words } from "./look-up";
import { liveLine, pacificToday, who } from "./wording";

function formatClasses(data: Json) {
  const slots = Array.isArray(data?.slots) ? data.slots : [];
  const range = data?.range ?? {};
  const prev = data?.previousRange;
  const total = (key: Json) =>
    slots.reduce((t: Json, s: Json) => (s[key] ? { sessions: t.sessions + s[key].sessions, visits: t.visits + s[key].visits } : t), { sessions: 0, visits: 0 });
  const avg = (t: Json) => (t.sessions ? (t.visits / t.sessions).toFixed(1) : "—");
  const cur = total("current");
  const lines = [`Class attendance by slot, ${range.start} to ${range.end} (${range.days} days)`];
  lines.push(prev ? `Compared with ${prev.start} to ${prev.end}` : "No previous period (booking data before Aug 1, 2026 is unreliable).");
  lines.push("(Attendance = booked, showed or showed late. Open Gym is not included.)");
  lines.push(`All classes: ${cur.visits} visits over ${cur.sessions} sessions, avg ${avg(cur)} per session` +
    (prev ? `; previous period avg ${avg(total("previous"))}` : ""));
  for (const s of [...slots].sort((a, b) => a.weekday - b.weekday || a.timeSort - b.timeSort)) {
    lines.push(
      `- ${s.weekdayLabel} ${s.time} ${s.classType}: avg ${s.current.avg} (${s.current.visits} visits / ${s.current.sessions} sessions)` +
        (s.previous ? `; previous avg ${s.previous.avg}` : ""),
    );
  }
  lines.push("", liveLine(data));
  return lines.join("\n");
}

function formatRoster(data: Json) {
  const sessions = Array.isArray(data?.sessions) ? data.sessions : [];
  const f = data?.filters ?? {};
  const lines = [`Class roster for ${data?.date}` + (f.classType || f.time ? ` (filtered: ${[f.classType, f.time].filter(Boolean).join(", ")})` : "")];
  if (!sessions.length) lines.push("No class bookings match.");
  for (const s of sessions) {
    lines.push("", `${s.time} ${s.classType}: ${s.booked.length} booked`);
    for (const m of s.booked) lines.push(`- ${who(m)}${m.result !== "Booking" ? ` — ${m.result}` : ""}`);
    if (s.dropped.length) lines.push(`  Cancelled / no-show: ${s.dropped.map((m: Json) => `${who(m)} (${m.result})`).join("; ")}`);
  }
  lines.push("", liveLine(data));
  return lines.join("\n");
}

const MAX_DAYS = 366;

/** The days asked for, before anything is read: both or neither, real days, in order, already past */
export function checkDays({ start, end }: { start?: string; end?: string }, today = pacificToday()) {
  if ((start === undefined) !== (end === undefined)) throw new AskError("Give both start and end, or neither for the last 28 days.");
  if (start === undefined || end === undefined) return;
  const [from = NaN, to = NaN] = [start, end].map((d) => Date.parse(`${d}T12:00:00Z`));
  // Feb 30 parses as a day in March (or not at all)
  for (const [d, t] of [[start, from], [end, to]] as const) if (isNaN(t) || new Date(t).toISOString().slice(0, 10) !== d) throw new AskError(`${d} is not a real date.`);
  if (from > to) throw new AskError("start must be on or before end.");
  if (end > today) throw new AskError(`end can't be after today (${today}): this counts classes that already happened. For who is booked ahead, use class_roster.`);
  if ((to - from) / 864e5 >= MAX_DAYS) throw new AskError(`Ask for ${MAX_DAYS} days or fewer at a time.`);
}

export const classLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "classes",
    title: "Class attendance by slot",
    description:
      "Attendance per class slot (class type × weekday × time) for a date range, compared with the previous period of the same length: " +
      "visits, sessions and average attendance per session. Defaults to the last 28 days ending yesterday. " +
      "Use for: which classes are full or empty, best and worst time slots, is attendance up or down, schedule changes.",
    input: {
      start: day("First day, YYYY-MM-DD. Give with end."),
      end: day("Last day, YYYY-MM-DD. Give with start."),
    },
    run: async (args) => {
      checkDays(args);
      const data = await read("classes", { start: args.start, end: args.end });
      return { data, text: formatClasses(data) };
    },
  }),
  lookUp({
    name: "class_roster",
    title: "Who is booked into a class",
    description:
      "Names of the members booked into each class on one day (upcoming or past), live from GymMaster, plus who cancelled or no-showed. " +
      "Defaults to today. Filter with classType (e.g. 'strength') and/or time (e.g. '5pm'). " +
      "Use for: who's in tomorrow's 5pm, who booked this morning's class, who no-showed. For trends across weeks use the classes tool.",
    input: {
      date: day("Day, YYYY-MM-DD (default today, Pacific)."),
      classType: words("Part of the class name, e.g. 'strength', 'metcon'."),
      time: words("Start time, e.g. '5pm', '5:30 am', '17:00'."),
    },
    run: async ({ date, classType, time }) => {
      const data = await read("classes/roster", { date, classType, time });
      return { data, text: formatRoster(data) };
    },
  }),
];
