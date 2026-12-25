/**
 * What changed about the members, the leads and the payments between two days, for Grok's what_changed.
 * Read-only; logic in ~/lib/daily-record, the record itself is kept by /api/cron/history.
 * GET /api/agent/what-changed[?from=YYYY-MM-DD][&to=YYYY-MM-DD]   the last seven days when none are given
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { validateFounderAccess } from "~/lib/api-auth";
import { askedDays, whatChanged } from "~/lib/daily-record/what-changed";
import { shortError } from "~/lib/error-text";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  const day = (name: string) => request.nextUrl.searchParams.get(name)?.trim() ?? undefined;
  const [from, to] = [day("from"), day("to")];
  if ([from, to].some((d) => d && !/^\d{4}-\d{2}-\d{2}$/.test(d))) return NextResponse.json({ error: "from and to are days like 2026-12-24" }, { status: 400 });
  const now = new Date();
  const asked = askedDays(from, to, now);
  if ("wrong" in asked) return NextResponse.json({ error: asked.wrong }, { status: 400 });
  try {
    return NextResponse.json({ ...(await whatChanged(asked.from, asked.to)), _meta: { generatedAt: now.toISOString() } });
  } catch (err) {
    const message = shortError(err);
    console.error("[agent/what-changed] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
