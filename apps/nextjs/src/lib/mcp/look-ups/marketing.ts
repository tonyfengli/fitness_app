/**
 * Look-ups about marketing: the content calendar and the Competitors tab.
 * Wording moved from G1 Bot's tools (ai-crew gym/gym-mcp/server.mjs).
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return -- the gym's pages aren't typed for callers; read.ts checks the fields instead */

import { z } from "zod/v4";

import type { GymTool } from "../gym-mcp";
import type { Json, Read } from "./read";
import { lookUp } from "./look-up";
import { pacificDay } from "./wording";

export const ymdDay = (ymd: string) => new Date(`${ymd}T12:00:00Z`).toLocaleDateString("en-US", { timeZone: "UTC", weekday: "short", month: "short", day: "numeric" });

export const planSpan = (p: Json) => `${ymdDay(p.startsOn)} to ${ymdDay(p.endsOn)}`;

export const PLAN_STATUS: Record<string, string> = { draft: "being filled in", ready: "ready for review", reviewed: "reviewed" };

export function formatContent(data: Json) {
  const lines = [`Today is ${ymdDay(data.today)}.`];
  const cal = data.calendar;
  if (!cal) {
    lines.push(data.plans.length ? "No plan is open." : "There is no content plan yet. A founder can have one started (content_update, create_plan) or start it on the dashboard's Content tab.");
  } else {
    const p = cal.plan;
    lines.push(
      "",
      `PLAN ${planSpan(p)}${p.isTest ? " (REHEARSAL, not a real plan)" : ""}: ${PLAN_STATUS[p.status] ?? p.status}. planId ${p.id}`,
      `Filled in by: ${p.owner ?? "not set"}. Fill in by: ${p.fillBy ? ymdDay(p.fillBy) : "not set"}. Review: ${p.reviewOn ? ymdDay(p.reviewOn) : "not set"}.`,
      `${cal.counts.total} post${cal.counts.total === 1 ? "" : "s"}${cal.counts.noFilmer ? `, ${cal.counts.noFilmer} with nobody set to film` : ""}.`,
    );
    for (const w of cal.weeks) {
      const first = w.days[0];
      const last = w.days[w.days.length - 1];
      lines.push("", `Week ${ymdDay(first)} to ${ymdDay(last)}: ${w.items} post${w.items === 1 ? "" : "s"}${w.missing.length ? `. No ${w.missing.join(", ")} post yet (the aim is one of each category a week)` : ". One of each category"}`);
      for (const i of cal.items.filter((x: Json) => w.days.includes(x.postDate))) {
        lines.push(
          `- ${ymdDay(i.postDate)}: "${i.title}" · ${i.category} · ${i.format}${i.topic ? ` · topic ${i.topic}` : ""} · ${i.status} · ${i.filmer ? `${i.filmer} films${i.filmBy ? ` by ${ymdDay(i.filmBy)}` : ""}` : "nobody films yet"} · boost ${i.boost}${i.postedUrl ? ` · posted ${i.postedUrl}` : ""}. itemId ${i.id}` +
            (i.notes ? `\n  Notes: ${i.notes}` : "") +
            (i.inspirationUrl ? `\n  Inspiration: ${i.inspirationUrl}` : ""),
        );
      }
    }
  }
  const others = data.plans.filter((p: Json) => p.id !== cal?.plan.id);
  if (others.length) lines.push("", "Other plans:", ...others.map((p: Json) => `- ${planSpan(p)}${p.isTest ? " (rehearsal)" : ""}: ${p.items} posts, ${PLAN_STATUS[p.status] ?? p.status}. planId ${p.id}`));
  const topics = data.topics.filter((t: Json) => t.active);
  lines.push("", `Topics a post may carry: ${topics.length ? topics.map((t: Json) => t.name).join(", ") : "none defined yet (leave topic out)"}.`);
  lines.push(`Founders who can film: ${data.founders.map((f: Json) => f.name).join(", ")}.`);
  return lines.join("\n");
}

/** The calendar the gym's page gives. A rehearsal with no plan named opens the newest practice plan. */
async function readContent(read: Read, planId?: string, rehearsal?: boolean): Promise<Json> {
  const data = await read("content", { plan: planId, test: rehearsal ? 1 : undefined });
  if (!rehearsal || planId) return data;
  const practice = data.plans.find((p: Json) => p.isTest);
  if (!practice) return { ...data, calendar: null };
  return data.calendar?.plan.id === practice.id ? data : read("content", { plan: practice.id, test: 1 });
}

function formatCompetitors(data: Json) {
  if (!data.asOf) return "Nothing has been collected yet for the Competitors tab.";
  const n = (v: unknown) => (v == null ? "—" : Number(v).toLocaleString("en-US"));
  const kinds: Record<string, string> = { own: "us", franchisor: "franchisor", inspiration: "inspiration", competitor: "competitor" };
  const lines = [
    `Instagram overview, as of ${pacificDay(data.asOf)}` + (data.comparedTo ? ` (changes since ${pacificDay(data.comparedTo)})` : " (first pull: no changes to show yet)") + `, ${data.pulls} pull${data.pulls === 1 ? "" : "s"} stored`,
    "",
    "Accounts, largest first (followers | change | posts a week | typical reel plays | typical likes | plays per 100 followers):",
  ];
  for (const a of data.accounts) lines.push(`- ${a.name}${a.handle ? ` (@${a.handle})` : ""} [${kinds[a.kind] ?? a.kind}]: ${n(a.followers)} | ${a.followersChange == null ? "—" : `${a.followersChange >= 0 ? "+" : ""}${n(a.followersChange)}`} | ${a.postsPerWeek ?? "—"} | ${n(a.typicalReelPlays)} | ${n(a.typicalLikes)} | ${n(a.playsPer100Followers)}`);
  if (data.missing?.length) lines.push("", `Returned nothing in the newest pull: ${data.missing.join(", ")}`);
  const post = (p: Json) => `- ${p.accountName} [${kinds[p.kind] ?? p.kind}] ${p.type}, ${pacificDay(p.postedAt)}: ${n(p.value)} ${p.metric}, ${Math.round(p.score * 10) / 10}x that account's normal — "${String(p.caption ?? "").replace(/\s+/g, " ").slice(0, 120)}" ${p.url}`;
  lines.push("", `Wins (posts that beat their own account's normal):`);
  for (const p of data.wins) lines.push(post(p));
  if (!data.wins.length) lines.push("- none");
  lines.push("", `Flops (posts well under their own account's normal):`);
  for (const p of data.flops) lines.push(post(p));
  if (!data.flops.length) lines.push("- none");
  lines.push("", "Public Instagram data only. \"Plays per 100 followers\" is reach against size: it lets a small account be compared with a large one. A post's score is measured against its own account, not against ours.");
  return lines.join("\n");
}

export const marketingLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "content_calendar",
    title: "The content calendar",
    description:
      "The gym's own content plan: the posts planned for each day, each with its category (why it exists: attract, grow, nurture or convert), format, who films it and where it stands, " +
      "plus which categories each week still lacks, the topics a post may carry, and the founders who can film. " +
      "With no planId: the plan covering today, else the next one. Read this before talking about the content plan and before content_update, and use the ids it gives. " +
      "rehearsal: true only when the founder says they are rehearsing; it opens the practice plan instead of the real one.",
    input: { planId: z.string().uuid().optional(), rehearsal: z.boolean().optional() },
    run: async ({ planId, rehearsal }) => {
      const data = await readContent(read, planId, rehearsal);
      return { data, text: formatContent(data) };
    },
  }),
  lookUp({
    name: "competitors",
    title: "Competitors tab: Instagram overview",
    description:
      "The dashboard's Competitors tab: every tracked gym's Instagram (ours, the franchisor, competitors, inspiration accounts) with followers and their change, posts a week, typical reel plays and likes, reach against size, and the recent posts that did far better or worse than that account's normal. " +
      "Use for: how do we compare with other gyms on Instagram, who is growing, whose posts are landing, what worked for a competitor lately. Stored pulls only: for anything newer or off Instagram, look on the web.",
    note: "Compare by plays per 100 followers, not raw plays, when sizes differ. These are stored pulls: say the date they are as of, and look on the web for anything newer or off Instagram.",
    run: async () => {
      const data = await read("intel/overview");
      return { data, text: formatCompetitors(data) };
    },
  }),
];
