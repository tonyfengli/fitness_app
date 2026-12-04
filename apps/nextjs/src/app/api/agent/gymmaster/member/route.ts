/**
 * One member's raw GymMaster record for the Chief (read-only, new account, Anaheim)
 * GET /api/agent/gymmaster/member?memberId=12345
 *
 * The profile and every membership as GymMaster holds them, contact details removed.
 * Guard rails live in ~/lib/gymmaster-raw.
 */

import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { readRawMember } from "~/lib/gymmaster-raw";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;

  const memberId = request.nextUrl.searchParams.get("memberId")?.trim() ?? "";
  if (!/^\d+$/.test(memberId)) return NextResponse.json({ error: "memberId must be a member number" }, { status: 400 });
  const meta = { generatedAt: new Date().toISOString(), source: "New GymMaster account, Anaheim members only. Raw record, contact details removed." };

  try {
    const data = await readRawMember(memberId);
    if (!data) return NextResponse.json({ status: "not_found", message: `No Anaheim record numbered ${memberId} in the new GymMaster account.`, _meta: meta });
    return NextResponse.json({ status: "ok", memberId, ...data, _meta: meta });
  } catch (err) {
    console.error("[API /agent/gymmaster/member] Error:", err);
    return NextResponse.json({ error: "Failed to read the member", message: err instanceof Error ? err.message : "Unknown error" }, { status: 500 });
  }
}
