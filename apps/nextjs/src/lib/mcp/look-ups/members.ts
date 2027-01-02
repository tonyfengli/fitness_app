/**
 * Look-ups about members: who counts, who joined, who left, who is slipping, who to celebrate.
 * Wording moved from G1 Bot's tools (ai-crew gym/gym-mcp/server.mjs).
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/prefer-nullish-coalescing -- the gym's pages aren't typed for callers; read.ts checks the fields instead; an empty text falls back too, so || is meant */

import type { GymTool } from "../gym-mcp";
import type { MonthRange } from "./look-up";
import type { Json, Read } from "./read";
import { askedMonths, lookUp, memberNumber, MONTHS_ASKED, rangeLabel, rangeQuery, SCOPE } from "./look-up";
import { kvLines, liveLine, money, monthName, pacific, topLevelLines, who } from "./wording";

function formatChurned(data: Json, r: MonthRange) {
  const members = Array.isArray(data?.churnedMembers) ? data.churnedMembers : [];
  const summary = data?.summary ?? {};
  const byMonth = Array.isArray(summary.byMonth) ? summary.byMonth : [];

  const lines = [];
  const total = summary.totalLost ?? members.length;
  lines.push(
    `Members lost, ${rangeLabel(r)}: ${total}` +
      (summary.lostRevenue != null ? ` (lost revenue ${money(summary.lostRevenue)})` : ""),
  );

  if (!members.length) {
    lines.push("No members were lost in this period.");
    return lines.join("\n");
  }

  const months = byMonth.length
    ? byMonth.map((m: Json) => m.month)
    : [...new Set<number>(members.map((m: Json) => m.month))].sort((a, b) => a - b);

  for (const m of months) {
    const bm = byMonth.find((x: Json) => x.month === m);
    const list = members.filter((x: Json) => x.month === m);
    const count = bm?.count ?? list.length;
    lines.push("");
    lines.push(`${monthName(m)} (${count})` + (bm?.revenue ? ` — ${money(bm.revenue)}` : ""));
    for (const mem of list) {
      lines.push(
        `- ${mem.name}` +
          (mem.type ? ` — ${mem.type}` : "") +
          (mem.revenue != null ? ` — ${money(mem.revenue)}` : "") +
          (mem.memberId ? ` (member #${mem.memberId})` : ""),
      );
      const c = mem.context;
      if (c) {
        lines.push(
          `  plan: ${c.plan ?? "unknown"}${c.fee ? ` (${c.fee})` : ""}; joined ${c.joined ?? "?"}` +
            (c.tenureDays != null ? ` (${c.tenureDays} days as a member)` : ""),
        );
        lines.push(
          `  last class: ${c.lastClass ?? "none on record"}` +
            (c.daysSinceLastClass != null ? ` (${c.daysSinceLastClass} days before the month they left)` : "") +
            (c.attendanceNote ? ` [${c.attendanceNote}]` : ""),
        );
        if (c.paymentsFromLossMonth?.length) {
          lines.push(
            `  payments from that month on: ${c.paymentsFromLossMonth
              .slice(0, 6)
              .map((p: Json) => `${p.date} ${p.amount < 0 ? "refund " : ""}${money(Math.abs(p.amount))}`)
              .join(", ")}`,
          );
        }
        lines.push(
          `  came back: ${c.returned ? `yes, counted as a new member again in ${c.returned}` : `no${c.paidAgainNotCounted ? ` (${c.paidAgainNotCounted})` : ""}`}`,
        );
      }
    }
  }
  return lines.join("\n");
}

function formatAtRisk(data: Json) {
  const members: Json[] = data.atRiskMembers;
  const lines = [`At-risk members right now: ${members.length}`, ...topLevelLines(data)];
  if (!members.length) lines.push("No members are flagged at risk right now.");
  for (const m of members) lines.push("", `- ${who(m)}`, ...kvLines(m, new Set(["name", "memberId"])));
  return lines.join("\n");
}

function formatMemberDetail(data: Json) {
  const lines = [];
  lines.push(`${data.name ? `${data.name} (member #${data.memberId})` : `Member #${data.memberId}, not in GymMaster's member list`} — ${String(data.status || "unknown").toUpperCase()}`);
  if (data.membershipType) lines.push(`Membership: ${data.membershipType}`);
  if (data.memberSince) lines.push(`Member since: ${data.memberSince} (${data.tenureMonths ?? "?"} months)`);

  const r = data.atRisk ?? {};
  lines.push("");
  if (r.isAtRisk) lines.push(`AT RISK: ${r.tier} (${r.returnRate}% historical return rate), ${r.daysGone} days since last class`);
  else lines.push(`Not at risk. ${r.lastAttendance ? `Last class ${r.lastAttendance} (${r.lastClass}), ${r.daysGone} days ago.` : "No classes in the last 6 months."}`);

  const rev = data.revenue ?? {};
  lines.push(`Revenue this year: ${money(rev.totalYtd)} over ${rev.paymentCount ?? 0} payments (avg ${money(rev.avgMonthly)}/month)`);

  const sessions = data.attendance?.recentSessions ?? [];
  lines.push("", `Attendance: ${data.attendance?.totalSessions ?? 0} classes in the last ${data.attendance?.lookbackDays ?? 180} days` +
    (sessions.length ? `; most recent ${sessions.length}:` : "."));
  for (const a of sessions) lines.push(`  - ${a.date}${a.time ? ` at ${a.time}` : ""} — ${a.className}`);

  const payments = data.payments?.recentPayments ?? [];
  if (payments.length) {
    lines.push("", "Recent payments:");
    for (const p of payments) lines.push(`  - ${p.date} — ${money(p.amount)}${p.status ? ` (${p.status})` : ""}`);
  }
  return lines.join("\n");
}

const KIND_LABEL: Record<string, string> = {
  joined_since: "New since the finalized month: signed up or paid",
  on_hold: "Back after a hold",
  paid: "Paid this month",
  paid_by_other: "Paid for by another member (billing link)",
  kept_by_founders: "No payment this month, kept by the founders (excluded from lost)",
  not_charged: "No payment this month, not counted as lost",
};

function formatMembers(data: Json) {
  const members = Array.isArray(data?.members) ? data.members : [];
  const c = data?.counts ?? {};
  const lines = [
    `Current members, ${data?.monthName ?? "?"}${data?.finalized ? " (finalized)" : " (not finalized)"}: ${data?.total ?? members.length}`,
    `Definition: ${data?.definition ?? "?"}`,
    `Paid this month ${c.paid ?? 0} · paid by another member ${c.paidByOther ?? 0} · kept by the founders ${c.keptByFounders ?? 0} · not charged ${c.notCharged ?? 0}`,
  ];
  for (const kind of Object.keys(KIND_LABEL)) {
    const group = members.filter((m: Json) => m.kind === kind);
    if (!group.length) continue;
    lines.push("", `${KIND_LABEL[kind]} (${group.length})`);
    for (const m of group) {
      const parts = [m.plan ?? "plan unknown"];
      if (m.paidThisMonth != null) parts.push(money(m.paidThisMonth));
      else if (m.lastPaid) parts.push(`last paid ${m.lastPaid.month} ${money(m.lastPaid.amount)}`);
      if (m.countedFrom) parts.push(`counted from ${m.countedFrom}`);
      lines.push(`- ${who(m)} — ${parts.join(" — ")}`);
      if (kind !== "paid") lines.push(`  why: ${m.why}`);
    }
  }
  lines.push("", `Data: the dashboard's member list as of ${data?.monthName ?? "?"}, from saved KPI months; plans live from GymMaster. Generated ${pacific(data?._meta?.generatedAt)} (Pacific).`);
  return lines.join("\n");
}

function formatNewMembers(data: Json) {
  const members = Array.isArray(data?.newMembers) ? data.newMembers : [];
  const waiting = members.filter((m: Json) => !m.onboardedOn);
  const onboarded = members.filter((m: Json) => m.onboardedOn);
  const line = (m: Json) =>
    `- ${who(m)} — ${m.membershipType ?? "?"}${m.planPrice ? ` ${m.planPrice}` : ""} — joined ${m.memberSince} (${m.daysSinceJoin} days ago)`;
  const lines = [`New members since ${data?.since ?? "?"}: ${data?.totalNewMembers ?? members.length}`];
  lines.push("", `Waiting for onboarding (${waiting.length})`);
  for (const m of waiting) lines.push(`${line(m)} — signed up ${m.daysSinceSignup} days ago, not onboarded yet`);
  lines.push("", `Onboarded (${onboarded.length})`);
  for (const m of onboarded) lines.push(`${line(m)} — onboarded ${m.onboardedOn}`);
  lines.push("", liveLine(data));
  return lines.join("\n");
}

function formatFrequencyAlerts(data: Json) {
  const t = data?._meta?.thresholds ?? {};
  const group = (title: string, list: Json, describe: (m: Json) => string) => {
    const items = Array.isArray(list) ? list : [];
    return ["", `${title} (${items.length})`, ...items.map((m) => `- ${who(m)} — ${m.membershipType ?? "?"} — ${describe(m)}`)];
  };
  const lines = ["Attendance frequency alerts"];
  lines.push(
    ...group("Slowing down", data?.slowing, (m: Json) =>
      `${m.dropPercent}% drop: ${m.baselineVisitsPerWeek}/week before, ${m.recentVisitsPerWeek}/week recently`),
    ...group(`Below healthy (under ${t.healthyVisitsPerWeek ?? "?"} visits/week)`, data?.belowHealthy, (m: Json) =>
      `${m.recentVisitsPerWeek}/week recently, ${m.tenureWeeks} weeks as a member`),
    ...group("New members at risk", data?.newMemberRisk, (m: Json) =>
      `${m.recentVisits} recent visits, ${m.tenureWeeks} weeks as a member`),
  );
  lines.push("", "Members on the at-risk list can also appear here; the dashboard hides those from this view.");
  lines.push(liveLine(data));
  return lines.join("\n");
}

function formatMilestones(data: Json, scope: string | undefined) {
  const members: Json[] = Array.isArray(data?.members) ? data.members : [];
  const byId = new Map<string, Json>(members.map((m) => [m.memberId, m]));
  const pick = (ids: Json) => (Array.isArray(ids) ? ids.map((id) => byId.get(id)).filter(Boolean) : []);
  const justHit = pick(data?.justHit);
  const comingUp = pick(data?.comingUp);
  const since = data?._meta?.countingSince ?? "?";
  const lines = [`Class milestones (attended classes counted since ${since})`];
  lines.push("", `Just hit, last 14 days (${justHit.length})`);
  for (const m of justHit) {
    const last = m.reached[m.reached.length - 1];
    lines.push(`- ${who(m)} — reached ${last.milestone} classes on ${last.date}`);
  }
  lines.push("", `Coming up, within 3 classes (${comingUp.length})`);
  for (const m of comingUp) lines.push(`- ${who(m)} — ${m.classes} classes, ${m.toGo} to go to ${m.next}`);
  if (scope === "all") {
    lines.push("", `Everyone (${members.length})`);
    for (const m of members) {
      lines.push(`- ${who(m)} — ${m.classes} classes, ${m.perWeek}/week, last class ${m.lastClass ?? "none"}`);
    }
  }
  lines.push("", liveLine(data));
  return lines.join("\n");
}

function formatCelebrations(data: Json) {
  const all = Array.isArray(data?.celebrations) ? data.celebrations : [];
  const ready = all.filter((c: Json) => c.status === "ready");
  const done = all.filter((c: Json) => c.status !== "ready");
  const kind = (c: Json) => (c.type === "birthday" ? "birthday" : `${c.detail ?? "?"}-class milestone`);
  const when = (c: Json) => (c.daysAway === 0 ? "today" : c.daysAway === 1 ? "tomorrow" : c.daysAway > 1 ? `in ${c.daysAway} days` : `${-c.daysAway} days ago`);
  // What's on the card, so a founder can ask for a change without seeing it first
  const look = (c: Json) => {
    if (!c.imageUrl) return "card not rendered yet";
    const g = c.groupMePhoto;
    const noPhoto =
      g?.status === "suggested"
        ? `no photo yet: GroupMe picture of "${g.nickname}" is waiting for a founder's yes/no${g.exactName ? "" : " (name only partly matches)"}`
        : g?.status === "rejected"
          ? "no photo (GroupMe picture was turned down)"
          : "no photo (none in GymMaster or GroupMe)";
    const bits = [`design ${c.themeKey}`, c.photo === "shown" ? `with photo${c.photoFrom === "groupme" ? " (from GroupMe)" : ""}` : c.photo === "off" ? "photo turned off" : noPhoto];
    if (c.customWords) bits.push("custom words");
    if (c.ownBackground) bits.push("own background");
    if (c.aiEdit) bits.push(`redrawn by AI ("${String(c.aiEdit).slice(0, 60)}")`);
    return bits.join(", ");
  };
  const lines = [`Celebration cards (made ${data?.daysAhead ?? 14} days before a birthday, nightly; a founder posts it in GroupMe by hand)`];
  lines.push("", `Ready to post (${ready.length})`);
  for (const c of ready) lines.push(`- ${c.memberName} (#${c.memberId}) — ${kind(c)} ${when(c)} (${c.occasionDate}) — ${look(c)} — card id ${c.id}`);
  const designs = data?.designs?.birthday;
  if (Array.isArray(designs)) lines.push("", `Birthday designs: ${designs.join(", ")}${designs.length < 2 ? " (only one so far)" : ""}`);
  lines.push("", `Posted or skipped, last 30 days (${done.length})`);
  for (const c of done) {
    const at = c.postedAt ?? c.skippedAt;
    lines.push(`- ${c.memberName} (#${c.memberId}) — ${kind(c)} ${c.occasionDate} — ${c.status}${c.actedBy ? ` by ${c.actedBy}` : ""}${at ? ` on ${String(at).slice(0, 10)}` : ""}${c.skippedReason ? ` (${c.skippedReason})` : ""}`);
  }
  lines.push("", liveLine(data));
  return lines.join("\n");
}

export const memberLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "members",
    title: "Current members (who counts and why)",
    description:
      "The dashboard's current members (the Overview's member total) as a list, with why each one counts: paid this month, " +
      "paid for by another member, kept by the founders (excluded from lost, e.g. a prepaid package), or not charged. " +
      "Plan, last payment and the month they were first counted. Current members are a running tally, not the same as who paid this month. " +
      "Use for: who are our members, member list, how many members and why, who is counted. Live data; takes no date parameters.",
    note: "Current members are a running tally, not \"who paid this month\".",
    run: async () => {
      const data = await read("members");
      return { data, text: formatMembers(data) };
    },
  }),
  lookUp({
    name: "new_members",
    title: "New members (onboarding)",
    description:
      "Members who joined this month or recently, split into waiting for onboarding vs onboarded, with plan, price and join date. " +
      "Use for: who joined, new members this month, who still needs onboarding, who hasn't been contacted yet. Live data; takes no date parameters.",
    run: async () => {
      const data = await read("new-members");
      return { data, text: formatNewMembers(data) };
    },
  }),
  lookUp({
    name: "churned_members",
    title: "Members we lost (churn)",
    description:
      "List the members we LOST — cancelled or put on hold — for one month or a range of months within one year. " +
      "Returns names (Last, First), membership revenue, and totals grouped by month, ready to send. " +
      "Use for: who left, who cancelled, members we lost, churn list, lost revenue, how many did we lose. " +
      "month=9 → September only; startMonth=1,endMonth=9 → January through September. " +
      "Omit month and range for year-to-date. year defaults to the current year. " +
      "A range cannot cross a year: for Nov–Feb call twice. Relay names exactly as returned.",
    input: MONTHS_ASKED,
    run: async (args) => {
      const range = askedMonths(args);
      const data = await read("churned-members", rangeQuery(range));
      return { data, text: formatChurned(data, range) };
    },
  }),
  lookUp({
    name: "at_risk",
    title: "At-risk members (now)",
    description:
      "Members at risk of leaving RIGHT NOW — live data for the current month. " +
      "Includes last attendance date AND time. " +
      "Use for: who should I call, who is slipping, at-risk list, who is about to cancel, save list. " +
      "Takes no date parameters; it is always current.",
    run: async () => {
      const data = await read("at-risk");
      return { data, text: `${formatAtRisk(data)}\n\n${liveLine(data)}` };
    },
  }),
  lookUp({
    name: "frequency_alerts",
    title: "Attendance frequency alerts",
    description:
      "Members whose attendance is slipping before they become at-risk: slowing down vs their usual rate, below the healthy weekly rate, " +
      "and new members with few visits. Use for: who is coming less, early warning, attendance dropping, engagement. Live data; takes no date parameters.",
    run: async () => {
      const data = await read("frequency-alerts");
      return { data, text: formatFrequencyAlerts(data) };
    },
  }),
  lookUp({
    name: "member_detail",
    title: "Member details and history",
    description:
      "Get detailed profile for a specific member by ID — status, attendance history with times, payments, at-risk tier. " +
      "Use for: deep dive on a member, full attendance history, when did they last come and at what time, payment history. " +
      "Requires the member ID (numeric).",
    input: {
      memberId: memberNumber("The member number, e.g. '323949' (the other tools print it next to each name)"),
    },
    run: async (args) => {
      const data = await read("member/[id]", {}, args.memberId);
      return { data, text: `${formatMemberDetail(data)}\n\n${liveLine(data)}` };
    },
  }),
  lookUp({
    name: "milestones",
    title: "Class milestones",
    description:
      "Attendance milestones: members who just reached a class-count milestone (last 14 days) and members within 3 classes of the next one. " +
      "Use for: who to celebrate, shout-outs, milestones coming up. scope=all adds every member's class count, classes per week and last class. Live data; takes no date parameters.",
    input: { scope: SCOPE },
    run: async (args) => {
      const data = await read("milestones");
      return { data, text: formatMilestones(data, args.scope) };
    },
  }),
  lookUp({
    name: "celebrations",
    title: "Celebration cards (birthdays)",
    description:
      "Birthday cards waiting to be posted (members with a birthday in the next 14 days, card already rendered), each with its card id, design and whether it has a photo, " +
      "and the cards posted or skipped in the last 30 days, with who did it. " +
      "Use for: whose birthday is coming up, which cards still need posting, did we post X's card. To see a card, pass its id to card_show. Live data; takes no date parameters.",
    run: async () => {
      const data = await read("celebrations");
      return { data, text: formatCelebrations(data) };
    },
  }),
];
