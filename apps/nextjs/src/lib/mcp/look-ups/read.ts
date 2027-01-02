/**
 * The one way from a look-up to the gym's data: the gym app's own /api/agent pages, read from
 * inside the app. Same answer the dashboard and G1 Bot get, with no second trip over the
 * internet, and the app's reader key never leaves the app.
 *
 * Only the pages listed here, and only their GET, so a look-up can't change anything. (Some
 * pages keep a saved copy of a slow list and refresh it when read, as they do for the dashboard.)
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-return -- what a page sends is only known once it is here */

import { NextRequest } from "next/server";

import { AskError, ReadError, sayable } from "../gym-mcp";

/** What a page sent back. The pages aren't typed for callers, so `needs` checks the fields each answer relies on. */
export type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any

export type Query = Record<string, string | number | null | undefined>;
export type Read = (page: PageName, query?: Query, id?: string) => Promise<Json>;

interface Page {
  load: () => Promise<{ GET: (request: NextRequest, context: { params: Promise<{ id: string }> }) => Promise<Response> }>;
  /** A page that stops sending one of these fails loudly instead of printing a blank. "a[].b" checks b on the first item of list a. */
  needs: string[] | ((data: Json) => string[]);
}

const MONTH = ["membership", "revenue.recurring", "metrics", "judgment", "dataStatus"];

const PAGES = {
  "at-risk": { load: () => import("~/app/api/agent/at-risk/route"), needs: ["summary", "atRiskMembers"] },
  billing: { load: () => import("~/app/api/agent/billing/route"), needs: ["status"] },
  celebrations: { load: () => import("~/app/api/agent/celebrations/route"), needs: ["celebrations", "ready"] },
  "churned-members": { load: () => import("~/app/api/agent/churned-members/route"), needs: ["summary.totalLost", "summary.byMonth", "churnedMembers"] },
  classes: { load: () => import("~/app/api/agent/classes/route"), needs: ["range", "slots", "slots[].current"] },
  "classes/roster": { load: () => import("~/app/api/agent/classes/roster/route"), needs: ["date", "sessions"] },
  content: { load: () => import("~/app/api/agent/content/route"), needs: ["today", "plans", "topics", "founders"] },
  "frequency-alerts": { load: () => import("~/app/api/agent/frequency-alerts/route"), needs: ["slowing", "belowHealthy", "newMemberRisk"] },
  "gymmaster/member": { load: () => import("~/app/api/agent/gymmaster/member/route"), needs: ["status"] },
  "gymmaster/report": { load: () => import("~/app/api/agent/gymmaster/report/route"), needs: ["status"] },
  "intel/overview": { load: () => import("~/app/api/agent/intel/overview/route"), needs: [] },
  leads: { load: () => import("~/app/api/agent/leads/route"), needs: ["view", "text"] },
  "lead-record": {
    load: () => import("~/app/api/agent/lead-record/route"),
    needs: (data) =>
      ({
        funnel: ["asOf", "funnel.total.cameIn", "funnel.groups", "funnel.stops[].count", "funnel.oldList", "funnel.leftOut", "funnel.read", "memberLists"],
        pages: ["asOf", "pages", "pages[].text", "unreadable", "left"],
        fixes: ["asOf", "leads", "counts", "fixes", "fixes[].key", "fixes[].detail"],
      })[String(data?.view)] ?? ["view"],
  },
  meetings: {
    load: () => import("~/app/api/agent/meetings/route"),
    needs: (data) => ("hits" in (data ?? {}) ? ["hits", "hits[].url", "words", "meetingsSearched"] : ["meetings"]),
  },
  "meetings/[id]": { load: () => import("~/app/api/agent/meetings/[id]/route"), needs: ["meetings"] },
  "member-list": {
    load: () => import("~/app/api/agent/member-list/route"),
    needs: (data) =>
      ({
        cards: ["asOf", "day", "picked", "toPick", "money", "cards", "cards[].text", "resting"],
        today: ["asOf", "day", "pick", "nobody", "toPick", "off", "payments", "payments[].label", "payments[].owes", "payments[].contact", "payments[].contactsFrom", "payments[].text", "notCharged", "notCharged[].label", "notCharged[].contact", "notCharged[].contactsFrom", "notCharged[].text", "cleared", "cleared[].label", "cleared[].how", "cleared[].on", "clearedSince", "picks", "picks[].label", "picks[].line", "picks[].done", "reached", "replies", "replies[].label", "replies[].waiting", "replies[].thread", "alsoWrote", "silent", "silent[].label", "silent[].days", "talked"],
        story: ["asOf", "name", "memberId", "text"],
      })[String(data?.view)] ?? ["view"],
  },
  "member/[id]": {
    load: () => import("~/app/api/agent/member/[id]/route"),
    needs: ["memberId", "status", "atRisk", "revenue", "attendance.recentSessions", "payments.recentPayments"],
  },
  members: { load: () => import("~/app/api/agent/members/route"), needs: ["definition", "monthName", "finalized", "total", "counts", "members", "members[].kind", "members[].why"] },
  milestones: { load: () => import("~/app/api/agent/milestones/route"), needs: ["members", "justHit", "comingUp"] },
  "monthly-summary": {
    load: () => import("~/app/api/agent/monthly-summary/route"),
    needs: (data) => (Array.isArray(data?.months) ? ["summary", ...MONTH.map((field) => `months[].${field}`)] : MONTH),
  },
  "new-members": { load: () => import("~/app/api/agent/new-members/route"), needs: ["since", "totalNewMembers", "newMembers"] },
  nudges: { load: () => import("~/app/api/agent/nudges/route"), needs: ["summary", "log"] },
  payments: { load: () => import("~/app/api/agent/payments/route"), needs: ["members", "members[].flag", "members[].owed", "members[].helper", "members[].next.text", "members[].chip", "members[].story", "members[].refused"] },
  payouts: { load: () => import("~/app/api/agent/payouts/route"), needs: ["status"] },
  pnl: { load: () => import("~/app/api/agent/pnl/route"), needs: ["status"] },
  reconciliation: { load: () => import("~/app/api/agent/reconciliation/route"), needs: ["status"] },
  "retention-event": { load: () => import("~/app/api/agent/retention-event/route"), needs: ["events"] },
  "retention-history": { load: () => import("~/app/api/agent/retention-history/route"), needs: ["view"] },
  "retention-wins": { load: () => import("~/app/api/agent/retention-wins/route"), needs: ["summary", "wins", "losses", "stillAtRisk"] },
  "sales-process": {
    load: () => import("~/app/api/agent/sales-process/route"),
    needs: (data) =>
      ({
        list: ["asOf", "columns", "columns[].title", "columns[].total", "columns[].left", "columns[].leads"],
        history: ["asOf", "fromDay", "toDay", "snapshots", "snapshots[].columns[].total", "atStart", "cameOn", "left", "atEnd", "leftTo", "work.leftUntouched", "count", "people", "people[].path", "people[].touches"],
        scorecard: ["asOf", "since", "agreed", "total.newLeads", "total.duties.new.morning.due", "total.duties.talk_note.morning.due", "total.calls.morning.made", "periods", "slips", "holidays", "workdayBefore"],
        stopped: ["asOf", "endings", "closedFor", "notTriedAgain.quiet", "byStop", "byWants[].endings", "wrote.quiet", "topics", "oldList.endings", "group"],
        class_times: ["asOf", "byHour", "byWeekday", "byKind", "bySlot", "toursByHour", "joined", "joinedWithoutVisit"],
        calling: ["asOf", "calls", "byHour", "byWeekday", "byTry", "byFirst", "callsGot", "bySpeed", "answers.count"],
      })[String(data?.view)] ?? ["view"],
  },
  tasks: { load: () => import("~/app/api/agent/tasks/route"), needs: ["tasks"] },
  "tasks/day-of": { load: () => import("~/app/api/agent/tasks/day-of/route"), needs: ["people", "skipped"] },
  "tasks/[id]/trace": { load: () => import("~/app/api/agent/tasks/[id]/trace/route"), needs: ["text"] },
  "tasks/today": {
    load: () => import("~/app/api/agent/tasks/today/route"),
    needs: ["asOf", "day", "people", "people[].name", "people[].pick", "people[].open", "people[].toPick", "people[].picks", "people[].tasks"],
  },
  "tasks/review": { load: () => import("~/app/api/agent/tasks/review/route"), needs: ["people"] },
  "team/activity": { load: () => import("~/app/api/agent/team/activity/route"), needs: ["activity", "minutes"] },
  "what-changed": { load: () => import("~/app/api/agent/what-changed/route"), needs: ["from", "to", "record", "dated", "holds", "payments", "leads"] },
  "team/profile": { load: () => import("~/app/api/agent/team/profile/route"), needs: (data) => ("profiles" in (data ?? {}) ? ["profiles"] : ["text"]) },
} satisfies Record<string, Page>;

export type PageName = keyof typeof PAGES;

/** Under the 60 seconds most assistants wait for a tool */
const TIMEOUT_MS = 50_000;

function has(data: Json, path: string): boolean {
  let at: Json = data;
  for (const part of path.split(".")) {
    const list = part.endsWith("[]");
    const key = list ? part.slice(0, -2) : part;
    if (at === null || typeof at !== "object" || !(key in at)) return false;
    at = at[key];
    if (!list) continue;
    if (!Array.isArray(at)) return false;
    if (!at.length) return true; // nothing to check on an empty list
    at = at[0];
  }
  return true;
}

/** The fields an answer relies on that a page didn't send */
export function missing(page: PageName, data: Json): string[] {
  if (data?.status === "no_data") return [];
  const needs: Page["needs"] = PAGES[page].needs;
  return (typeof needs === "function" ? needs(data) : needs).filter((field) => !has(data, field));
}

export const readPage: Read = async (page, query = {}, id) => {
  const part = encodeURIComponent(id ?? ""); // the pages decode it themselves
  const url = new URL(`http://gym.app/api/agent/${page.replace("[id]", part)}`);
  for (const [key, value] of Object.entries(query)) if (value !== undefined && value !== null) url.searchParams.set(key, String(value));

  const { GET }: Awaited<ReturnType<Page["load"]>> = await PAGES[page].load();
  const request = new NextRequest(url, { headers: { "X-OPENCLAW-API-KEY": process.env.OPENCLAW_API_KEY ?? "" } });
  let timer: ReturnType<typeof setTimeout> | undefined;
  const tooSlow = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new ReadError(`${page}: no answer after ${TIMEOUT_MS / 1000} seconds`)), TIMEOUT_MS);
  });
  const response = await Promise.race([GET(request, { params: Promise.resolve({ id: part }) }), tooSlow]).finally(() => clearTimeout(timer));

  const data: Json = await response.json().catch(() => null);
  if (!response.ok) {
    const why = sayable([data?.error, data?.message].filter(Boolean).join(": ")) || `status ${response.status}`;
    throw response.status === 400 || response.status === 404 ? new AskError(why) : new ReadError(`${page}: ${why}`);
  }
  const gone = missing(page, data);
  if (gone.length) throw new ReadError(`${page}: the answer is missing ${gone.join(", ")} (the page changed; this tool needs updating)`);
  return data;
};
