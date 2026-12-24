/**
 * What outside assistants asked, and the hourly limit. One row of retention_list_snapshot
 * ("mcp-calls", beside "brief-calls") keeps the last 500 calls: when, which assistant, which
 * tool, with what. The row is locked while a call is counted, so many at once can't slip past
 * the limit. That takes a real transaction, which `db.transaction` isn't: see separateDb. The full
 * record, answers included, goes to Langfuse (trace.ts).
 */

import { and, eq } from "@acme/db";
import { separateDb } from "@acme/db/client";
import { RetentionListSnapshot } from "@acme/db/schema";

import { getGymBusinessId } from "../business";
import type { SavedList } from "../saved-list";
import type { ToolCall } from "./gym-mcp";

const LIST: SavedList = "mcp-calls";
const KEEP = 500;
const HOUR_MS = 60 * 60 * 1000;

type SavedCall = ToolCall & { at: string };

/** Pure: the calls to keep once this one is added, or the minutes to wait when the hour is full */
export function addCall(calls: SavedCall[], call: ToolCall, callsPerHour: number, now: number): { calls: SavedCall[] } | { wait: number } {
  const lastHour = calls.filter((c) => c.who === call.who && Date.parse(c.at) > now - HOUR_MS);
  const [oldest] = lastHour;
  if (oldest && lastHour.length >= callsPerHour) return { wait: Math.max(1, Math.ceil((Date.parse(oldest.at) + HOUR_MS - now) / 60000)) };
  return { calls: [...calls, { at: new Date(now).toISOString(), ...call }].slice(-KEEP) };
}

export async function recordCall(call: ToolCall, callsPerHour: number): Promise<number | null> {
  const businessId = await getGymBusinessId();
  return separateDb().transaction(async (tx) => {
    const [row] = await tx
      .select({ data: RetentionListSnapshot.data })
      .from(RetentionListSnapshot)
      .where(and(eq(RetentionListSnapshot.businessId, businessId), eq(RetentionListSnapshot.list, LIST)))
      .for("update");
    const next = addCall((row?.data.calls as SavedCall[] | undefined) ?? [], call, callsPerHour, Date.now());
    if ("wait" in next) return next.wait;
    const saved = { data: next, builtAt: new Date(), tookMs: 0 };
    await tx
      .insert(RetentionListSnapshot)
      .values({ businessId, list: LIST, ...saved })
      .onConflictDoUpdate({ target: [RetentionListSnapshot.businessId, RetentionListSnapshot.list], set: saved });
    return null;
  });
}
