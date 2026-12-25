/** The shift thread in the database: tables sales_shift and sales_shift_item (packages/db/src/schema/sales.ts). */

import { and, asc, desc, eq, gte, isNotNull, sql } from "@acme/db";
import { db, separateDb } from "@acme/db/client";
import { SalesShift, SalesShiftItem } from "@acme/db/schema";

import type { HalfDay } from "../sales-process/half-days";
import type { Past } from "./memory";
import type { State } from "./talk";
import type { Item, Shift } from "./types";
import { getGymBusinessId } from "../business";
import { addDays } from "../kilo-leads-core";
import { PRACTICE_MS } from "./times";
import { keyOf } from "./types";

const REMEMBERED_DAYS = 90;

type Row = typeof SalesShift.$inferSelect;
type ItemRow = typeof SalesShiftItem.$inferSelect;
const ms = (d: Date | null) => d?.getTime() ?? null;
const date = (n: number | null) => (n === null ? null : new Date(n));

const shiftOf = (r: Row): Shift => ({
  id: r.id,
  day: r.day,
  half: r.half as Shift["half"],
  practice: r.practice,
  clockAt: ms(r.clockAt),
  heardAt: ms(r.heardAt),
  busyUntil: ms(r.busyUntil),
  texts: r.texts as unknown as Shift["texts"],
  draft: r.draft as Shift["draft"],
  met: r.met,
  closedAt: ms(r.closedAt),
});
const itemOf = (r: ItemRow): Item => ({
  kind: r.kind as Item["kind"],
  ref: r.ref,
  name: r.name,
  label: r.label,
  why: r.why,
  cantWait: r.cantWait,
  place: r.place,
  status: r.status as Item["status"],
  shownAt: ms(r.shownAt),
  outcome: r.outcome as Item["outcome"],
  said: r.said,
  backOn: r.backOn,
  visitAt: ms(r.visitAt),
  savedTo: r.savedTo,
  doneAt: ms(r.doneAt),
  about: r.about,
});
const shiftRow = (s: Omit<Shift, "id">) => ({
  day: s.day,
  half: s.half,
  practice: s.practice,
  clockAt: date(s.clockAt),
  heardAt: date(s.heardAt),
  busyUntil: date(s.busyUntil),
  texts: s.texts as unknown as Row["texts"],
  draft: s.draft as Row["draft"],
  met: s.met,
  closedAt: date(s.closedAt),
  updatedAt: new Date(),
});
/** Names and reasons come from other systems: one that is too long is cut, and never stops a shift */
const itemRow = (i: Item) => ({
  kind: i.kind,
  ref: i.ref,
  name: i.name.slice(0, 200),
  label: i.label.slice(0, 200),
  why: i.why.slice(0, 160),
  cantWait: i.cantWait,
  place: i.place,
  status: i.status,
  shownAt: date(i.shownAt),
  outcome: i.outcome,
  said: i.said?.slice(0, 300) ?? null,
  backOn: i.backOn,
  visitAt: date(i.visitAt),
  savedTo: i.savedTo,
  doneAt: date(i.doneAt),
  about: i.about as ItemRow["about"],
});

type Reader = Pick<typeof db, "select">;
async function whole(from: Reader, row: Row): Promise<State> {
  const items = await from.select().from(SalesShiftItem).where(eq(SalesShiftItem.shiftId, row.id)).orderBy(asc(SalesShiftItem.place));
  return { shift: shiftOf(row), items: items.map(itemOf) };
}

export async function shiftOn({ day, half }: HalfDay): Promise<State | null> {
  const [row] = await db
    .select()
    .from(SalesShift)
    .where(and(eq(SalesShift.businessId, await getGymBusinessId()), eq(SalesShift.day, day), eq(SalesShift.half, half), eq(SalesShift.practice, false)));
  return row ? whole(db, row) : null;
}

/** The practice that is on. One that nobody touched for hours is over. */
export async function practiceOn(): Promise<State | null> {
  const [row] = await db
    .select()
    .from(SalesShift)
    .where(and(eq(SalesShift.businessId, await getGymBusinessId()), eq(SalesShift.practice, true), isNotNull(SalesShift.clockAt), gte(SalesShift.updatedAt, new Date(Date.now() - PRACTICE_MS))))
    .orderBy(desc(SalesShift.updatedAt))
    .limit(1);
  return row ? whole(db, row) : null;
}

/** A new shift with everyone on it. When somebody else started the same one a moment ago, that one stands. A practice starts over: only a practice is ever taken away. */
export async function startShift(shift: Omit<Shift, "id">, items: Item[]): Promise<State> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    const same = and(eq(SalesShift.businessId, businessId), eq(SalesShift.day, shift.day), eq(SalesShift.half, shift.half), eq(SalesShift.practice, shift.practice));
    if (shift.practice) {
      await tx.update(SalesShift).set({ clockAt: null }).where(and(eq(SalesShift.businessId, businessId), eq(SalesShift.practice, true)));
      await tx.delete(SalesShift).where(and(same, eq(SalesShift.practice, true)));
    }
    const [row] = await tx.insert(SalesShift).values({ businessId, ...shiftRow(shift) }).onConflictDoNothing().returning();
    if (!row) {
      const [there] = await tx.select().from(SalesShift).where(same);
      return whole(tx, there!);
    }
    if (items.length) await tx.insert(SalesShiftItem).values(items.map((i) => ({ businessId, shiftId: row.id, ...itemRow(i) })));
    return { shift: shiftOf(row), items };
  });
}

/**
 * Change a shift: read it, work out what comes next, write what is different. Two at the same moment go one after
 * the other, so nothing is sent or saved twice. `next` only calculates; whatever has to be looked up is looked up before.
 */
export async function changeShift<T>(id: string, next: (now: State) => { state: State; result: T }): Promise<T> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    const [row] = await tx.select().from(SalesShift).where(eq(SalesShift.id, id)).for("update");
    if (!row) throw new Error("the shift is gone");
    const before = await whole(tx, row);
    const { state, result } = next(before);
    if (JSON.stringify(state.shift) !== JSON.stringify(before.shift)) await tx.update(SalesShift).set(shiftRow(state.shift)).where(eq(SalesShift.id, id));
    const was = new Map(before.items.map((i) => [keyOf(i), JSON.stringify(i)]));
    for (const i of state.items) {
      if (was.get(keyOf(i)) === JSON.stringify(i)) continue;
      const row = itemRow(i);
      await tx
        .insert(SalesShiftItem)
        .values({ businessId, shiftId: id, ...row })
        .onConflictDoUpdate({ target: [SalesShiftItem.shiftId, SalesShiftItem.kind, SalesShiftItem.ref], set: row });
    }
    return result;
  });
}

/** The shifts of the last months, for who isn't to be called yet. For a practice: the other practice shifts of that day, so a morning can be handed over to its afternoon. */
export async function pastShifts(today: HalfDay, practice: boolean): Promise<Past[]> {
  const rows = await db
    .select()
    .from(SalesShift)
    .innerJoin(SalesShiftItem, eq(SalesShiftItem.shiftId, SalesShift.id))
    .where(
      and(
        eq(SalesShift.businessId, await getGymBusinessId()),
        eq(SalesShift.practice, practice),
        practice ? eq(SalesShift.day, today.day) : gte(SalesShift.day, addDays(today.day, -REMEMBERED_DAYS)),
        sql`${SalesShiftItem.status} not in ('pile', 'open')`,
      ),
    );
  const shifts = new Map<string, Past>();
  for (const { sales_shift: s, sales_shift_item: i } of rows) {
    const past = shifts.get(s.id) ?? { day: s.day, half: s.half as HalfDay["half"], items: [] };
    past.items.push(itemOf(i));
    shifts.set(s.id, past);
  }
  return [...shifts.values()];
}
