/** The lead record in the database: tables `lead` and `lead_reading`. What the rows mean: packages/db/src/schema/lead.ts. */

import { and, desc, eq, inArray, sql } from "@acme/db";
import { db } from "@acme/db/client";
import { Lead, LeadReading } from "@acme/db/schema";

import type { ListMonth } from "./lists";
import { getGymBusinessId } from "../business";
import { getDerivedKpi } from "../kpi-derived";
import { takeNew } from "../upsert";

export type LeadRow = typeof Lead.$inferSelect;
export type NewLead = Omit<typeof Lead.$inferInsert, "id" | "businessId">;
export type Reading = typeof LeadReading.$inferSelect;
export type NewReading = Omit<typeof LeadReading.$inferInsert, "id" | "businessId" | "readAt">;

const ROWS_AT_ONCE = 500; // a statement takes 65,535 values

export async function savedLeads(): Promise<LeadRow[]> {
  return db.select().from(Lead).where(eq(Lead.businessId, await getGymBusinessId()));
}

/** The last time the hourly job worked them out */
export const lastChecked = (leads: LeadRow[]): Date | null => leads.reduce<Date | null>((last, l) => (!last || l.checkedAt > last ? l.checkedAt : last), null);

export async function saveLeads(rows: NewLead[]): Promise<void> {
  const businessId = await getGymBusinessId();
  for (let i = 0; i < rows.length; i += ROWS_AT_ONCE) {
    const part = rows.slice(i, i + ROWS_AT_ONCE).map((r) => ({ ...r, businessId }));
    const { kiloId: _, businessId: __, ...changing } = part[0]!;
    await db
      .insert(Lead)
      .values(part)
      .onConflictDoUpdate({ target: [Lead.businessId, Lead.kiloId], set: takeNew(Object.keys(changing)) });
  }
}

export async function leaveOut(kiloIds: string[], reason: string, checkedAt: Date): Promise<void> {
  if (!kiloIds.length) return;
  await db
    .update(Lead)
    .set({ leftOut: reason, checkedAt })
    .where(and(eq(Lead.businessId, await getGymBusinessId()), inArray(Lead.kiloId, kiloIds)));
}

/** The newest reading of each lead, by lead id */
export async function latestReadings(): Promise<Map<string, Reading>> {
  const rows = await db
    .selectDistinctOn([LeadReading.leadId])
    .from(LeadReading)
    .where(eq(LeadReading.businessId, await getGymBusinessId()))
    .orderBy(LeadReading.leadId, desc(LeadReading.readAt));
  return new Map(rows.map((r) => [r.leadId, r]));
}

export async function addReadings(rows: NewReading[]): Promise<void> {
  if (!rows.length) return;
  const businessId = await getGymBusinessId();
  await db.insert(LeadReading).values(rows.map((r) => ({ ...r, businessId })));
}

/** The member lists the founders finalized, oldest first: who is on each and who was new, exactly as the KPI Overview shows them */
export async function finalizedLists(): Promise<ListMonth[]> {
  const { months } = await getDerivedKpi();
  return months
    .filter((m) => m.status === "finalized")
    .map(({ year, month, derived: d }) => ({
      month: `${year}-${String(month).padStart(2, "0")}`,
      members: new Set(d.rosterMembers.map((m) => m.memberId)),
      joined: [...d.filteredNewMembers, ...d.manualNew, ...d.linkedAdded.map((l) => ({ memberId: l.memberId, name: l.memberName }))].map(({ memberId, name }) => ({ memberId, name })),
    }));
}

/** The leads whose id starts with this, the way a page names them */
export async function leadsStarting(prefix: string): Promise<LeadRow[]> {
  return db
    .select()
    .from(Lead)
    .where(and(eq(Lead.businessId, await getGymBusinessId()), sql`${Lead.id}::text like ${`${prefix}%`}`));
}
