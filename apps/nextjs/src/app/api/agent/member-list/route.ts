/**
 * The members on the sales list. For Grok's call_list, member_cards, member_picks, payments and member_story. Read-only, and read
 * from GymMaster and Kilo each time; rules in ~/lib/member-list and docs/SALES-PROCESS.md.
 * GET /api/agent/member-list?view=today            who owes money, the four of today with what became of them, who wrote back and who didn't
 * GET /api/agent/member-list?view=cards            everybody who can be picked today, a card each
 * GET /api/agent/member-list?view=off              who a founder took off the list, and what they owe
 * GET /api/agent/member-list?view=story&who=12345  one member's whole story, by number or name
 */

import type { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { validateFounderAccess } from "~/lib/api-auth";
import { shortError } from "~/lib/error-text";
import { cardsView, MemberAskError, offView, storyView, todayView } from "~/lib/member-list/views";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const authError = await validateFounderAccess(request);
  if (authError) return authError;
  const get = (name: string) => request.nextUrl.searchParams.get(name)?.trim() ?? "";
  try {
    switch (get("view")) {
      case "today":
        return NextResponse.json(await todayView());
      case "cards":
        return NextResponse.json(await cardsView());
      case "off":
        return NextResponse.json(await offView());
      case "story":
        if (!get("who")) throw new MemberAskError("Say who: a member number or a name.");
        return NextResponse.json(await storyView(get("who")));
      default:
        throw new MemberAskError("view must be one of: today, cards, off, story");
    }
  } catch (err) {
    if (err instanceof MemberAskError) return NextResponse.json({ error: err.message }, { status: 400 });
    const message = shortError(err);
    console.error("[agent/member-list] failed:", message);
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
