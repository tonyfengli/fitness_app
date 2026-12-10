/**
 * The combined brief for Instinct. GET /api/agent/brief
 *
 * One read-only answer: payments needing attention, at-risk members, leads waiting on us and
 * open team tasks. Names only (~/lib/brief). Served from a saved copy rebuilt every 30 minutes.
 *
 * Access: Instinct's own key ("Authorization: Bearer <INSTINCT_API_KEY>"), good for this route
 * only and limited to 30 calls an hour; or a founder / the gym agent, who may also ask for a
 * live build with ?fresh=1 (the 30-minute job does).
 * Contract agreed with Instinct on Dec 10, 2026: status ok | partial | stale; a missing section
 * means unknown; 401 bad key, 429 with Retry-After, 500 could not build.
 */

import { timingSafeEqual } from "node:crypto";
import { NextRequest, NextResponse } from "next/server";
import { validateFounderAccess } from "~/lib/api-auth";
import { buildBrief } from "~/lib/brief";
import { MAX_AGE_MS, readSaved, writeSaved } from "~/lib/saved-list";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const CALLS_PER_HOUR = 30;
const HOUR_MS = 60 * 60 * 1000;

function hasInstinctKey(request: NextRequest): boolean {
  const expected = process.env.INSTINCT_API_KEY;
  const given = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  if (!expected || expected.length < 32 || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** Seconds to wait when the hour's calls are used up, else null. The log lives beside the saved copies. */
async function overLimit(): Promise<number | null> {
  const now = Date.now();
  const saved = await readSaved("brief-calls");
  const calls = ((saved?.data.calls as number[] | undefined) ?? []).filter((t) => t > now - HOUR_MS);
  if (calls.length >= CALLS_PER_HOUR) return Math.max(1, Math.ceil((calls[0]! + HOUR_MS - now) / 1000));
  await writeSaved("brief-calls", { calls: [...calls, now] }, new Date(now), 0);
  return null;
}

const withAge = (data: Record<string, unknown>, status?: string) => ({
  ...data,
  ...(status ? { status } : {}),
  ageMinutes: Math.round((Date.now() - Date.parse(String(data.builtAt))) / 60000),
});

export async function GET(request: NextRequest) {
  const instinct = hasInstinctKey(request);
  if (instinct) {
    const wait = await overLimit();
    if (wait) return NextResponse.json({ error: "Too many calls this hour" }, { status: 429, headers: { "Retry-After": String(wait) } });
  } else {
    const authError = await validateFounderAccess(request);
    if (authError) return authError;
  }

  // Only a founder or the gym agent may ask for a live build
  const fresh = !instinct && request.nextUrl.searchParams.get("fresh") === "1";
  const saved = await readSaved("brief");
  if (!fresh && saved && Date.now() - saved.builtAt.getTime() < MAX_AGE_MS) return NextResponse.json(withAge(saved.data));

  try {
    const started = Date.now();
    const brief = await buildBrief();
    // Only a complete build replaces the saved copy
    if (brief.status === "ok") await writeSaved("brief", brief, new Date(), Date.now() - started);
    return NextResponse.json(withAge(brief));
  } catch (err) {
    console.error("[API /agent/brief] Error:", (err instanceof Error ? err.message : String(err)).slice(0, 160));
    // The last good copy, marked stale, beats nothing
    if (saved) return NextResponse.json(withAge(saved.data, "stale"));
    return NextResponse.json({ error: "Could not build the brief" }, { status: 500 });
  }
}
