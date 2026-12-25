/** Days and times as an assistant gives them, and as it is told them back. Always Pacific. */

import { AskError } from "../gym-mcp";
import { pacificAt, pacificToday } from "../look-ups/wording";

const PACIFIC = "America/Los_Angeles";

/** "2026-12-31 15:00:00" */
const pacificClock = (at: Date) => at.toLocaleString("sv-SE", { timeZone: PACIFIC });

/** A time in Anaheim on a day; null when there is no such day or time */
export function pacificTime(day: string, time = "09:00"): Date | null {
  // Pacific is 8 hours behind UTC in winter and 7 in summer: the right one reads back as what was said
  return ["-08:00", "-07:00"].map((offset) => new Date(`${day}T${time}:00${offset}`)).find((at) => pacificClock(at).startsWith(`${day} ${time}`)) ?? null;
}

/** "2026-12-31" is 9 AM that day, as on the Team tab; "2026-12-31T15:00" is that time. A day or time that has passed is refused. */
export function dueTime(said: string, now = new Date()): Date {
  const [day = "", time] = said.split("T");
  const due = pacificTime(day, time);
  if (!due) throw new AskError(`Nothing was changed: ${said} isn't a real day or time.`);
  if (time ? due < now : day < pacificToday(now)) throw new AskError(`Nothing was changed: ${said} has already passed. It is ${pacificAt(now.toISOString())}, ${pacificToday(now).slice(0, 4)}, in Anaheim. Check the day and ask again.`);
  return due;
}

/** "Fri, Jan 1, 2027": with the year when it isn't this one, and the time when one was given */
export function dayText(due: Date | null, withTime = false): string {
  if (!due) return "no date";
  const thisYear = pacificClock(due).startsWith(pacificToday().slice(0, 4));
  return due.toLocaleString("en-US", { timeZone: PACIFIC, weekday: "short", month: "short", day: "numeric", ...(thisYear ? {} : { year: "numeric" }), ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}) });
}
