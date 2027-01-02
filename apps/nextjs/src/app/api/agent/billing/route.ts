/**
 * Billing API for the Chief's billing tool
 * GET /api/agent/billing                       every member's billing position (summary rows)
 * GET /api/agent/billing?memberId=12345        one member, with charge lines, attempts and payments
 * GET /api/agent/billing?name=smith            the same, found by name (several matches: a list to pick from)
 * GET /api/agent/billing?list=upcoming&days=7  members billed in the next N days (default 7)
 * GET /api/agent/billing?list=unusual          next bill is not the plan price
 * GET /api/agent/billing?list=failed           a refused or unsent billing attempt in the last 60 days
 * GET /api/agent/billing?list=owing            members who owe, by the payments rule (~/lib/payments/rules)
 * GET /api/agent/billing?list=not-started      plan starts in the future: cannot book classes yet
 * GET /api/agent/billing?list=incomplete       sign-up started but never finished: never charged
 *
 * New GymMaster account, Anaheim members with a live plan. One member is found without one too, and so is who owes.
 * Logic in ~/lib/member-billing. `owes` is GymMaster's own balance; `unpaid`, `flag` and `counts` are what the Payments tab goes by.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { getWholeRoster } from "~/lib/live-roster";
import { getBilling, type MemberBilling } from "~/lib/member-billing";
import { offNow } from "~/lib/member-list/store";
import { countsIn, flagOf, owesOf } from "~/lib/payments/rules";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const LISTS = ["all", "upcoming", "unusual", "failed", "owing", "not-started", "incomplete"] as const;
type List = (typeof LISTS)[number];

function addDays(date: string, days: number) {
  const d = new Date(date + "T12:00:00Z");
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** With where they stand by the payments rule */
type Standing = MemberBilling & { unpaid: number; flag: ReturnType<typeof flagOf>; counts: boolean };

/** Summary row: the detail arrays are left to the one-member view */
const summary = (m: Standing) => ({
  memberId: m.memberId,
  name: m.name,
  plans: m.plans,
  canBookToday: m.canBookToday,
  signupIncomplete: m.signupIncomplete,
  owes: m.owes,
  unpaid: m.unpaid,
  flag: m.flag,
  counts: m.counts,
  hold: m.hold,
  nextBills: m.nextBills,
  unpaidCharges: m.unpaidCharges,
  failedAttempts: m.failedAttempts,
  lastPayment: m.lastPayment,
  flags: m.flags,
});

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const params = request.nextUrl.searchParams;
  const memberId = params.get("memberId")?.trim();
  const name = params.get("name")?.trim().toLowerCase();
  const list = (params.get("list") ?? "all") as List;
  const days = Math.min(Math.max(parseInt(params.get("days") ?? "7", 10) || 7, 1), 60);
  if (!LISTS.includes(list)) return NextResponse.json({ error: `list must be one of: ${LISTS.join(", ")}` }, { status: 400 });

  try {
    const [{ today, members: withPlan, others }, roster, off] = await Promise.all([getBilling(), getWholeRoster(), offNow()]);
    const counted = roster ? countsIn(roster, off) : new Set<string>();
    const standing = (m: MemberBilling): Standing => {
      const [counts, owes] = [counted.has(m.memberId), owesOf(m, today)];
      return { ...m, unpaid: owes?.total ?? 0, flag: flagOf({ counts, owes, hold: m.hold, plans: m.plans }, today), counts };
    };
    const members = withPlan.map(standing);
    const meta = {
      generatedAt: new Date().toISOString(),
      today,
      source: "New GymMaster account, Anaheim members with a live plan. The old account is not read.",
      nextBillRule: "Net of the charges already posted for the next payment date; the plan price when none are posted yet.",
    };

    if (memberId || name) {
      const isAsked = (m: MemberBilling) => (memberId ? m.memberId === memberId : m.name.toLowerCase().includes(name!));
      const found = [...withPlan, ...others].filter(isAsked).map(standing);
      if (!found.length)
        return NextResponse.json({
          status: "not_found",
          message: "Nobody from Anaheim with a live plan or a bill in the new GymMaster account matches.",
          _meta: meta,
        });
      if (found.length > 1)
        return NextResponse.json({ status: "several", matches: found.map((m) => ({ memberId: m.memberId, name: m.name })), _meta: meta });
      return NextResponse.json({ status: "ok", member: found[0], _meta: meta });
    }

    const until = addDays(today, days);
    const pick: Record<List, (m: Standing) => boolean> = {
      all: () => true,
      upcoming: (m) => m.nextBills.some((b) => b.date >= today && b.date <= until),
      unusual: (m) => m.nextBills.some((b) => b.differsFromPlan),
      failed: (m) => m.failedAttempts.length > 0,
      owing: (m) => m.flag === "owes",
      "not-started": (m) => !m.canBookToday,
      incomplete: (m) => m.plans.some((p) => !p.signupCompleted),
    };
    // Whose plan has ended since the month was finalized can still owe its last bill
    const rows = [...members, ...(list === "owing" ? others.map(standing) : [])].filter(pick[list]);
    return NextResponse.json({
      status: "ok",
      list,
      ...(list === "upcoming" ? { days, until } : {}),
      total: members.length,
      count: rows.length,
      members: rows.map(summary),
      _meta: meta,
    });
  } catch (err) {
    console.error("[API /agent/billing] Error:", err);
    return NextResponse.json(
      { error: "Failed to load billing", message: err instanceof Error ? err.message : "Unknown error" },
      { status: 500 }
    );
  }
}
