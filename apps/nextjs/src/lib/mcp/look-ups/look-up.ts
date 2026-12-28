/**
 * What every look-up has in common: it reads one of the gym's pages and words the answer. Each can
 * also hand over the raw data (format: "json"), and some add guidance on how to read the answer.
 */

import { z } from "zod/v4";

import type { Caller, GymTool, Picture } from "../gym-mcp";
import type { Json, Query } from "./read";
import { AskError } from "../gym-mcp";
import { inputOf } from "../input";
import { monthName, pacificMonth } from "./wording";

type Args<S extends z.ZodRawShape> = z.infer<z.ZodObject<S>>;

interface LookUp<S extends z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  input?: S;
  /** As in GymTool */
  notKept?: string[];
  /** Added under the answer: for the assistant to follow, not to send */
  note?: string | ((args: Args<S>) => string);
  run: (args: Args<S>, caller: Caller) => Promise<{ data: Json; text: string; pictures?: Picture[] }>;
}

const FORMAT = { format: z.enum(["text", "json"]).optional().describe("text = worded for chat (default). json = the raw data.") };
const NOTE_HEAD = "--- How to answer (guidance for you; never send this block) ---";

export function lookUp<S extends z.ZodRawShape = Record<never, never>>(spec: LookUp<S>): GymTool {
  return {
    name: spec.name,
    title: spec.title,
    description: spec.description,
    input: inputOf({ ...spec.input, ...FORMAT }),
    ...(spec.notKept && { notKept: spec.notKept }),
    run: async (given, caller) => {
      const args = given as Args<S>; // checked against `input` before it gets here
      const { data, text, pictures } = (await spec.run(args, caller)) as { data: unknown; text: string; pictures?: Picture[] };
      if (given.format === "json") return JSON.stringify(data);
      const note = typeof spec.note === "function" ? spec.note(args) : spec.note;
      const worded = note ? `${text}\n\n${NOTE_HEAD}\n${note}` : text;
      return pictures ? { text: worded, pictures } : worded;
    },
  };
}

// Inputs more than one look-up takes

export const day = (about: string) => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe(about);
export const memberNumber = (about: string) => z.string().regex(/^\d+$/).max(12).describe(about);
export const aMonth = (about: string) => z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/).optional().describe(about);
export const words = (about: string) => z.string().max(200).optional().describe(about);
export const SCOPE = z.enum(["flagged", "all"]).optional().describe("flagged = only the members the dashboard flags (default). all = every current member too.");

const month = (about: string) => z.number().int().min(1).max(12).optional().describe(about);
export const MONTHS_ASKED = {
  year: z.number().int().min(2020).max(2100).optional().describe("Calendar year. Defaults to the current year. Pass explicitly for last year."),
  month: month("A single month, 1-12 (9 = September). Use this OR startMonth+endMonth."),
  startMonth: month("First month of a range, 1-12. Requires endMonth. Must be in the same year."),
  endMonth: month("Last month of a range, 1-12. Requires startMonth."),
};

export interface MonthRange {
  year: number;
  startMonth: number;
  endMonth: number;
  single: boolean;
}

/** The months asked for. Nothing given: this year to date, or the whole of an earlier year. */
export function askedMonths(asked: Args<typeof MONTHS_ASKED>, now = new Date()): MonthRange {
  const today = pacificMonth(now);
  const year = asked.year ?? today.year;
  const { startMonth, endMonth } = asked;
  if (asked.month !== undefined) {
    if (startMonth !== undefined || endMonth !== undefined) throw new AskError("Pass either month, or startMonth and endMonth, not both.");
    return { year, startMonth: asked.month, endMonth: asked.month, single: true };
  }
  if (startMonth === undefined && endMonth === undefined) return { year, startMonth: 1, endMonth: year === today.year ? today.month : 12, single: false };
  if (startMonth === undefined || endMonth === undefined) throw new AskError("startMonth and endMonth must be given together.");
  if (startMonth > endMonth) throw new AskError("startMonth must be on or before endMonth. A range can't cross into another year: ask once per year (e.g. Nov–Dec 2025, then Jan–Feb 2026).");
  return { year, startMonth, endMonth, single: false };
}

export const rangeLabel = (r: MonthRange) => (r.single ? `${monthName(r.startMonth)} ${r.year}` : `${monthName(r.startMonth)}–${monthName(r.endMonth)} ${r.year}`);
export const rangeQuery = (r: MonthRange): Query => (r.single ? { month: r.startMonth, year: r.year } : { startMonth: r.startMonth, endMonth: r.endMonth, year: r.year });
