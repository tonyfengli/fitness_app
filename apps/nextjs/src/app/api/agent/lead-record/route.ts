/**
 * The lead record: how far each lead really got, for Grok's lead_funnel, lead_pages and lead_fixes.
 * Read-only; logic in ~/lib/lead-record, kept up to date by /api/cron/history.
 * GET /api/agent/lead-record?view=funnel[&by=month|source|wants|owner][&from=2026-10][&to=2026-12][&source=][&wants=][&owner=][&at=talked]
 * GET /api/agent/lead-record?view=pages[&lead=name][&at=talked][&wants=open_gym][&about=hours][&ending=quiet][&tried_again=no]     what people wrote, for the leads nobody has read yet
 * GET /api/agent/lead-record?view=fixes[&owner=][&kind=no_source]   where Kilo and what happened don't agree, and the notes, reasons and tasks that are missing
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import type { FixKind } from "~/lib/lead-record/fixes";
import type { Group, Stop } from "~/lib/lead-record/funnel";
import type { Topic } from "~/lib/lead-record/words";
import type { Ending } from "~/lib/sales-process/insights";
import { validateFounderAccess } from "~/lib/api-auth";
import { shortError } from "~/lib/error-text";
import { LeadAskError } from "~/lib/lead-record/answers";
import { WANTS } from "~/lib/lead-record/facts";
import { FIXES } from "~/lib/lead-record/fixes";
import { GROUPS, STOPS } from "~/lib/lead-record/funnel";
import { fixesView, funnelView, pagesView } from "~/lib/lead-record/views";
import { TOPICS } from "~/lib/lead-record/words";
import { ENDINGS, WANTED } from "~/lib/sales-process/insights";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  const get = (name: string) => request.nextUrl.searchParams.get(name)?.trim() || undefined; // eslint-disable-line @typescript-eslint/prefer-nullish-coalescing -- an empty one is none
  const oneOf = <T extends string>(name: string, choices: readonly T[]): T | undefined => {
    const value = get(name);
    if (value && !choices.includes(value as T)) throw new LeadAskError(`${name} must be one of: ${choices.join(", ")}`);
    return value as T | undefined;
  };
  const month = (name: string) => {
    const value = get(name);
    if (value && !MONTH.test(value)) throw new LeadAskError(`${name} must be a month like 2026-11`);
    return value;
  };
  try {
    const at = oneOf("at", Object.keys(STOPS) as Stop[]);
    switch (oneOf("view", ["funnel", "pages", "fixes"]) ?? "funnel") {
      case "funnel":
        return NextResponse.json(await funnelView({ by: oneOf<Group>("by", GROUPS) ?? "month", from: month("from"), to: month("to"), source: get("source"), wants: oneOf("wants", WANTS), owner: get("owner"), at }));
      case "pages":
        return NextResponse.json(await pagesView({ lead: get("lead"), at, wants: oneOf("wants", WANTED), about: oneOf("about", Object.keys(TOPICS) as Topic[]), ending: oneOf("ending", Object.keys(ENDINGS) as Ending[]), triedAgain: oneOf("tried_again", ["yes", "no"]) }));
      case "fixes":
        return NextResponse.json(await fixesView({ owner: get("owner"), kind: oneOf("kind", Object.keys(FIXES) as FixKind[]) }));
    }
  } catch (err) {
    if (err instanceof LeadAskError) return NextResponse.json({ error: err.message }, { status: 400 });
    const message = shortError(err);
    console.error("[agent/lead-record] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
