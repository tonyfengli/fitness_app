/**
 * The sales process: the list on the board in Kilo, how the follow-up went, and why leads join or don't. For Grok's
 * call_list, call_list_history, sales_scorecard and lead_insights. Read-only; rules in ~/lib/sales-process and
 * docs/SALES-PROCESS.md. The list is read from Kilo each time; the rest is worked out from the lead record (/api/cron/history).
 * GET /api/agent/sales-process?view=list
 * GET /api/agent/sales-process?view=history[&day=2026-12-28 | &from=2026-12-21&to=2026-12-28][&times=09:00,12:00]
 * GET /api/agent/sales-process?view=scorecard[&by=day|week|month][&from=2026-12-21][&to=2026-12-25][&names=1]
 * GET /api/agent/sales-process?view=stopped[&wants=open_gym][&about=hours][&ending=quiet][&at=talked][&tried_again=no][&old_list=1]
 * GET /api/agent/sales-process?view=class_times
 * GET /api/agent/sales-process?view=calling
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import type { Stop } from "~/lib/lead-record/funnel";
import type { Topic } from "~/lib/lead-record/words";
import type { Ending } from "~/lib/sales-process/insights";
import { validateFounderAccess } from "~/lib/api-auth";
import { shortError } from "~/lib/error-text";
import { LeadAskError } from "~/lib/lead-record/answers";
import { STOPS } from "~/lib/lead-record/funnel";
import { TOPICS } from "~/lib/lead-record/words";
import { ENDINGS, WANTED } from "~/lib/sales-process/insights";
import { callingView, classTimesView, historyView, listView, scorecardView, stoppedView } from "~/lib/sales-process/views";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  const get = (name: string) => request.nextUrl.searchParams.get(name)?.trim() || undefined; // eslint-disable-line @typescript-eslint/prefer-nullish-coalescing -- an empty one is none
  const oneOf = <T extends string>(name: string, choices: readonly T[]): T | undefined => {
    const value = get(name);
    if (value && !choices.includes(value as T)) throw new LeadAskError(`${name} must be one of: ${choices.join(", ")}`);
    return value as T | undefined;
  };
  const yes = (name: string) => ["1", "true"].includes(get(name) ?? "");
  const day = (name: string) => {
    const value = get(name);
    if (value && !(DAY.test(value) && new Date(`${value}T12:00:00Z`).toISOString().startsWith(value))) throw new LeadAskError(`${name} must be a day like 2026-12-21`);
    return value;
  };
  try {
    switch (oneOf("view", ["list", "history", "scorecard", "stopped", "class_times", "calling"]) ?? "list") {
      case "list":
        return NextResponse.json(await listView());
      case "history": {
        const times = get("times")?.split(",");
        if (times?.some((t) => !/^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new LeadAskError("times must be like 09:00,14:30");
        return NextResponse.json(await historyView({ day: day("day"), from: day("from"), to: day("to"), times }));
      }
      case "scorecard":
        return NextResponse.json(await scorecardView({ by: oneOf("by", ["day", "week", "month"]), from: day("from"), to: day("to"), names: yes("names") }));
      case "stopped":
        return NextResponse.json(
          await stoppedView({
            wants: oneOf("wants", WANTED),
            about: oneOf("about", Object.keys(TOPICS) as Topic[]),
            ending: oneOf("ending", Object.keys(ENDINGS) as Ending[]),
            at: oneOf("at", Object.keys(STOPS) as Stop[]),
            triedAgain: oneOf("tried_again", ["yes", "no"]),
            oldList: yes("old_list"),
          }),
        );
      case "class_times":
        return NextResponse.json(await classTimesView());
      case "calling":
        return NextResponse.json(await callingView());
    }
  } catch (err) {
    if (err instanceof LeadAskError) return NextResponse.json({ error: err.message }, { status: 400 });
    const message = shortError(err);
    console.error("[agent/sales-process] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
