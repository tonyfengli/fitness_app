/**
 * A month of the "For Elev8 HQ" report, taken from the numbers the KPI Overview shows:
 * the saved snapshots run through deriveMonths (getDerivedKpi), so a finalized month
 * reads the same here, on the Overview and from the agent routes.
 *
 * The tab used to recount members itself from the report cached in the browser. That
 * count ignored manual losses, manual additions and billing links, so it drifted from
 * the month the founders had approved.
 */

import type { DerivedKpiMonth } from "./kpi-derived";

export interface HqReportMonth {
  monthKey: string; // "2026-11"
  month: number; // 1-12
  year: number;
  status: "draft" | "finalized";
  finalizedAt: string | null;
  openGymRevenue: number;
  ptRevenue: number;
  smallGroupRevenue: number; // Classes
  totalRevenue: number; // all GymMaster payments, net of refunds
  newMembers: number;
  newMembersRevenue: number;
  lostMembers: number; // cancelled + on hold, as the Overview counts them
  totalMembers: number; // the running total
  onHoldCount: number;
  onHoldRevenue: number;
  cancelledCount: number;
  cancelledRevenue: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

export function hqReportMonth({ month, year, status, finalizedAt, derived: d }: DerivedKpiMonth): HqReportMonth {
  const holds = d.filteredLostMembers.filter((m) => m.type === "hold");
  const onHoldRevenue = holds.reduce((sum, m) => sum + m.amount, 0);
  return {
    monthKey: d.monthKey,
    month,
    year,
    status,
    finalizedAt: finalizedAt ? new Date(finalizedAt).toISOString() : null,
    openGymRevenue: round2(d.openGymRevenue ?? 0),
    ptRevenue: round2(d.ptRevenue),
    smallGroupRevenue: round2(d.smallGroupRevenue),
    totalRevenue: round2(d.totalRevenue),
    newMembers: d.filteredNewCount,
    newMembersRevenue: round2(d.filteredNewRevenue),
    lostMembers: d.filteredLostCount,
    totalMembers: d.derivedTotalMembers,
    onHoldCount: holds.length,
    onHoldRevenue: round2(onHoldRevenue),
    cancelledCount: d.filteredLostCount - holds.length,
    cancelledRevenue: round2(d.filteredLostRevenue - onHoldRevenue),
  };
}
