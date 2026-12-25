/**
 * Look-ups about keeping members: how at-risk moved over time, whether save calls work, and the
 * outreach on record. Wording moved from G1 Bot's tools (ai-crew gym/gym-mcp/server.mjs).
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/prefer-nullish-coalescing -- the gym's pages aren't typed for callers; read.ts checks the fields instead; an empty text falls back too, so || is meant */

import { z } from "zod/v4";

import type { GymTool } from "../gym-mcp";
import type { Json, Read } from "./read";
import { AskError } from "../gym-mcp";
import { lookUp, memberNumber } from "./look-up";
import { money, pacific, pacificMonth, pacificToday } from "./wording";

const signed0 = (n: number) => `${n >= 0 ? "+" : ""}${n}`;

const shares = (list: Json) => list.map((x: Json) => `${x.name} ${x.share}%`).join(", ") || "—";

function formatAtRiskHistory(d: Json) {
  const lines = [`At-risk list, week by week (${d.points.length} weeks). ${d.rule}`, "", "day | members | at risk | share | Best odds / Fading / Long shot / Critical | monthly revenue at risk"];
  for (const p of d.points) lines.push(`- ${p.day} | ${p.members} | ${p.atRisk} | ${p.share}% | ${p.tiers["Best odds"]} / ${p.tiers.Fading} / ${p.tiers["Long shot"]} / ${p.tiers.Critical} | ${money(p.revenueAtRisk)}`);
  if (d.change) lines.push("", `From ${d.change.from} to ${d.change.to}: at risk ${signed0(d.change.atRisk)}, share ${signed0(d.change.share)} points, revenue at risk ${d.change.revenueAtRisk >= 0 ? "+" : "-"}${money(Math.abs(d.change.revenueAtRisk))}.`);
  lines.push("", "Who came on and went off, each week:");
  for (const p of d.points.slice(1)) {
    if (!p.cameOn.length && !p.wentOff.length) continue;
    lines.push(`- ${p.day}: on: ${p.cameOn.map((m: Json) => `${m.name} (#${m.memberId}, ${m.daysGone}d)`).join(", ") || "nobody"}; off: ${p.wentOff.map((m: Json) => `${m.name} (#${m.memberId}, ${m.why})`).join(", ") || "nobody"}`);
  }
  lines.push("", `Today's list (${d.now.length}): ${d.now.map((m: Json) => `${m.name} ${m.daysGone}d`).join(", ") || "nobody"}`);
  lines.push("", `Reliable from ${d.reliableFrom}: bookings before Aug 1, 2026 are not trusted. Data: worked out now from bookings, generated ${pacific(d?._meta?.generatedAt)} (Pacific).`);
  return lines.join("\n");
}

function formatMemberLifecycle(d: Json) {
  if (d.status === "not_found") return d.message;
  const lines = [
    `${d.name ?? "Member"} (#${d.memberId}): ${d.standing}`,
    `On the member list: ${d.onMemberList.first ? `${d.onMemberList.first} to ${d.onMemberList.last} (${d.onMemberList.months} finalized months)` : "never in a finalized month"}` + (d.losses.length ? `; counted lost: ${d.losses.map((l: Json) => `${l.month} (${l.type === "hold" ? "hold" : "lost"}, ${money(l.monthlyRevenue)}/mo)`).join(", ")}` : ""),
    `Classes attended: ${d.totalVisits}, first ${d.firstVisit ?? "—"}, last ${d.lastVisit ?? "—"}`,
    `Best four weeks: ${d.peakPerWeek} a week${d.peakWeeks ? ` (${d.peakWeeks})` : ""}. Last four weeks: ${d.lastFourPerWeek} a week.`,
    d.neverBuilt ? "Habit: never reached 1.5 classes a week over any four weeks." : d.brokeWeek ? `Habit broke the week of ${d.brokeWeek}: from then the four-week pace stayed at half the best or less.` : "Habit: no lasting drop; the pace never stayed under half the best.",
  ];
  if (d.weeksFromBreakToLoss != null) lines.push(`From the break to being counted lost: about ${d.weeksFromBreakToLoss} weeks.`);
  if (d.daysFromLastClassToLoss != null) lines.push(`From the last class to the end of the month they were lost: ${d.daysFromLastClassToLoss} days.`);
  lines.push(
    `Usual classes: ${shares(d.usual.classes)}. Usual days: ${shares(d.usual.weekdays)}. Usual times: ${shares(d.usual.times)}.`,
    `Bookings missed: ${d.missedBookings.noShow} no-shows, ${d.missedBookings.cancelled} cancelled (${d.missedBookings.inLastEightWeeks} of them in the last eight weeks).`,
    d.gaps.length ? `Gaps of 14+ days: ${d.gaps.map((g: Json) => `${g.from} to ${g.to} (${g.days}d)`).join(", ")}` : "No gap of 14+ days between classes.",
  );
  if (d.trialVisits.length) lines.push(`Trial visits before joining: ${d.trialVisits.map((t: Json) => `${t.date} ${t.classType} ${t.time} (${t.result})`).join(", ")}`);
  lines.push("", "Week by week (Monday: classes attended, missed bookings in brackets):");
  for (let i = 0; i < d.weeks.length; i += 8) lines.push("  " + d.weeks.slice(i, i + 8).map((w: Json) => `${w.week.slice(5)}: ${w.attended}${w.noShow + w.cancelled ? ` (-${w.noShow + w.cancelled})` : ""}`).join(" | "));
  lines.push("", `Flags, outreach and returns on record (${d.events.length}):`);
  for (const e of d.events) lines.push(`- ${e.date}: ${e.type}${e.tier ? `, ${e.tier}` : ""}${e.daysGone != null ? `, ${e.daysGone} days gone` : ""}${e.method ? `, by ${e.method}` : ""}${e.outcome ? ` (${e.outcome})` : ""}${e.by ? ` — ${e.by}` : ""}`);
  if (!d.events.length) lines.push("- none");
  lines.push("", d.note, `Generated ${pacific(d?._meta?.generatedAt)} (Pacific).`);
  return lines.join("\n");
}

function formatLostLifecycles(d: Json) {
  const p = d.patterns;
  const lines = [
    `Members counted lost since bookings became reliable (${d.reliableFrom}): ${d.total}`,
    `- ${p.hadAHabitThenBroke} had a habit that broke before they left` + (p.medianWeeksFromBreakToLoss != null ? ` (typically ${p.medianWeeksFromBreakToLoss} weeks from the break to being counted lost)` : ""),
    `- ${p.neverBuiltAHabit} never built a habit (under 1.5 classes a week in their best four weeks)`,
    `- ${p.stillComingWhenTheyLeft} were still coming at their usual pace when they left`,
    `- ${p.noBookingsAtAll} have no bookings at all in the period`,
    `Typical time from the last class to the end of the month they were lost: ${p.medianDaysFromLastClassToLoss ?? "—"} days. Flagged at risk before leaving: ${p.flaggedBeforeLeaving}. Reached out to: ${p.reachedOutTo}.`,
    "",
    "Each one (month | best 4 weeks | last 4 weeks | habit | last class | usual slot | flagged / outreach):",
  ];
  for (const m of d.members)
    lines.push(
      `- ${m.name} (#${m.memberId}) — ${m.month} ${m.type === "hold" ? "hold" : "lost"}, ${money(m.monthlyRevenue)}/mo | ${m.peakPerWeek}/wk | ${m.lastFourPerWeek}/wk | ` +
        (m.visits === 0 ? "no bookings" : m.neverBuilt ? "never built" : m.brokeWeek ? `broke ${m.brokeWeek}, ${m.weeksFromBreakToLoss} weeks before` : "still coming") +
        ` | ${m.lastVisit ?? "—"}${m.daysFromLastClassToLoss != null ? ` (${m.daysFromLastClassToLoss}d before)` : ""} | ${m.usualClass ?? "—"} ${m.usualTime ?? ""} | ${m.flagged ? "flagged" : "not flagged"} / ${m.outreach ? "outreach" : "no outreach"}` +
        (m.backOnListIn ? ` | back on the list ${m.backOnListIn}` : ""),
    );
  lines.push("", d.note, "For one member's week-by-week record, ask again with view member and their number.", `Generated ${pacific(d?._meta?.generatedAt)} (Pacific).`);
  return lines.join("\n");
}

function formatClassHistory(d: Json) {
  const lines = [`Class attendance since ${d.reliableFrom} (${d.currentMonthIsPartial} is a part month)`, "", "By month (sessions | visits | per session | different people | no-show rate | trial visits):"];
  for (const m of d.byMonth) lines.push(`- ${m.month}: ${m.sessions} | ${m.visits} | ${m.avgPerSession} | ${m.people} | ${m.noShowRate}% | ${m.trialVisits}`);
  lines.push("", "By week (Monday: visits / different people / visits per person):");
  for (let i = 0; i < d.byWeek.length; i += 6) lines.push("  " + d.byWeek.slice(i, i + 6).map((w: Json) => `${w.week.slice(5)}: ${w.visits}/${w.people}/${w.visitsPerPerson}`).join(" | "));
  lines.push("", `Each slot, average per session by month (${d.byMonth.map((m: Json) => m.month.slice(5)).join(", ")}), sessions in brackets, then the change from the first whole month to the latest:`);
  for (const s of d.slots) lines.push(`- ${s.classType} ${s.weekday} ${s.time}: ${s.byMonth.map((m: Json) => (m.sessions ? `${m.avgPerSession} (${m.sessions})` : "—")).join(" | ")} | ${s.trend == null ? "too new" : signed0(s.trend)}`);
  lines.push("", d.note, `Generated ${pacific(d?._meta?.generatedAt)} (Pacific).`);
  return lines.join("\n");
}

function formatTrialHistory(d: Json) {
  const lines = [`Trial visits (people who booked a class before being a member): ${d.total} people, ${d.showed} showed, ${d.joined} joined, ${d.stillMembers} members now`, "", "By the slot of their first trial (trials | showed | joined | members now):"];
  for (const s of d.bySlot) lines.push(`- ${s.classType} ${s.weekday} ${s.time}: ${s.trials} | ${s.showed} | ${s.joined} | ${s.stillMembers}`);
  if (!d.bySlot.length) lines.push("- none recorded");
  lines.push("", "Each person, newest first:");
  for (const p of d.people.slice(0, 60)) lines.push(`- ${p.name} (#${p.memberId}) — ${p.firstTrial} ${p.classType} ${p.weekday} ${p.time}; booked ${p.trialsBooked}, showed ${p.trialsShowed}; ` + (p.joinedMonth ? `joined ${p.joinedMonth}` : p.bookingAsMemberSince ? `booking as a member since ${p.bookingAsMemberSince}` : "not joined") + (p.onMemberListNow ? ", member now" : "") + (p.visitsSinceAsMember ? `, ${p.visitsSinceAsMember} classes since` : ""));
  lines.push("", d.note, "Only the new GymMaster account marks trial bookings, so this record starts when it opened (late 2026) and is thin for now.", `Generated ${pacific(d?._meta?.generatedAt)} (Pacific).`);
  return lines.join("\n");
}

function formatRetentionWins(data: Json) {
  const s = data.summary;
  const o = s.outreach ?? {};
  const row = (m: Json, date: Json, days: Json, word: Json) => `- ${m.memberName} (#${m.memberId}) — flagged ${m.flaggedDate}, ${word} ${date} (${days} days)${m.atRiskTier ? `, tier ${m.atRiskTier}` : ""}${m.monthlyRevenue != null ? `, ${money(m.monthlyRevenue)}/mo` : ""}, outreach ${m.outreachSent ? "sent" : "not recorded"}`;
  const lines = [
    `Retention wins, ${data.period}`,
    `${s.totalFlagged} times a member was flagged at risk (${new Set([...data.wins, ...data.losses, ...data.stillAtRisk].map((m) => m.memberId)).size} different members): ${s.wins} ended with them coming back, ${s.losses} with them leaving, ${s.stillAtRisk} still at risk. Win rate ${Math.round(s.winRate)}%.`,
    `Monthly revenue kept ${money(s.revenueSaved)}, lost ${money(s.revenueLost)}, still at risk ${money(s.revenueAtRisk)}.`,
    `With outreach recorded: ${o.winsWithOutreach ?? 0} of the wins, ${o.lossesWithOutreach ?? 0} of the losses` + (o.outreachWinRate != null ? ` (win rate when outreach was sent: ${o.outreachWinRate}%)` : "") + ".",
    "",
    `Came back (${data.wins.length}):`,
  ];
  for (const m of data.wins) lines.push(row(m, m.returnedDate, m.daysToReturn, "back"));
  lines.push("", `Left (${data.losses.length}):`);
  for (const m of data.losses) lines.push(row(m, m.churnedDate, m.daysToChurn, "left"));
  lines.push("", `Still at risk (${data.stillAtRisk.length}):`);
  for (const m of data.stillAtRisk) lines.push(`- ${m.memberName} (#${m.memberId}) — flagged ${m.flaggedDate}, ${m.daysSinceFlagged} days ago${m.atRiskTier ? `, tier ${m.atRiskTier}` : ""}${m.monthlyRevenue != null ? `, ${money(m.monthlyRevenue)}/mo` : ""}, outreach ${m.outreachSent ? "sent" : "not recorded"}`);
  lines.push("", `Each stretch at risk counts once, so a member flagged twice appears twice. Only members with a recorded at-risk flag in the period are counted, and outreach counts only when it was recorded. Data: the app's retention record, generated ${pacific(data?._meta?.generatedAt)} (Pacific).`);
  return lines.join("\n");
}

const OUTREACH_WORDS: Record<string, string> = { phone: "call", sms: "text", email: "email", in_person: "in person" };

const OUTCOME_WORDS: Record<string, string> = { reached: "talked to them", no_answer: "no answer", voicemail: "left a voicemail", texted: "sent", emailed: "sent" };

const outreachBy = (e: Json) => (!e.createdBy || /^kilo/i.test(e.createdBy) || e.createdBy === "agent" ? "Kilo" : e.createdBy);

const outreachDay = (e: Json) => String(e.eventDate).slice(0, 10);

export const outreachLine = (e: Json) =>
  `${outreachDay(e)} — ${e.memberName} (member #${e.memberId}) — ${outreachBy(e)}: ${OUTREACH_WORDS[e.outreachMethod] ?? e.outreachMethod ?? "outreach"}` +
  (e.outcome && OUTCOME_WORDS[e.outcome] ? `, ${OUTCOME_WORDS[e.outcome]}` : "") +
  (e.notes && !String(e.notes).startsWith("kilo:") && !String(e.notes).startsWith("drag:") ? ` — "${e.notes}"` : "") +
  (e.followUpOn ? ` — follow up ${String(e.followUpOn).slice(0, 10)}` : "");

function formatOutreach(data: { since: string; today: string; events: Json[]; atRisk: Json[] | null }, days: number, memberId?: string, generatedAt?: string) {
  const { events, since, today, atRisk: list } = data;
  const reached = new Set(events.map((e) => String(e.memberId)));
  const lines = [
    `Outreach on record, ${since} to ${today} (${days} day${days === 1 ? "" : "s"})${memberId ? ` for member #${memberId}` : ""}: ${events.length} to ${reached.size} member${reached.size === 1 ? "" : "s"}.`,
  ];
  for (const e of events) lines.push(`- ${outreachLine(e)}`);
  if (!events.length) lines.push("- nothing on record");
  const byPerson = new Map<string, number>();
  for (const e of events) byPerson.set(outreachBy(e), (byPerson.get(outreachBy(e)) ?? 0) + 1);
  if (byPerson.size) lines.push("", `By who: ${[...byPerson].map(([name, n]) => `${name} ${n}`).join(", ")}`);
  if (Array.isArray(list)) {
    const withOne = list.filter((m) => reached.has(String(m.memberId)));
    const without = list.filter((m) => !reached.has(String(m.memberId)));
    const label = (m: Json) => `${m.name} (member #${m.memberId}, ${m.daysGone} days since last class)`;
    lines.push("", `At risk right now: ${list.length}. With outreach on record in this window: ${withOne.length}. With none: ${without.length}.`);
    lines.push(`With outreach: ${withOne.map(label).join("; ") || "nobody"}`);
    lines.push(`Nothing on record: ${without.map(label).join("; ") || "nobody"}`);
  } else if (!memberId) lines.push("", "The at-risk list could not be read just now, so this is the outreach record only.");
  lines.push("", `This is what was logged: a founder telling G1 Bot, the dashboard, or Kilo's nightly sync. An outreach nobody logged is not here. Data: generated ${pacific(generatedAt)} (Pacific).`);
  return lines.join("\n");
}

/** The five histories: how each is worded, and how to tell it */
const HISTORY = {
  at_risk: { say: formatAtRiskHistory, tell: "Give the trend as a share of members, not only a count, since the member list grew." },
  member: { say: formatMemberLifecycle, tell: "Tell it in order: the pace at their best, the week it broke, what they missed, when we flagged them, who reached out, when they were counted lost. Say plainly when nobody reached out." },
  lost: { say: formatLostLifecycles, tell: "With this few people, describe them as cases, never as percentages." },
  classes: { say: formatClassHistory, tell: "Compare whole months only." },
  trials: { say: formatTrialHistory, tell: "" },
};
const HISTORY_NOTE =
  "No coach is recorded on a booking: when asked about a coach, give the class slot (class, day, time), say the coach is inferred from who teaches that slot, and ask the founder to confirm who that is rather than guessing. " +
  "History before Aug 1, 2026 does not exist, and flags and outreach only from Nov 6, 2026: say so when a question reaches further back.";

export const retentionLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "retention_history",
    title: "Retention history: at-risk over time, member lifecycles, classes, trials",
    description:
      "History the live retention tools do not have, worked out from every booking since Aug 1, 2026. Pick a view: " +
      "at_risk = the at-risk list as it stood each week (size, share of members, tiers, revenue, who came on and off and why). " +
      "member = one member week by week: classes attended, usual classes, days and times, the week the habit broke, gaps, missed bookings, flags and outreach, and when they were counted lost (needs memberId). " +
      "lost = every lost member's last months side by side and what they have in common (broke a habit, never built one, still coming). " +
      "classes = each class slot's attendance month by month and the gym's weekly totals. " +
      "trials = trial visits by people who were not members yet, by class slot, and who then joined. " +
      "Use for: is at-risk going up, what did her attendance look like before she left, what do the members we lose have in common, which class is growing or fading, which class times turn trials into members.",
    input: {
      view: z.enum(["at_risk", "member", "lost", "classes", "trials"]).describe("Which history."),
      memberId: memberNumber("With view member: the GymMaster member number (from members, at_risk or churned_members).").optional(),
      weeks: z.number().int().min(2).max(26).optional().describe("With view at_risk: how many weeks back. Default 16."),
    },
    note: ({ view }) => `${HISTORY[view].tell} ${HISTORY_NOTE}`.trim(),
    run: async ({ view, memberId, weeks }) => {
      if (view === "member" && !memberId) throw new AskError("Give memberId with view member (look the member up with members first).");
      const data = await read("retention-history", { view: view === "at_risk" ? "at-risk" : view, memberId, weeks });
      return { data, text: HISTORY[view].say(data) };
    },
  }),
  lookUp({
    name: "retention_wins",
    title: "Retention wins: flagged members who came back",
    description:
      "For a span of months, each time a member was flagged at risk and how that stretch ended: came back, left, or still at risk, with days taken, monthly revenue kept or lost, and whether outreach was recorded. " +
      "Use for: are the save calls working, how many at-risk members did we keep this year, how much revenue did we save, does outreach change the outcome. For who is at risk right now use at_risk.",
    input: {
      year: z.number().int().min(2024).max(2100).optional().describe("Default: this year."),
      startMonth: z.number().int().min(1).max(12).optional().describe("Default: 1."),
      endMonth: z.number().int().min(1).max(12).optional().describe("Default: this month."),
    },
    note:
      "A member flagged twice counts twice: say \"times flagged\" and give the number of different members beside it. Say that this only counts members with a recorded flag, " +
      "and that a win with no outreach recorded is not proof the call did nothing: it may not have been logged.",
    run: async (args) => {
      const today = pacificMonth();
      const year = args.year ?? today.year;
      const data = await read("retention-wins", { year, startMonth: args.startMonth ?? 1, endMonth: args.endMonth ?? (year === today.year ? today.month : 12) });
      return { data, text: formatRetentionWins(data) };
    },
  }),
  lookUp({
    name: "outreach",
    title: "Outreach on record: who was contacted, by whom",
    description:
      "The save-call record: each call, text, email or in-person talk with a member that is on record, with the date, who did it, what happened and any follow-up date; then the members at risk right now split into those with outreach in the window and those with none. " +
      "Use for: were the save calls made, who has been contacted this week, who on the at-risk list has nobody reached out to, was this member called, when is the follow-up. " +
      "It holds only what was logged (a founder telling G1 Bot, the dashboard, or Kilo's nightly sync). For someone with nothing here say \"nothing on record\", never \"not contacted\".",
    input: {
      days: z.number().int().min(1).max(120).optional().describe("How many days back, counting today. Default 7."),
      memberId: memberNumber("Only this member's outreach (GymMaster member number).").optional(),
    },
    note: "This only holds what was logged: for a member with nothing here say \"nothing on record\", never \"he didn't call\". A founder asking about another founder's calls gets the record as it is, with no judgement added.",
    run: async ({ days = 7, memberId }) => {
      const today = pacificToday();
      const since = new Date(Date.parse(`${today}T12:00:00Z`) - (days - 1) * 864e5).toISOString().slice(0, 10);
      const [log, atRisk] = await Promise.all([
        read("retention-event", { eventType: "outreach_sent", since, memberId, limit: 500 }),
        memberId ? null : read("at-risk").catch(() => null),
      ]);
      const data = { since, today, events: log.events, atRisk: atRisk?.atRiskMembers ?? null };
      return { data, text: formatOutreach(data, days, memberId, log._meta?.generatedAt) };
    },
  }),
];
