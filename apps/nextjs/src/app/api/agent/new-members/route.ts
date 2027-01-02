/**
 * New Members API for OpenClaw Retention Specialist
 * GET /api/agent/new-members
 *
 * The onboarding queue: everyone who became a new member on or after
 * ONBOARDING_START, until someone marks them onboarded. Finalizing a KPI month
 * doesn't remove anyone; it only moves them from the "not finalized yet" rule to
 * the finalized KPI new-member lists.
 *
 * New since ONBOARDING_START =
 * - in a finalized KPI month's new members (minus "exclude from new"), or
 * - not finalized yet: on the live member list since then, by signing up or paying
 *   (lib/live-roster.ts), also for a plan that starts later.
 * Whoever came off the member list since isn't in it.
 *
 * Members marked onboarded (retention_event "onboarded") drop off after 14 days;
 * until then they come back with onboardedOn set, so the tab can offer Undo.
 */

import { NextRequest, NextResponse } from "next/server";
import { eq } from "@acme/db";
import { db } from "@acme/db/client";
import { KpiMemberOverride, KpiMonthlySnapshot, RetentionEvent } from "@acme/db/schema";
import { validateFounderAccess } from "~/lib/api-auth";
import { getLiveRoster } from "~/lib/live-roster";
import { getPlanPrices } from "~/lib/plan-price";
import { fetchGymMasterReport } from "~/lib/gymmaster-report";
import { getMemberPhone } from "~/lib/gymmaster-member";

export const dynamic = "force-dynamic";

const FUTURE_START_DAYS = 90; // how far ahead to look for memberships that haven't started
const ONBOARDING_START = "2026-10-01"; // the queue starts here; nobody new before this date shows
const RECENTLY_ONBOARDED_DAYS = 14; // marked-onboarded members stay visible (with Undo) this long

type ReportRow = Record<string, string | number | null>;

interface NewMember {
  memberId: string;
  name: string;
  membershipType: string | null;
  membershipFee: number;
  memberSince: string; // membership start date, else first payment date since the queue start
  daysSinceJoin: number; // 0 for memberships that haven't started
  signedUp: string; // first payment since the queue start, else membership start: when onboarding starts
  daysSinceSignup: number;
  planPrice: string | null; // GymMaster plan price as one monthly number, e.g. "$120/mo" for $60 every 14 days
  phone: string | null;
  onboardedOn: string | null; // date marked onboarded, within the last 14 days
}

const iso = (d: Date) => d.toISOString().slice(0, 10);
const money = (v: unknown) => parseFloat(String(v ?? "").replace(/[^0-9.-]/g, "")) || 0;

function parseGymMasterDate(s: unknown): string {
  const d = new Date(String(s ?? ""));
  return isNaN(d.getTime()) ? "" : iso(d);
}

const fetchReport = (reportId: number, startDate: string, endDate: string) =>
  fetchGymMasterReport(reportId, startDate, endDate) as unknown as Promise<ReportRow[]>;

const fetchMemberPhone = getMemberPhone;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  try {
    // 1. Who is on the member list, and who of them since the latest finalized KPI month
    const roster = await getLiveRoster();
    if (!roster) {
      return NextResponse.json({
        status: "no_data",
        message: "No finalized KPI snapshot found. Please finalize a month first.",
        newMembers: [],
      });
    }
    const joined = new Map(roster.joined.map(m => [m.memberId, m.name]));

    const now = new Date();
    const today = iso(now);
    const lookahead = new Date(now);
    lookahead.setDate(lookahead.getDate() + FUTURE_START_DAYS);

    // 2. Payments since the queue start; current members incl. future starts
    const startYear = Number(ONBOARDING_START.slice(0, 4));
    const startMonth = Number(ONBOARDING_START.slice(5, 7));
    const [paymentsSinceStart, currentMembers, finalizedSnapshots, newOverrides, onboardedEvents] = await Promise.all([
      fetchReport(103, ONBOARDING_START, today),
      fetchReport(1, ONBOARDING_START, iso(lookahead)),
      db.select().from(KpiMonthlySnapshot).where(eq(KpiMonthlySnapshot.status, "finalized")),
      db.select().from(KpiMemberOverride).where(eq(KpiMemberOverride.overrideType, "exclude_from_new")),
      // Fails (and is treated as none) until the "onboarded" event type exists in the database
      db
        .select({ memberId: RetentionEvent.memberId, eventDate: RetentionEvent.eventDate })
        .from(RetentionEvent)
        .where(eq(RetentionEvent.eventType, "onboarded"))
        .catch((err) => {
          console.error("[API /agent/new-members] Could not read onboarded events:", err);
          return [];
        }),
    ]);

    // Finalized months since the queue start: their KPI new members (minus excludes) stay in the queue
    const finalizedNewIds = new Set<string>();
    for (const snap of finalizedSnapshots) {
      if (snap.year < startYear || (snap.year === startYear && snap.month < startMonth)) continue;
      const exclude = new Set(
        newOverrides.filter(o => o.month === snap.month && o.year === snap.year).map(o => o.memberId)
      );
      for (const m of snap.data.newMembers || []) if (!exclude.has(m.memberId)) finalizedNewIds.add(m.memberId);
    }

    // Latest onboarded date per member
    const onboardedOn = new Map<string, string>();
    for (const e of onboardedEvents) {
      const date = String(e.eventDate);
      if (!onboardedOn.has(e.memberId) || date > onboardedOn.get(e.memberId)!) onboardedOn.set(e.memberId, date);
    }
    const recentCutoff = iso(new Date(now.getTime() - RECENTLY_ONBOARDED_DAYS * 864e5));

    const currentById = new Map(currentMembers.map(row => [String(row["Member ID"] ?? ""), row]));

    // 3. Each one's first payment since the queue start
    const firstPayment = new Map<string, { date: string; name: string }>();
    for (const p of paymentsSinceStart) {
      const memberId = String(p["Member ID"] ?? "");
      const date = parseGymMasterDate(p["Payment Date"]);
      if (!memberId || !date || money(p["Payment Amount"]) <= 0) continue;
      const seen = firstPayment.get(memberId);
      if (!seen || date < seen.date) firstPayment.set(memberId, { date, name: String(p["Name"] ?? p["Member Name"] ?? "") });
    }

    // 4. Not finalized yet plus finalized since the queue start; off the member list or onboarded long ago drop off
    const ids = [...new Set([...joined.keys(), ...[...finalizedNewIds].filter(id => !roster.off.has(id))])]
      .filter(id => !onboardedOn.has(id) || onboardedOn.get(id)! >= recentCutoff);
    const planPrices = await getPlanPrices(ids);
    const newMembers: NewMember[] = await Promise.all(
      ids.map(async (memberId) => {
        const row = currentById.get(memberId);
        const startDate = parseGymMasterDate(row?._memberSince || row?.["Membership Start Date"]);
        const memberSince = startDate || firstPayment.get(memberId)?.date || today;
        const daysSince = (date: string) => Math.max(0, Math.round((Date.parse(today) - Date.parse(date)) / 864e5));
        const signedUp = firstPayment.get(memberId)?.date || (startDate && startDate <= today ? startDate : today);
        let phone = row?.["Member Cell"] || null;
        if (!phone) phone = await fetchMemberPhone(memberId).catch(() => null);
        const planPrice = planPrices.get(memberId) ?? null;
        return {
          memberId,
          name: String(row?.["Member Name"] || row?.["Name"] || firstPayment.get(memberId)?.name || joined.get(memberId) || `Member ${memberId}`),
          membershipType: row?.["Membership Type Name"] ? String(row["Membership Type Name"]) : null,
          membershipFee: money(row?.["Membership Fee"]),
          memberSince,
          daysSinceJoin: daysSince(memberSince),
          signedUp,
          daysSinceSignup: daysSince(signedUp),
          planPrice,
          phone: phone ? String(phone) : null,
          onboardedOn: onboardedOn.get(memberId) ?? null,
        };
      })
    );

    // Most recent first
    newMembers.sort((a, b) => b.memberSince.localeCompare(a.memberSince) || a.name.localeCompare(b.name));

    return NextResponse.json({
      status: "live",
      since: ONBOARDING_START,
      totalNewMembers: newMembers.length,
      newMembers,
      _meta: {
        generatedAt: new Date().toISOString(),
        dataSource: "gymmaster",
        snapshotMonth: roster.month,
        snapshotYear: roster.year,
      },
    });
  } catch (error) {
    console.error("[API /agent/new-members] Error:", error);
    const message = error instanceof Error ? error.message : "Unknown error";

    return NextResponse.json(
      { error: `Failed to fetch new members: ${message}` },
      { status: 500 }
    );
  }
}
