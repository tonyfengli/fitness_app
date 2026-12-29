/**
 * The sales list (Tony, December 28, 2026): the open cards in Day 1, Day 2, Day 3 and Needs Human Today on the board in
 * Kilo, as it stands the moment somebody asks. Kilo is the truth: nothing is remembered, ranked, added or left out here.
 * What is done for today is told by the calls and texts Kilo has: day-lines.ts. No network; tests in board.test.ts.
 */

import type { Board, BoardCard } from "../kilo-leads";
import { ptTime } from "../kilo-leads-core";

/** From the top of the list to the bottom, each with how its column's name begins in Kilo ("Day 1 · New Lead · Call Needed") */
const COLUMNS = [
  { title: "Day 1", begins: /^day 1\b/i, needsCall: true },
  { title: "Day 2", begins: /^day 2\b/i, needsCall: true },
  { title: "Day 3", begins: /^day 3\b/i, needsCall: true },
  { title: "Needs human today", begins: /^needs human\b/i, needsCall: false },
];
export const TITLES = COLUMNS.map((c) => c.title);
/** Whether only a call will do on this line, or a text as well */
export const needsCall = (title: string) => COLUMNS.some((c) => c.title === title && c.needsCall);
/** The line of the list a card in this column is on, or null: only an open card is */
export const lineFor = (column: string, status: string) => (status === "open" ? (COLUMNS.find((c) => c.begins.test(column.trim()))?.title ?? null) : null);

export interface OnBoard {
  kiloId: string;
  /** As in Kilo, without a mail address in it; "Number …4821" when there is only a phone number */
  name: string;
  /** What the picture calls them (labelOf). Null without a name. */
  label: string | null;
  /** When the card came into this column */
  since: string | null;
}
export interface Column {
  title: string;
  leads: OnBoard[];
}
/** How far a line is today (day-lines.ts) */
export interface DayLine {
  title: string;
  /** Everybody who counts today: who is on it, and who left it after we got in touch */
  total: number;
  /** Who is on it and still needs something today */
  left: number;
  /** All of them were called; without it, some only got a text */
  allCalled: boolean;
}

const PHONE = /\d{3}\D{0,3}\d{3}\D?\d{4}/;
/** A name people can read out, or null: Kilo shows the number when it has no name */
function nameOf(written?: string | null): string | null {
  const name = (written ?? "").normalize("NFKC").split(/\s+/).filter((word) => word && !word.includes("@")).join(" ");
  return !/\p{L}/u.test(name) || PHONE.test(name) || /^(no name|unknown)\b/i.test(name) ? null : name;
}
const numberOf = (written?: string | null) => (PHONE.test(written ?? "") ? `Number …${written!.replace(/\D/g, "").slice(-4)}` : "No name");
/** What a card on the board is called when it is written out */
export const shownName = (c: Pick<BoardCard, "contactName" | "cardName">) => nameOf(c.contactName) ?? nameOf(c.cardName) ?? numberOf(c.contactName ?? c.cardName);
const capital = (word: string) => (word === word.toLowerCase() || word === word.toUpperCase() ? word.charAt(0).toUpperCase() + word.slice(1).toLowerCase() : word);
const lastNameOf = (name: string) => name.split(" ").slice(1).filter((word) => /^\p{L}/u.test(word) && !/^(jr|sr|ii|iii|iv)\.?$/i.test(word)).at(-1);
const shortName = (name: string, last = lastNameOf(name)) => `${capital(name.split(" ")[0]!)}${last ? ` ${last[0]!.toUpperCase()}.` : ""}`;
/**
 * What a list calls somebody (Tony, December 28, 2026): the first name in full and the first letter of the last one, "Ada O.".
 * The whole last name only when two different people of `all` would read the same.
 */
export function labelOf(name: string, all: string[]): string {
  const label = shortName(name);
  const last = lastNameOf(name);
  const isTaken = all.some((n) => n.toLowerCase() !== name.toLowerCase() && shortName(n) === label);
  return isTaken && last ? `${capital(name.split(" ")[0]!)} ${capital(last)}` : label;
}

/** The four columns, whoever has been in one longest first */
export function columnsOf({ stages, cards }: { stages: Board["stages"]; cards: Pick<BoardCard, "contactId" | "contactName" | "cardName" | "stageId" | "since">[] }): Column[] {
  const found = COLUMNS.map(({ title, begins }) => {
    const ids = stages.filter((s) => begins.test(s.name.trim())).map((s) => s.id);
    // "Clear" is only said of a column that was looked at: better no list than a wrong one
    if (!ids.length) throw new Error(`The sales board in Kilo has no column called "${title}" any more, so there is no list until the gym app knows its new name.`);
    const here = cards.filter((c) => ids.includes(c.stageId)).sort((a, b) => (a.since ?? "").localeCompare(b.since ?? ""));
    return { title, here: here.map((c) => ({ ...c, known: nameOf(c.contactName) ?? nameOf(c.cardName) })) };
  });
  const names = found.flatMap(({ here }) => here.flatMap((c) => c.known ?? []));
  return found.map(({ title, here }) => ({
    title,
    leads: here.map((c) => ({ kiloId: c.contactId, name: shownName(c), label: c.known && labelOf(c.known, names), since: c.since })),
  }));
}

// ---------------------------------------------------------------------------
// In words

export const leadsIn = (n: number) => `${n} lead${n === 1 ? "" : "s"}`;
export const weekday = (at: Date) => at.toLocaleDateString("en-US", { timeZone: "America/Los_Angeles", weekday: "long" });
/** "5 leads", "2 of 5 left", "5 leads, all called" */
export function standSays({ total, left, allCalled }: DayLine): string {
  if (left) return left === total ? leadsIn(total) : `${left} of ${total} left`;
  return `${leadsIn(total)}, ${total > 1 ? "all " : ""}${allCalled ? "called" : "contacted"}`;
}
/** A line nobody is on today isn't told: a tick there would look like work done */
export const shown = <L extends DayLine>(lines: L[]) => lines.filter((l) => l.total);
export const NO_LEADS = "none today";
/** "Monday, 12:23 PM", a line for each column with somebody on it, and the members under them when there are any to tell (member-list/list.ts) */
export function listText(lines: DayLine[], at: Date, members?: string): string {
  // An empty white box can't be seen on a gray bubble
  const told = shown(lines).map((l) => `${l.left ? "🔲" : "✅"} ${l.title}: ${standSays(l)}`);
  return [`${weekday(at)}, ${ptTime(at)}`, told.join("\n") || `Leads: ${NO_LEADS}`, ...(members ? [members] : [])].join("\n\n");
}

/** They ask to see the list: "show me the new list", "list?", "send me the picture". Read here too, because the assistant doesn't always say so. */
const LIST = String.raw`(?:list|picture|pic|photo|image)`;
const WHICH = String.raw`(?:(?:my|the|our|a|that|this|today'?s|whole|full|new|newest|updated|latest|current|live|fresh|call|calling|sales|lead|leads) )*`;
const SEES = new RegExp(String.raw`\b(?:show|send|resend|give|get|see|open|pull up|want|need) (?:(?:me|us|it|again|please) )*${WHICH}${LIST}\b|\b(?:what'?s|what is|where'?s|where is) (?:on )?${WHICH}${LIST}\b|^${WHICH}${LIST}(?: again| please| pls)*$`);
export const asksToSee = (wrote: string) => SEES.test(wrote.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]+/g, " ").replace(/ +/g, " ").trim());
