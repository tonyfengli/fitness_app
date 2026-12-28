/**
 * What the caller told about the people on a shift, made ready to save. Whatever is missing is asked for
 * instead of filled in, and nothing goes further than a draft before their yes, except what is only about
 * their own tasks or what Kilo has already. No network; tests in stories.test.ts and shift.test.ts.
 */

import { createHash } from "node:crypto";

import type { Reason } from "../lead-record/notes";
import type { State } from "./talk";
import type { Draft, Item, Outcome, Result } from "./types";
import { ptDay, ptInstant } from "../kilo-leads-core";
import { CALL_DAYS } from "../sales-process/duties";
import { digitsOf, inColumn, isNameless, labels } from "./list";
import { nextDay, realDay, workdaysOn } from "./times";
import { isMember, keyOf } from "./types";
import { changed, saveThis } from "./words";

/** Its words are passed on to the assistant */
export class TellError extends Error {}

export const OUTCOMES: Outcome[] = ["visit", "closed", "talked", "no_answer", "voicemail", "texted", "done", "moved"];
/** After a talk with a lead: what comes next, and when to call again if they didn't say */
export const NEXT = { joining: { says: "wants to join", days: 1 }, coming_again: { says: "wants to come again", days: 2 }, thinking: { says: "thinking about it", days: 4 } } as const;
export type Next = keyof typeof NEXT;

/** One line of what was told, as the assistant passes it on */
export interface Told {
  who: string;
  outcome?: Outcome;
  said?: string;
  visit?: string; // 2026-12-31T18:00
  back?: string; // 2027-01-04
  next?: Next;
  reason?: Reason;
  heard_from?: string;
  /** For a lead without one in Kilo; "unknown" when the caller didn't get it */
  name?: string;
}

const LEAD: Outcome[] = ["visit", "closed", "talked", "no_answer", "voicemail", "texted"];
const MEMBER: Outcome[] = ["talked", "no_answer", "voicemail", "texted"];
const OWN: Outcome[] = ["done", "moved"];
const fits = (i: Item) => (i.kind === "lead" ? LEAD : i.kind === "task" ? OWN : MEMBER);
/** Nobody picked up: a member is tried again after so many working days. A lead's next call follows from the founders' call list. */
const RETRY_DAYS: Partial<Record<Item["kind"], number>> = { quiet: 2, payment: 1, welcome: 1 };

/** Everybody on the shift who fits: by the name the thread uses, their full name, or part of a task */
function fitting(items: Item[], who: string): Item[] {
  const q = who.trim().replace(/^["“]|["”]$/g, "").toLowerCase();
  const fit = (test: (i: Item) => boolean) => items.filter(test);
  const digits = /\d{4}$/.exec(q)?.[0]; // "the 4821 one" has no name
  const tries = [(i: Item) => i.ref.toLowerCase() === q || i.label.toLowerCase() === q || i.name.toLowerCase() === q, (i: Item) => q.length > 1 && i.name.toLowerCase().split(/\s+/)[0] === q, (i: Item) => (q.length > 2 && i.name.toLowerCase().includes(q)) || (!!digits && i.kind !== "task" && i.name.endsWith(digits))];
  for (const test of tries) {
    const found = fit(test);
    if (found.length) return found;
  }
  return [];
}
export const isOn = (items: Item[], who: string) => fitting(items, who).length > 0;
/** The one they mean */
export function find(items: Item[], who: string): Item {
  const found = fitting(items, who);
  if (found.length === 1) return found[0]!;
  if (found.length > 1) throw new TellError(`${found.length} on this shift fit "${who}": ${found.map((i) => `${i.label} (${i.name}, ${i.why})`).join("; ")}. Ask which one.`);
  throw new TellError(`Nobody called "${who}" is on this shift. On it: ${items.filter((i) => i.status !== "pile" && i.status !== "off").map((i) => i.label).join(", ")}. Whoever is only coming in today isn't. Check the name with them.`);
}

const clean = (text?: string) => text?.replace(/\s+/g, " ").trim().replace(/[.,;]+$/, "") ?? "";
/** "Dana Smith"; null for "unknown" and whatever isn't a name */
const nameIn = (text?: string) => {
  const name = clean(text);
  return !name || name.length > 80 || /\d/.test(name) || /^(unknown|none|no name|not sure|n\/?a)$/i.test(name) ? null : name;
};
const VISIT = /^(\d{4}-\d{2}-\d{2})T(\d{2}):(\d{2})$/;

/** One person's result. `before`: what is waiting for their yes already, which this only changes. Throws what to ask when something is missing. */
export function resultOf(told: Told, item: Item, before: Result | undefined, { day, now }: { day: string; now: number }): Result {
  const outcome = told.outcome ?? before?.outcome;
  const { label } = item;
  if (!outcome) throw new TellError(`outcome is missing for ${label}. What happened: ${fits(item).join(", ")}? If they didn't say, ask.`);
  if (!fits(item).includes(outcome)) throw new TellError(`${label} is ${item.kind === "lead" ? "a lead" : item.kind === "task" ? "a task" : "a member"}: outcome is one of ${fits(item).join(", ")}.`);
  // The same outcome again only changes what was given. Another one starts over.
  const old = before?.outcome === outcome ? before : undefined;

  const back = told.back === undefined ? null : realDay(told.back);
  if (told.back !== undefined && !back) throw new TellError(`${told.back} isn't a real day (YYYY-MM-DD).`);
  if (back && back < day) throw new TellError(`${told.back} is over. Today is ${day}. Check the day.`);
  const next = told.next && item.kind === "lead" ? NEXT[told.next] : null;
  const said = clean(told.said) || (old?.said ?? "");

  let visitAt = old?.visitAt ?? null;
  if (told.visit) {
    const [, on, hour, minute] = VISIT.exec(told.visit) ?? [];
    if (!on || !realDay(on) || Number(hour) > 23 || Number(minute) > 59) throw new TellError(`${told.visit} isn't a real day and time (2026-12-31T18:00).`);
    visitAt = ptInstant(on, Number(hour)) + Number(minute) * 60_000;
    if (visitAt < now) throw new TellError(`${told.visit} is over. Check the day and the time with them.`);
  }
  if (outcome === "visit" && !visitAt) throw new TellError(`Ask: What day and time is ${label} coming?`);
  const reason = told.reason ?? old?.reason ?? null;
  if (outcome === "closed" && !reason) throw new TellError(`Ask: Why did ${label} stop? Price, hours, too far, another gym, or something else?`);

  let backOn = back ?? old?.backOn ?? null;
  if (outcome === "talked" && item.kind === "lead" && !backOn) {
    if (!next) throw new TellError(`Ask: Is ${label} joining, coming again, or thinking about it?`);
    backOn = workdaysOn(day, next.days);
  }
  if (outcome === "talked" && isMember(item.kind) && item.kind !== "welcome" && !said) throw new TellError(`Ask: What did ${label} say?`);
  if ((outcome === "no_answer" || outcome === "voicemail") && !backOn && RETRY_DAYS[item.kind]) backOn = workdaysOn(day, RETRY_DAYS[item.kind]!);
  if (outcome === "moved" && !backOn) throw new TellError(`Ask: Which day should "${label}" move to?`);
  if (outcome === "visit" || outcome === "closed" || outcome === "done") backOn = null;
  // The one moment there is to learn it: they just talked. Asked once, last.
  const nameless = item.kind === "lead" && isNameless(item.name);
  if (nameless && (outcome === "talked" || outcome === "visit") && !old && told.name === undefined) throw new TellError(digitsOf(item.name) ? `Ask: What's ${label}'s name?` : `Ask: What's their name? (${label}, ${item.why})`);

  return {
    kind: item.kind,
    ref: item.ref,
    outcome,
    said: [said, ...(next && !said.toLowerCase().includes(next.says) ? [next.says] : [])].filter(Boolean).join(", ").slice(0, 300) || null,
    name: nameless ? (nameIn(told.name) ?? old?.name ?? null) : null,
    heardFrom: clean(told.heard_from) || (old?.heardFrom ?? null),
    reason: outcome === "closed" ? reason : null,
    backOn,
    visitAt: outcome === "visit" ? visitAt : null,
  };
}

/** What needs no yes: their own tasks, and a try that Kilo shows by itself with nothing to add */
export const needsNoYes = (r: Result, item: Item): boolean =>
  r.kind === "task" || (r.kind === "lead" && !r.said && !r.name && !r.heardFrom && !r.backOn && ((["no_answer", "voicemail"].includes(r.outcome) && !!item.about.call) || (r.outcome === "texted" && !!item.about.textedAt)));

const codeOf = (results: Result[]) => createHash("sha256").update(JSON.stringify(results)).digest("hex").slice(0, 6);
export const draftOf = (results: Result[]): Draft | null => (results.length ? { code: codeOf(results), results } : null);

export interface Heard {
  /** To save now: what needs no yes, and with their yes the whole draft */
  save: Result[];
  /** What waits for a yes */
  draft: Draft | null;
  /** They changed something while saying yes: "Alex is Thursday" */
  changes: string[];
  /** What to ask, for whoever something is missing about */
  ask: string[];
}

/** What was told, together with what was waiting for a yes. `code`: they said yes to that. */
export function hear({ shift, items }: State, told: Told[], code: string | undefined, now: number): Heard {
  const waiting = shift.draft?.results ?? [];
  const yes = !!code && code.trim().toLowerCase() === shift.draft?.code;
  const results = [...waiting];
  const direct: Result[] = [];
  const changes: string[] = [];
  const ask: string[] = [];
  for (const t of told) {
    try {
      const item = find(items, t.who);
      const at = results.findIndex((r) => keyOf(r) === keyOf(item));
      const result = resultOf(t, item, results[at], { day: shift.day, now });
      if (at >= 0) {
        if (JSON.stringify(results[at]) !== JSON.stringify(result)) changes.push(changed(results[at], result, item.label, shift.day));
        results[at] = result;
      } else if (needsNoYes(result, item)) direct.push(result);
      else results.push(result);
    } catch (err) {
      if (!(err instanceof TellError)) throw err;
      ask.push(err.message);
    }
  }
  // Read back in the order of the list, also who was only complete after a question
  const place = (r: Result) => items.findIndex((i) => keyOf(i) === keyOf(r));
  results.sort((a, b) => place(a) - place(b));
  if (!yes) return { save: direct, draft: draftOf(results), changes: [], ask };
  // Told beside the yes about somebody else: they haven't seen that in our words yet
  const isNew = (r: Result) => !waiting.some((w) => keyOf(w) === keyOf(r));
  return { save: [...results.filter((r) => !isNew(r)), ...direct], draft: draftOf(results.filter(isNew)), changes, ask };
}

/** The words they say yes to */
export const question = ({ shift, items }: State, draft: Draft): string =>
  saveThis(
    draft.results,
    (r) => {
      const item = items.find((i) => keyOf(i) === keyOf(r))!;
      const digits = digitsOf(item.name);
      return r.name ? `${r.name}${digits ? ` (…${digits})` : ""}` : item.label;
    },
    shift.day,
  );

/** The items as they are once these results are saved, and where */
export function settled(items: Item[], saved: { result: Result; to: string | null }[], now: number): Item[] {
  return items.map((i): Item => {
    const s = saved.find(({ result }) => keyOf(result) === keyOf(i));
    if (!s) return i;
    const { outcome, said, backOn, visitAt, name } = s.result;
    // From here on they go by their name
    const known = name ? { name, label: labels([{ ...i, name }], items.filter((x) => x !== i)).get(keyOf(i))! } : {};
    return { ...i, ...known, status: "done", outcome, said, backOn, visitAt, savedTo: s.to, doneAt: now, shownAt: i.shownAt ?? now, about: { ...i.about, later: undefined } };
  });
}

// ---------------------------------------------------------------------------
// Who stays off the next lists

/** Taken off the list, a member stays away for so many working days */
const OFF_DAYS = 5;
/** Without a day of their own: working days before a member is called again */
const REST_DAYS: Record<"talked" | "texted", number> = { talked: 5, texted: 3 };
/** The first day somebody may be on a list again. Null: only when something new happens. Undefined: nothing keeps them off. */
export function restsUntil(i: Pick<Item, "kind" | "outcome" | "backOn" | "visitAt" | "status" | "about">, shiftDay: string): string | null | undefined {
  if (i.status === "tomorrow") return nextDay(shiftDay);
  // Off for good is up to the board: as long as the card is there, they are back the next working day
  if (i.status === "off") return i.kind === "lead" && !inColumn(i.about) ? null : isMember(i.kind) ? workdaysOn(shiftDay, OFF_DAYS) : nextDay(shiftDay);
  if (i.status !== "done" || !i.outcome) return undefined;
  if (i.outcome === "closed" || i.outcome === "done") return null;
  if (i.outcome === "visit") return i.visitAt ? nextDay(ptDay(i.visitAt)) : undefined;
  if (i.backOn) return i.backOn;
  // Promised a call and not reached: again the next working day, on three days at most. No other list has them.
  if (i.about.spot === "callback" && (i.outcome === "no_answer" || i.outcome === "voicemail") && (i.about.tries ?? 0) + 1 < CALL_DAYS) return nextDay(shiftDay);
  if (i.kind === "lead" || i.kind === "task") return undefined;
  if (i.kind === "welcome" && i.outcome === "talked") return null;
  return i.outcome === "talked" || i.outcome === "texted" ? workdaysOn(shiftDay, REST_DAYS[i.outcome]) : undefined;
}
