/**
 * Saved copies of the Retention lists (table retention_list_snapshot).
 *
 * A list route answers from its saved copy when one is fresh enough, so the page opens
 * instantly; otherwise it builds the list live (GymMaster, Stripe) and saves the result.
 * `?fresh=1` always builds live: the page's Refresh button and the 30-minute job
 * (/api/cron/retention-lists) use it. A request with any other parameter is never saved or
 * served from the copy, because the copy is the default view only. A list can also say itself
 * that its copy is outdated (`isOutdated`).
 *
 * Every database step is allowed to fail: the list is then built live, as before.
 */

import { and, eq } from "@acme/db";
import { db } from "@acme/db/client";
import { RetentionListSnapshot } from "@acme/db/schema";
import { NextRequest, NextResponse } from "next/server";

import { getGymBusinessId } from "./business";

// "brief" is the combined answer for outside readers (~/lib/brief); "brief-calls" is its call log;
// "mcp-calls" is what outside assistants asked (~/lib/mcp/calls)
export type SavedList = "payments" | "at-risk" | "frequency-alerts" | "brief" | "brief-calls" | "mcp-calls";

/** Older than this (the job stops overnight), a request builds the list live instead */
export const MAX_AGE_MS = 2 * 60 * 60 * 1000;
/** A copy an earlier version of the app saved in another shape is no copy: the list is built live, and saved in the new one */
const IN_SHAPE: Partial<Record<SavedList, (data: Record<string, unknown>) => boolean>> = {
  payments: ({ members }) => Array.isArray(members) && members.every((m: object) => "section" in m),
};
/** Only a complete build is kept: a partial one (GymMaster down) never replaces a good copy */
const GOOD_STATUS = new Set(["ok", "live"]);

// Short on purpose: a failed save's full message would put the whole list in the logs
const why = (err: unknown) => (err instanceof Error ? err.message : String(err)).slice(0, 120);

export async function readSaved(list: SavedList) {
  try {
    const businessId = await getGymBusinessId();
    const [row] = await db
      .select()
      .from(RetentionListSnapshot)
      .where(and(eq(RetentionListSnapshot.businessId, businessId), eq(RetentionListSnapshot.list, list)))
      .limit(1);
    return row && (IN_SHAPE[list]?.(row.data as Record<string, unknown>) ?? true) ? row : null;
  } catch (err) {
    console.warn(`[saved-list] could not read ${list}:`, why(err));
    return null;
  }
}

export async function writeSaved(list: SavedList, data: Record<string, unknown>, builtAt: Date, tookMs: number) {
  try {
    const businessId = await getGymBusinessId();
    await db
      .insert(RetentionListSnapshot)
      .values({ businessId, list, data, builtAt, tookMs })
      .onConflictDoUpdate({ target: [RetentionListSnapshot.businessId, RetentionListSnapshot.list], set: { data, builtAt, tookMs } });
    return true;
  } catch (err) {
    console.warn(`[saved-list] could not save ${list}:`, why(err));
    return false;
  }
}

const stamp = (builtAt: Date, source: "saved" | "live") => ({
  builtAt: builtAt.toISOString(),
  ageMinutes: Math.round((Date.now() - builtAt.getTime()) / 60000),
  source,
});

export async function savedOrLive(request: NextRequest, list: SavedList, live: () => Promise<NextResponse>, isOutdated?: (saved: { data: Record<string, unknown> }) => Promise<boolean>): Promise<NextResponse> {
  const params = request.nextUrl.searchParams;
  const fresh = params.get("fresh") === "1";
  const plain = [...params.keys()].every((k) => k === "fresh");

  if (plain && !fresh) {
    const saved = await readSaved(list);
    if (saved && Date.now() - saved.builtAt.getTime() < MAX_AGE_MS && !(await isOutdated?.(saved))) {
      return NextResponse.json({ ...saved.data, _saved: stamp(saved.builtAt, "saved") });
    }
  }

  const started = Date.now();
  const res = await live();
  if (!plain || res.status !== 200) return res;
  const body = (await res.json()) as Record<string, unknown>;
  const builtAt = new Date();
  if (GOOD_STATUS.has(String(body.status))) await writeSaved(list, body, builtAt, Date.now() - started);
  return NextResponse.json({ ...body, _saved: stamp(builtAt, "live") });
}
