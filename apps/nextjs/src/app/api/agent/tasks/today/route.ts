/**
 * GET /api/agent/tasks/today   the tasks on today's sales list, for each founder named in LIST_TASKS_OF: the three that
 *                              were chosen with what became of them, and everything they have open.
 * Read-only. For call_list and task_picks; rules in ~/lib/team/task-list and docs/SALES-PROCESS.md.
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { validateFounderAccess } from "~/lib/api-auth";
import { shortError } from "~/lib/error-text";
import { tasksToday } from "~/lib/team/task-picks";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  try {
    return NextResponse.json(await tasksToday());
  } catch (err) {
    const message = shortError(err);
    console.error("[agent/tasks/today] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
