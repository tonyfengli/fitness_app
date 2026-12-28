/** The shift thread's words: short lines without bold, bullets or links, because they are read as text messages. No network. */

import type { Half } from "../sales-process/half-days";
import type { Item, Result } from "./types";
import { ptDay } from "../kilo-leads-core";
import { REASONS } from "../lead-record/notes";
import { canBeWrittenTo, DECLINED, onBoard, upper, wantsText } from "./list";
import { dayAhead, whenAhead } from "./times";
import { groupOf } from "./types";

export const and = (names: string[]) => (names.length < 2 ? (names[0] ?? "") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);
export const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
/** A person by first name, a task in quotes */
export const nameOf = (i: Pick<Item, "kind" | "label">) => (i.kind === "task" ? `"${i.label}"` : i.label);
export const names = (items: Pick<Item, "kind" | "label">[]) => and(items.map(nameOf));
/** The same of many: "Dana, Sam, Riley and 14 others" */
const NAMED = 5;
export const namesOf = (items: Pick<Item, "kind" | "label">[]) => (items.length <= NAMED + 1 ? names(items) : `${items.slice(0, NAMED).map(nameOf).join(", ")} and ${items.length - NAMED} others`);
export const nextCaller = (half: Half) => (half === "morning" ? "the afternoon caller" : "the morning caller");

/** "Dana: call, Try 1": what the picture says about them, in short */
export const line = (i: Pick<Item, "label" | "why">) => `${i.label}: ${i.why}`;
export const listed = (items: Item[]) => items.map(line).join("\n");

/** Nobody to call and nothing to do, as far as the first text goes */
export const nothingYet = (half: Half) => `${half === "morning" ? "Morning!" : "Afternoon!"} Nothing on the list right now. I'll text you when a new lead comes in.`;
/** With more leads than this only the first of them are written out */
const LISTED = 5;
/** So many names at once after "Next:" */
export const FIRST = 2;
/** The next part of the checklist, once the one before it is done */
export function heading(items: Item[], isLast: boolean): string {
  const group = groupOf(items[0]!);
  if (group === "members") return `Now members:\n${listed(items)}`;
  if (group !== "tasks") {
    const title = `Now ${group === "leads" ? "leads" : "needs human today"}`;
    return items.length > LISTED ? `${title}, ${items.length} of them. First:\n${listed(items.slice(0, FIRST))}` : `${title}:\n${listed(items)}`;
  }
  const own = items.length === 1 ? "your task" : "your tasks";
  return `${isLast ? `Last ${items.length === 1 ? "one" : "ones"}, ${own}` : `Now ${own}`}:\n${listed(items)}`;
}

/** They ask to see their list: "show me my list", "list?", "send me the picture". Read here too, because the assistant doesn't always say so. */
const LIST = String.raw`(?:list|picture|pic|photo|image)`;
const MINE = String.raw`(?:(?:my|the|our|a|that|this|today'?s|whole|full|call|calling|shift|sales) )*`;
const SEES = new RegExp(String.raw`\b(?:show|send|resend|give|get|see|open|pull up|want|need) (?:(?:me|us|it|again|please) )*${MINE}${LIST}\b|\b(?:what'?s|what is|where'?s|where is) (?:on )?${MINE}${LIST}\b|^${MINE}${LIST}(?: again| please| pls)*$`);
export const asksToSee = (wrote: string) => SEES.test(wrote.toLowerCase().replace(/’/g, "'").replace(/[^a-z' ]+/g, " ").replace(/ +/g, " ").trim());

/** After an answer, whoever is next, in the shape of the list: "Next:" and a line for each */
export const nextOnes = (items: Item[]) => `Next:\n${listed(items)}`;
/** Without one, a question about the first of them: "Dana next? Call, Try 1." */
export const askNext = (i: Item): string => (i.kind === "task" ? `${nameOf(i)} next? It was ${i.why}.`.replace("was due today", "is due today") : `${i.label} next? ${upper(i.why)}.`);
const isDeclined = (i: Item) => i.kind === "payment" && i.why.includes(DECLINED);
/** Why, without what to do: "came Saturday" of "call, came Saturday" */
const reason = (i: Item) => i.why.replace(/^(call|call back|text|email|message), /, "");
const need = (i: Item): string => {
  if (i.kind === "welcome") return "still needs a welcome call";
  if (i.kind === "payment") return `still needs a call about the payment (${reason(i)})`;
  if (i.about.noNumber && i.about.spot !== "waiting") return "still needs a message";
  if (canBeWrittenTo(i.about) && (i.about.spot === "waiting" || i.about.how === "text")) return "is still waiting for an answer";
  if (onBoard(i.about) && !i.about.visit && !i.about.promise) return "still needs a call";
  if (i.about.spot === "new") return i.about.tries ? "still needs a call" : "still needs a first call";
  return `still needs a call (${reason(i)})`;
};
/** What still has to happen, for who can't wait until tomorrow: "Dana and Robin still need a first call, and Casey's card was declined" */
export function stillNeed(items: Item[]): string {
  const groups = new Map<string, Item[]>();
  for (const i of items) {
    const key = isDeclined(i) ? `declined ${i.ref}` : need(i);
    groups.set(key, [...(groups.get(key) ?? []), i]);
  }
  const each = [...groups.values()].map((some) => {
    if (isDeclined(some[0]!)) return `${some[0]!.label}'s card was declined`;
    const what = need(some[0]!);
    return `${and(some.map((i) => i.label))} ${some.length === 1 ? what : what.replace("still needs", "still need").replace("is still", "are still")}`;
  });
  return each.length < 3 ? each.join(", and ") : `${each.slice(0, -1).join(", ")}, and ${each.at(-1)}`;
}

const minutes = (n: number) => count(Math.max(1, Math.round(n)), "minute");
const called = (i: Item) => (i.about.call!.answered ? `${i.label}, ${minutes(i.about.call!.minutes)}` : `${i.label}, no answer`);
/** The one question about a call somebody picked up: after a visit it is how they liked it */
export const howWasIt = (i: Item) => (i.about.visit && ["came", "unmarked"].includes(i.about.visit.result) ? `How did ${i.label} like it?` : `How did it go with ${i.label}?`);
/** "Kilo shows Dana, no answer, and Sam, 6 minutes. How did Sam like it?" */
export function whatKiloShows(items: Item[]): string {
  const told = items.map(called);
  const list = told.length < 2 ? told[0]! : `${told.slice(0, -1).join(", ")}, and ${told.at(-1)}`;
  const ask = items.find((i) => i.about.call!.answered);
  return `Kilo shows ${list}.${ask ? ` ${howWasIt(ask)}` : ""}`;
}
/** "Saw your call with Sam, 6 minutes. How did it go?" */
export const sawCalls = (items: Item[]) =>
  items.length === 1 ? `Saw your call with ${called(items[0]!)}. How did it go?` : `Saw your calls with ${and(items.map((i) => i.label))}. How did they go?`;

/** "New lead just now: Morgan, wants open gym. Can you call?" */
export function newLeads(items: Item[]): string {
  const each = items.map((i) => (wantsText(i.about.wants) ? `${i.label}, wants ${wantsText(i.about.wants)}` : i.label));
  const noNumber = items.every((i) => i.about.noNumber);
  const ask = noNumber ? "No phone number, so can you write to them in Kilo?" : "Can you call?";
  return items.length === 1 ? `New lead just now: ${each[0]}. ${ask}` : `${items.length} new leads just now:\n${each.join("\n")}\n${ask}`;
}

// ---------------------------------------------------------------------------
// What was told, ready to be confirmed

/** The founders' closing reasons, as short as in a text */
const REASON: Record<string, string> = {
  hours: "hours don't fit",
  price: "price",
  distance: "too far",
  other_gym: "chose another gym",
  bigger_gym: "waiting for the bigger gym",
  not_now: "not right now",
  not_a_lead: "not a real lead",
  none_given: "no reason given",
};

/** What is about to be saved about one person, piece by piece: "visit Thu 6 PM", "Instagram" */
export function pieces(r: Result, today: string): string[] {
  const said = r.said ? [r.said] : [];
  const back = (word: string) => (r.backOn ? [`${word} ${dayAhead(r.backOn, today, true)}`] : []);
  const from = r.heardFrom ? [r.heardFrom] : [];
  switch (r.outcome) {
    case "visit":
      return [`visit ${whenAhead(r.visitAt!, today, true)}`, ...said, ...from];
    case "closed":
      return ["closed", REASON[r.reason ?? "none_given"] ?? r.reason!, ...said, ...from];
    case "talked":
      return [...(r.kind === "welcome" ? ["welcomed"] : []), ...said, ...from, ...back("call back")];
    case "no_answer":
      return ["no answer", ...said, ...back("retry")];
    case "voicemail":
      return ["left a voicemail", ...said, ...back("retry")];
    case "texted":
      return ["texted", ...said, ...from, ...back("call")];
    case "done":
      return ["done", ...said];
    case "moved":
      return [`moved to ${dayAhead(r.backOn!, today)}`, ...said];
  }
}
/** "Save this?" and a line for everyone; one line when it is one person, or the same for all */
export function saveThis(results: Result[], labelOf: (r: Result) => string, today: string): string {
  const all = results.map((r) => ({ label: labelOf(r), told: pieces(r, today) }));
  const same = all.every((a) => a.told.join() === all[0]!.told.join());
  const [one] = all;
  if (all.length === 1) return one!.told.length > 1 ? `Save for ${one!.label}: ${one!.told.join(", ")}?` : `Save: ${one!.label}, ${one!.told[0]}?`;
  if (same) return `Save: ${and(all.map((a) => a.label))}, ${one!.told.join(", ")}?`;
  return `Save this?\n${all.map((a) => [a.label, ...a.told].join(", ")).join("\n")}`;
}
/** "Alex is Thursday": what they changed while saying yes */
export function changed(before: Result | undefined, now: Result, label: string, today: string): string {
  if (before && now.name && before.name !== now.name) return `${label} is ${now.name}`;
  if (before?.outcome === now.outcome) {
    if (now.visitAt && before.visitAt !== now.visitAt) return `${label} is ${whenAhead(now.visitAt, today)}`;
    if (now.backOn && before.backOn !== now.backOn) return `${label} is ${dayAhead(now.backOn, today)}`;
  }
  return `${label}: ${pieces(now, today).join(", ")}`;
}

const full = new Intl.DateTimeFormat("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });
export const fullDay = (day: string) => full.format(new Date(`${day}T12:00:00Z`));
const sentence = (text: string) => `${upper(text.trim()).replace(/[.!?]?$/, "")}.`;
/** The note as it stands in Kilo: whole days, because it is read weeks later. A closing begins with the founders' reason, which is how the gym app knows it. */
export function noteFor(r: Result): string {
  const day = (word: string) => (r.backOn ? [`${word} ${fullDay(r.backOn)}.`] : []);
  const said = r.said ? [sentence(r.said)] : [];
  const from = r.heardFrom ? [`Heard about us: ${r.heardFrom}.`] : [];
  const name = r.name ? [`Name: ${r.name}.`] : [];
  const visit = r.visitAt ? `Coming ${fullDay(ptDay(r.visitAt))}, ${whenAhead(r.visitAt, ptDay(r.visitAt)).replace(/^\S+ /, "")}.` : "";
  const first: Record<Result["outcome"], string[]> = {
    visit: [visit],
    closed: [`${REASONS[(r.reason ?? "none_given") as keyof typeof REASONS]}.`],
    talked: [],
    no_answer: ["Called, no answer."],
    voicemail: ["Called, left a voicemail."],
    texted: ["Texted."],
    done: ["Done."],
    moved: [],
  };
  return [...first[r.outcome], ...name, ...said, ...from, ...(r.outcome === "talked" ? day("Call back") : day("Try again"))].join(" ");
}
