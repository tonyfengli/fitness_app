/** For the tests: made-up people on a made-up Monday, a store in memory, and the three tools through the real door, as Grok asks them */

import type { KiloMessage } from "../kilo-leads-core";
import type { LeadRow } from "../lead-record/store";
import type { Read } from "../mcp/look-ups/read";
import type { HalfDay } from "../sales-process/half-days";
import type { ListPicture } from "./picture";
import type { State } from "./talk";
import type { Save, Store } from "./thread";
import type { Item, Shift } from "./types";
import type { ShiftThread } from "../mcp/changes/shift";
import { shiftTools } from "../mcp/changes/shift";
import { FOUNDERS, testDoor } from "../mcp/changes/test-door";
import { at, lead, them, visit } from "../sales-process/test-leads";
import { checklist } from "./checklist";
import { oldDay, rightNow } from "./sources";
import { listPicture } from "./thread";

export const MONDAY = "2026-12-14";
/** The real day the practice is played on */
export const TODAY = "2026-12-25";

const copy = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
export function memoryStore(): Store & { shifts: State[] } {
  const shifts: State[] = [];
  const same = (s: Shift, h: HalfDay, practice: boolean) => s.day === h.day && s.half === h.half && s.practice === practice;
  return {
    shifts,
    shiftOn: (h) => Promise.resolve(copy(shifts.find((s) => same(s.shift, h, false)) ?? null)),
    practiceOn: () => Promise.resolve(copy(shifts.find((s) => s.shift.practice && s.shift.clockAt !== null) ?? null)),
    startShift: (shift: Omit<Shift, "id">, items: Item[]) => {
      const there = shifts.findIndex((s) => same(s.shift, shift, shift.practice));
      if (shift.practice) {
        for (const s of shifts) if (s.shift.practice) s.shift.clockAt = null;
        if (there >= 0) shifts.splice(there, 1);
      } else if (there >= 0) return Promise.resolve(copy(shifts[there]!));
      const state = { shift: { ...shift, id: `s${shifts.length + 1}` }, items };
      shifts.push(copy(state));
      return Promise.resolve(copy(state));
    },
    changeShift: (id, next) => {
      const i = shifts.findIndex((s) => s.shift.id === id);
      const { state, result } = next(copy(shifts[i]!));
      shifts[i] = copy(state);
      return Promise.resolve(result);
    },
    pastShifts: (today, practice) => Promise.resolve(copy(shifts.filter((s) => s.shift.practice === practice && (!practice || s.shift.day === today.day)).map((s) => ({ day: s.shift.day, half: s.shift.half, items: s.items.filter((x) => x.status !== "pile") })))),
  };
}

export const said = (when: string, body: string): KiloMessage => ({ id: `m${when}`, dateAdded: at(when), direction: "inbound", messageType: "TYPE_SMS", body });
/** A call of ours; `seconds` 0: nobody picked up */
export const rang = (when: string, seconds: number): KiloMessage => ({ id: `c${when}`, dateAdded: at(when), direction: "outbound", messageType: "TYPE_CALL", userId: "u1", source: "app", status: seconds ? "completed" : "no-answer", meta: { call: { duration: seconds, status: seconds ? "completed" : "no-answer" } } });

const DAY_1 = "Day 1 · New Lead · Call Needed";
export const DANA = lead("12-14 07:30", { name: "Dana Sample", wants: "classes", card: DAY_1 });
export const ROBIN = lead("12-05 10:00", { name: "Robin Example", card: "Needs Human Today", touches: [them("12-13 20:00")], log: { broughtUp: { price: at("12-13 20:00") } } });
export const SAM = lead("12-10 10:00", { name: "Sam Placeholder", card: "Showed", touches: [them("12-10 10:05", "text", { asks: "no" })], visits: [visit("12-12 10:00", "came", { bookedAt: at("12-10 11:00") })] });
export const MORGAN = lead("12-14 11:27", { name: "Morgan Madeup", wants: "open_gym", card: DAY_1 });

const quiet = (memberId: string, name: string, daysGone: number, returnRate: number) => ({ memberId, name, daysGone, returnRate, monthlyRevenue: 148, lastClass: null, phone: "7145550100", membershipType: "Unlimited", planPrice: "$148/mo" });
const declined = { memberId: "101", name: "Casey Sample", needsAttention: ["declined"], onHold: false, ledger: [{ month: "2026-12", charges: [], failed: [{ date: "2026-12-10", amount: 148, reason: "card declined", recovered: false }] }], owed: 0, cardStatus: "ok", billingGaps: [], plan: "Unlimited", price: "$148", planPrice: "$148/mo", nextCharge: "Jan 1", paidBy: null, phone: "7145550101" };
export const MEMBERS: Record<string, unknown> = {
  payments: { members: [declined] },
  "at-risk": { atRiskMembers: [quiet("103", "Alex Example", 12, 0.4), quiet("102", "Jordan Example", 16, 0.6)] },
  "new-members": { newMembers: [{ memberId: "104", name: "Riley Example", signedUp: "2026-12-21", onboardedOn: null, membershipType: "Unlimited", phone: null }] },
};
export const MATS = { id: "11111111-1111-4111-8111-111111111111", title: "Order the new mats", dueAt: new Date(at("12-24 09:00")), hardDeadline: false };

/** Who is still to do, from the top of the list to the bottom: "DAY 1", then "Dana | New today, wants classes | Call" for everybody, or "DAY 2: nobody" */
function listOf({ shift, items }: State): string[] {
  const row = ({ label, why, about }: Item) => [label, about.fact ?? why, about.act].filter(Boolean).join(" | ");
  let part = "";
  return checklist(items, shift.day).flatMap((line) => {
    if ("item" in line) {
      const title = line.group === "tasks" ? "OWN TASKS" : "MEMBERS";
      const begins = part !== title;
      part = title;
      return line.box === "open" ? [...(begins ? [title] : []), row(line.item)] : [];
    }
    const left = line.leads.filter((l) => !l.done);
    return left.length ? [line.title.toUpperCase(), ...left.map((l) => row(l.item))] : [`${line.title.toUpperCase()}: ${line.leads.length ? "all done" : line.passedOn ? "handed over" : "nobody"}`];
  });
}
/** The picture in words: "[x] Day 1, all done: (Dana)", "[ ] Day 3, 1 left: (Kim), Sam", "[ ] Casey, Card declined, $148: Call" */
export function linesOf(p: ListPicture | null): string[] {
  if (!p) return [];
  const box = { open: "[ ]", done: "[x]", none: "[-]" };
  return [
    `${p.day} ${p.when}: ${p.left}`,
    ...p.parts.flatMap(({ title, lines }) => [
      ...(title ? [title.toUpperCase()] : []),
      ...lines.map((l) => `${box[l.box]} ${"names" in l ? `${l.title}, ${l.says}${l.names.length ? `: ${l.names.map((n) => (n.done ? `(${n.name})` : n.name)).join(", ")}` : ""}` : `${l.name}, ${l.fact}${l.button ? `: ${l.button}` : ""}`}`),
    ]),
    ...(p.coming ? [p.coming] : []),
  ];
}

type Columns<T> = Partial<Record<"day1" | "day2" | "day3" | "human", T>>;
const DAYS = [["Day 1", "day1"], ["Day 2", "day2"], ["Day 3", "day3"]] as const;
const HUMAN = ["Needs human today", "human"] as const;
/** The whole list as `list()` has it. Whoever isn't given stands there as nobody; `between` are the visits, members and own tasks, with their titles. */
export function board(has: Columns<string[] | string>, between: string[] = []): string[] {
  const column = ([title, key]: readonly [string, keyof typeof has]) => (Array.isArray(has[key]) ? [title.toUpperCase(), ...has[key]] : [`${title.toUpperCase()}: ${has[key] ?? "nobody"}`]);
  return [...DAYS.flatMap(column), ...between, ...column(HUMAN)];
}
/** The checklist as it is sent: "Monday: 3 to do", and a line for each. `between` without their boxes, all still to do. */
export function checks(head: string, has: Columns<string>, between: string[] = []): string {
  const column = ([title, key]: readonly [string, keyof typeof has]) => (has[key]?.startsWith("✅") ? `✅ ${title}: ${has[key].slice(2)}` : `${has[key] ? "🔲" : "➖"} ${title}: ${has[key] ?? "nobody"}`);
  return [head, "", ...DAYS.map(column), ...between.map((l) => `🔲 ${l}`), column(HUMAN)].join("\n");
}

interface Given {
  leads?: LeadRow[];
  phones?: Record<string, string>;
  messages?: Record<string, KiloMessage[]>;
  members?: Record<string, unknown>;
  tasks?: (typeof MATS)[];
  save?: Save;
  /** Real shifts are switched on, and this is the time: "12-14 08:50" */
  live?: string;
}
export function play(given: Given = {}) {
  const { leads = [DANA, ROBIN, SAM, MORGAN], messages = {}, members = MEMBERS, tasks = [MATS] } = given;
  const store = memoryStore();
  let now = Date.parse(at(given.live ?? "12-25 14:00"));
  const here = (since = 0) => leads.filter((l) => l.cameInAt.getTime() > since && l.cameInAt.getTime() <= now);
  const reads = {
    savedLeads: () => Promise.resolve(leads),
    messagesOf: (id: string, since = 0) => Promise.resolve((messages[id] ?? []).filter((m) => Date.parse(m.dateAdded) >= since && Date.parse(m.dateAdded) <= now)),
    read: ((page: string) => (members[page] ? Promise.resolve(members[page]) : Promise.reject(new Error(`${page} is down`)))) as Read,
    phoneOf: (kiloId: string) => (given.phones?.[kiloId] ? Promise.resolve(given.phones[kiloId]) : Promise.reject(new Error("Kilo is down"))),
    openTasksFor: (() => Promise.resolve(tasks)) as never,
  };
  const real: string[] = [];
  const gym = {
      store,
      practice: oldDay(reads, () => TODAY),
      live: given.live ? rightNow({ ...reads, everyoneNow: () => Promise.resolve({ leads: here() }), newContacts: (since) => Promise.resolve(here(since)) }) : null,
      now: () => now,
      founders: () => Promise.resolve(FOUNDERS),
      saves: () => given.save ?? ((item, _, shift) => (real.push(`${shift.half}: ${item.name}`), Promise.resolve({ to: "kilo" }))),
  } satisfies ShiftThread;
  const door = testDoor(shiftTools(gym));
  /** What is to be sent, and the code when it waits for a yes */
  const read = (text: string) => ({
    texts: text.split("--- For you.")[0]!.split("SEND THIS, word for word, as one message:\n").slice(1).map((t) => t.trim()),
    code: /code = (\w+)/.exec(text)?.[1],
    text,
  });
  const tool = async (name: string, args: Record<string, unknown>) => {
    const { text, isError, pictures } = await door.ask(name, args);
    return { ...read(text), isError, pictures: pictures.length };
  };
  return {
    store,
    /** Everything that went anywhere but into the practice */
    real,
    door,
    /** A real day goes on */
    at: (when: string) => void (now = Date.parse(at(when))),
    /** What a routine gets when it looks */
    routine: async () => (JSON.parse((await tool("shift", { format: "json" })).text) as { texts: { id: string; to: string; text: string }[] }).texts,
    start: (half: "morning" | "afternoon" = "morning", day = MONDAY) => tool("shift_practice", { action: "start", day, half }),
    clock: (time: string) => tool("shift_practice", { action: "clock", time }),
    stop: () => tool("shift_practice", { action: "stop" }),
    look: (args: Record<string, unknown>) => tool("shift", args),
    tell: (args: Record<string, unknown>) => tool("shift_save", args),
    /** "yes" */
    yes: (code?: string, results?: unknown[]) => tool("shift_save", { code, ...(results && { results }) }),
    /** Who is still to do, from top to bottom, with what happened last */
    list: () => listOf(store.shifts.at(-1)!),
    /** The list as it is drawn, in words */
    picture: async () => linesOf((await listPicture(gym, "tony")) ?? null),
    leads,
    item: (label: string) => store.shifts.at(-1)!.items.find((i) => i.label === label)!,
  };
}
