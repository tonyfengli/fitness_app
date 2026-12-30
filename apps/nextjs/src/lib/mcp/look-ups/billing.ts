/**
 * Look-ups about what members pay: who needs chasing, one member charge by charge, and GymMaster's
 * own rows for digging. Wording moved from G1 Bot's tools (ai-crew gym/gym-mcp/server.mjs).
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/prefer-nullish-coalescing -- the gym's pages aren't typed for callers; read.ts checks the fields instead; an empty text falls back too, so || is meant */

import { z } from "zod/v4";

import type { GymTool } from "../gym-mcp";
import type { Json, Read } from "./read";
import { day, lookUp, memberNumber, SCOPE, words } from "./look-up";
import { liveLine, money, pacific, who } from "./wording";

function formatPayments(data: Json, scope: string | undefined) {
  const members = Array.isArray(data?.members) ? data.members : [];
  const attention = members.filter((m: Json) => m.needsAttention);
  const paidUp = members.filter((m: Json) => !m.needsAttention);
  const lines = [`Payments: ${attention.length} of ${members.length} current members need attention`];
  lines.push("(Needs attention = owes money, no card on file, a failed charge never recovered, or a short/missed billing.)");
  for (const m of attention) {
    lines.push("", `- ${who(m)} — ${m.plan}${m.planPrice ? ` ${m.planPrice}` : ""}`);
    if (m.owed > 0) lines.push(`  owes ${money(m.owed)}`);
    if (m.cardStatus === "none") lines.push("  no card on file");
    else lines.push(`  card: ${m.card} (${m.cardStatus})`);
    for (const l of m.ledger ?? []) {
      for (const f of l.failed ?? []) {
        if (!f.recovered) lines.push(`  failed charge ${f.date} ${money(f.amount)} — ${f.reason}, not recovered`);
      }
    }
    for (const g of m.billingGaps ?? []) {
      lines.push(`  ${g.kind} billing on ${g.date}: expected ${money(g.expected)}, charged ${money(g.charged)}`);
    }
    if (m.paidBy) lines.push(`  paid by ${m.paidBy.name}`);
    if (m.nextCharge) lines.push(`  next charge ${m.nextCharge}`);
  }
  lines.push("", `Paid up: ${paidUp.length} members`);
  if (scope === "all") {
    for (const m of paidUp) lines.push(`- ${who(m)} — ${m.plan}, next charge ${m.nextCharge || "?"}`);
  }
  lines.push("", liveLine(data));
  return lines.join("\n");
}

/** Whoever a founder took off the sales list owes what they owe all the same, so an answer about money ends with them. When it can't be read the answer goes out without. */
const whoIsOff = async (read: Read) => {
  const { off } = await read("member-list", { view: "off" }).catch(() => ({ off: [] }));
  const owing = off.filter((m: Json) => m.owes);
  if (!owing.length) return "";
  return `\n\nOFF THE SALES LIST by a founder, until they are put back, and still owing. Asked who owes money, name them like everybody else and say they are off that list: ${owing.map((m: Json) => `${m.name} (member #${m.memberId}) owes ${money(m.owes)}`).join("; ")}`;
};

const BILLING_LISTS: Record<string, string> = {
  all: "Every member's billing position",
  upcoming: "Billed in the next days",
  unusual: "Next bill is not the plan price",
  failed: "A refused or unsent billing attempt in the last 60 days",
  owing: "Members who owe",
  "not-started": "Plan starts in the future (cannot book classes yet)",
  incomplete: "Sign-up started in GymMaster but never completed (no payment taken)",
};

const billLine = (b: Json) =>
  `${b.date}: ${money(b.amount)} — ${b.status}` +
  (b.status.startsWith("billed") ? `, ${money(b.paid)} paid` : "") +
  (b.differsFromPlan ? ` — NOT the plan price ${money(b.planPrice)}` : "") +
  (b.basis === "plan price" && b.status === "upcoming" ? " (plan price; nothing else is posted for that date)" : "");

function billingSummaryLine(m: Json) {
  const plan = m.plans.map((p: Json) => `${p.name}, ${p.priceText || money(p.price)}${p.signupCompleted === false ? " (SIGN-UP NOT COMPLETED)" : ""}`).join(" + ") || "no live plan";
  const next = m.nextBills.map(billLine).join("; ") || (m.signupIncomplete ? "none to rely on (sign-up not completed)" : "no next bill (nothing recurring)");
  return `- ${who(m)} — ${plan}\n  Next bill: ${next}` + (m.flags.length ? `\n  Flags: ${m.flags.join("; ")}` : "");
}

function billingFooter(data: Json) {
  return (
    `Data: live from the new GymMaster account, generated ${pacific(data?._meta?.generatedAt)} (Pacific). ` +
    "Anaheim members with a live plan. The old GymMaster account is not read, so a payment a member made there does not show here."
  );
}

function formatBillingList(data: Json) {
  const members = Array.isArray(data?.members) ? data.members : [];
  const title = BILLING_LISTS[data?.list] ?? "Billing";
  const lines = [`${title}${data?.list === "upcoming" ? ` (${data.days} days, through ${data.until})` : ""}: ${data?.count ?? members.length} of ${data?.total ?? "?"} members`];
  if (!members.length) lines.push("Nobody matches.");
  for (const m of members) lines.push(billingSummaryLine(m));
  lines.push("", billingFooter(data));
  return lines.join("\n");
}

function formatBillingMember(data: Json) {
  if (data?.status === "not_found") return `${data.message}\n${billingFooter(data)}`;
  if (data?.status === "several")
    return [`Several members match. Ask which one, then call again with the member number:`, ...data.matches.map((m: Json) => `- ${who(m)}`)].join("\n");
  const m = data.member;
  const lines = [`Billing for ${who(m)}`];
  for (const p of m.plans)
    lines.push(
      `Plan: ${p.name} — ${p.priceText || money(p.price)}; started ${p.startDate ?? "?"}` +
        (p.started ? "" : " (NOT STARTED: cannot book classes until then)") +
        (p.signupCompleted === false ? " (SIGN-UP NOT COMPLETED: no payment taken; the dates are what GymMaster shows, not a bill to rely on)" : "") +
        `; first payment ${p.firstPayment ?? "none"}; next payment ${p.nextPayment ?? "none"}`,
    );
  if (!m.plans.length) lines.push("Plan: no live plan.");
  lines.push(`Owes (GymMaster's balance): ${money(m.owes)}`);
  if (m.hold) lines.push(`On hold: ${m.hold.from ?? "?"} to ${m.hold.to ?? "?"}`);
  lines.push("", "Next bill:");
  if (!m.nextBills.length) lines.push(m.signupIncomplete ? "  none to rely on: the sign-up was never completed, so GymMaster has not been billing it" : "  none (nothing recurring)");
  for (const b of m.nextBills) {
    lines.push(`  ${billLine(b)}`);
    for (const l of b.lines) lines.push(`    · ${l.what}: ${money(l.charged)}${l.charged < 0 ? " (adjustment)" : ""}`);
  }
  if (m.unpaidCharges.length) {
    lines.push("", "Unpaid charges:");
    for (const u of m.unpaidCharges) lines.push(`  - ${u.date}: ${money(u.amount)} — ${u.what}`);
  }
  lines.push("", `Failed billing attempts, last 60 days (${m.failedCount} on record in all):`);
  if (!m.failedAttempts.length) lines.push("  none");
  for (const a of m.failedAttempts) lines.push(`  - ${a.date}: ${a.status} ${money(a.amount)}${a.reason ? ` — ${a.reason}` : ""}`);
  lines.push("", "Charges, last 60 days and ahead (a negative line is an adjustment, discount, or a charge moved to whoever pays for them):");
  if (!m.charges.length) lines.push("  none");
  for (const l of m.charges) lines.push(`  - ${l.date}${l.future ? " (ahead)" : ""}: ${l.what} — charged ${money(l.charged)}, paid ${money(l.paid)}`);
  lines.push("", "Payments received, last 60 days:");
  if (!m.payments.length) lines.push("  none");
  for (const p of m.payments) lines.push(`  - ${p.date}: ${money(p.amount)}${p.method ? ` (${p.method})` : ""}${p.note ? ` — ${p.note}` : ""}`);
  if (m.flags.length) lines.push("", `Flags: ${m.flags.join("; ")}`);
  lines.push("", billingFooter(data));
  return lines.join("\n");
}

const rawFooter = (data: Json) =>
  `Data: raw from the new GymMaster account, generated ${pacific(data?._meta?.generatedAt)} (Pacific). Anaheim members only, contact details removed. ` +
  "Raw fields are GymMaster's own and can mislead: check a conclusion against the billing tool before stating it as fact.";

const rawValue = (v: unknown) => (v !== null && typeof v === "object" ? JSON.stringify(v) : String(v));

const rawRow = (row: Json) => Object.entries(row).map(([k, v]) => `${k}: ${rawValue(v)}`).join(" | ");

function formatRawCatalog(data: Json) {
  const lines = [data?.status === "not_allowed" ? `${data.message} These can be read:` : "GymMaster reports that can be read (pass report with the number):"];
  for (const r of data?.reports ?? []) lines.push(`- ${r.reportId} ${r.name}: ${r.holds}${r.caution ? ` CAUTION: ${r.caution}` : ""}`);
  lines.push("", `At most ${data?.maxRows ?? 300} rows a call. Narrow with member and the dates.`);
  return lines.join("\n");
}

function formatRawReport(data: Json) {
  if (data?.status !== "ok") return formatRawCatalog(data);
  const lines = [
    `GymMaster report ${data.reportId} (${data.name}), ${data.range.start} to ${data.range.end}` +
      (data.memberId ? `, member #${data.memberId}` : "") +
      `: ${data.returned} of ${data.total} rows` +
      (data.truncated ? " (CUT SHORT: narrow the dates or pass member)" : ""),
    `What it holds: ${data.holds}`,
  ];
  if (data.caution) lines.push(`Caution: ${data.caution}`);
  lines.push("");
  if (!data.rows.length) lines.push("No rows.");
  for (const row of data.rows) lines.push(`- ${rawRow(row)}`);
  lines.push("", rawFooter(data));
  return lines.join("\n");
}

function formatRawMember(data: Json) {
  if (data?.status === "not_found") return data.message;
  const lines = [`GymMaster's raw record for member #${data.memberId}`, "", "Profile:", `  ${data.profile ? rawRow(data.profile) : "none returned"}`, "", `Memberships (${data.memberships.length}):`];
  for (const m of data.memberships) lines.push(`  - ${rawRow(m)}`);
  lines.push(
    "",
    "Reading it: completed false = the sign-up was started and never finished (no payment taken). history true = a past membership. " +
      "upfront is the first-payment amount GymMaster calculated at sign-up; it stays even after the charge is adjusted, so it is NOT what the member will be billed (report 318 is).",
    "",
    rawFooter(data),
  );
  return lines.join("\n");
}

export const billingLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "payments",
    title: "Payment problems",
    description:
      "Paying members whose billing needs attention: money owed, no card on file, failed charges never recovered, " +
      "short or missed billings. Same red flag as the dashboard's Payments view. " +
      "Use for: who owes us, failed payments, billing problems, who has no card, who to chase for payment. " +
      "scope=all also lists everyone who is paid up. Live data; takes no date parameters.",
    input: { scope: SCOPE },
    run: async (args) => {
      const [data, off] = await Promise.all([read("payments"), whoIsOff(read)]);
      return { data, text: formatPayments(data, args.scope) + off };
    },
  }),
  lookUp({
    name: "billing",
    title: "Member billing, charge by charge",
    description:
      "Where a member stands in billing in the new GymMaster account: plan, price and start date, what they owe, the next bill (date and amount, " +
      "and whether it matches the plan price), unpaid charges, refused or unsent billing attempts with GymMaster's reason, and every charge line and payment of the last 60 days. " +
      "Pass member (a member number, or part of a name) for one member in full. " +
      "Or pass list for everyone: upcoming (billed in the next days), unusual (next bill is not the plan price), failed, owing, not-started (plan starts later, so they cannot book classes), incomplete (sign-up started but never finished, no payment taken), all. " +
      "Use for: what will X be charged next, why was X's card refused, why can't X book a class, who is billed this week, is anyone's bill off. " +
      "For the short list of who to chase for payment, use the payments tool. Reads the new account only: a payment made in the old GymMaster account is not here.",
    input: {
      member: words("Member number (e.g. '12345') or part of the name (e.g. 'smith'). Gives the one-member view."),
      list: z.enum(["all", "upcoming", "unusual", "failed", "owing", "not-started", "incomplete"]).optional().describe("A list across all members. Ignored when member is given. Default: all."),
      days: z.number().int().min(1).max(60).optional().describe("For list=upcoming: how many days ahead (default 7)."),
    },
    note:
      "This reads the new GymMaster account only: say so when a member may have paid in the old one. Give the figures and dates as printed. " +
      "A negative charge line is an adjustment, not a refund. A plan that has not started cannot book a class. " +
      "A plan marked SIGN-UP NOT COMPLETED was started in GymMaster and never finished: no payment has been taken and its next payment date is not a bill to rely on, so say that first and do not quote the date as what they will be charged.",
    run: async (args) => {
      const member = args.member?.trim();
      if (member) {
        const data = await read("billing", /^\d+$/.test(member) ? { memberId: member } : { name: member });
        return { data, text: formatBillingMember(data) };
      }
      const [data, off] = await Promise.all([read("billing", { list: args.list ?? "all", days: args.days }), whoIsOff(read)]);
      return { data, text: formatBillingList(data) + off };
    },
  }),
  lookUp({
    name: "gymmaster_report",
    title: "Raw GymMaster report rows",
    description:
      "The raw rows of one GymMaster report (new account, Anaheim members only, contact details removed). Read-only. " +
      "For digging: use it only when the prepared tools (billing, payments, members and the rest) do not show a fact, or show something that does not add up, and you need to see what GymMaster itself holds. " +
      "Call it with no report to see which reports can be read and what each holds. Then pass report (the number), with member and start/end to keep it small. " +
      "Report 318 (charge lines) and 103 (payments) settle most billing questions; 130 (billing attempts) must be asked one day at a time.",
    input: {
      report: z.number().int().min(1).max(9999).optional().describe("Report number from the list. Leave out to get the list."),
      member: memberNumber("Member number: only this member's rows.").optional(),
      start: day("First day, YYYY-MM-DD. Default: 30 days before end."),
      end: day("Last day, YYYY-MM-DD. Default: today."),
      limit: z.number().int().min(1).max(300).optional().describe("Most rows to return (default 100)."),
    },
    note:
      "This is raw data: say so (\"from GymMaster's raw charge lines\") and say what you could not confirm. Raw fields can mislead: `upfront` is what GymMaster calculated at sign-up, not what will be billed; " +
      "report 130 shows one attempt per member per call, so ask one day at a time. Contact details are not in this tool.",
    run: async ({ report, member, start, end, limit }) => {
      const data = await read("gymmaster/report", { reportId: report, memberId: member, start, end, limit });
      return { data, text: formatRawReport(data) };
    },
  }),
  lookUp({
    name: "gymmaster_member",
    title: "One member's raw GymMaster record",
    description:
      "Everything GymMaster holds on one Anaheim member in the new account, as GymMaster stores it: the profile (contact details removed) and every membership with its raw fields " +
      "(start date, first and next payment, payment frequency, price, sign-up fee, upfront, completed, history, cancelled). Read-only. " +
      "For digging, when billing's answer for a member does not add up. Needs the member number (billing or members gives it).",
    input: {
      member: memberNumber("Member number, e.g. '12345'."),
    },
    note: "This is raw data: say so, and say what you could not confirm. `upfront` is what GymMaster calculated at sign-up, not what will be billed. Contact details are not in this tool.",
    run: async ({ member }) => {
      const data = await read("gymmaster/member", { memberId: member });
      return { data, text: formatRawMember(data) };
    },
  }),
];
