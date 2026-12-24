/**
 * Look-ups about the gym's money: monthly KPIs, P&L, Stripe payouts, and billed against charged.
 * Wording moved from G1 Bot's tools (ai-crew gym/gym-mcp/server.mjs).
 */

/* eslint-disable @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-argument, @typescript-eslint/no-unsafe-return, @typescript-eslint/prefer-nullish-coalescing -- the gym's pages aren't typed for callers; read.ts checks the fields instead; an empty text falls back too, so || is meant */

import { z } from "zod/v4";

import type { GymTool } from "../gym-mcp";
import type { MonthRange } from "./look-up";
import type { Json, Read } from "./read";
import { aMonth, askedMonths, lookUp, MONTHS_ASKED, rangeLabel, rangeQuery, words } from "./look-up";
import { isObj, kvLines, money, monthLabel, monthName, pacific, signed, topLevelLines } from "./wording";

function formatMonthlySummary(data: Json, r: MonthRange) {
  const lines = [`Monthly summary, ${rangeLabel(r)}`];
  if (!Array.isArray(data?.months)) {
    // Single month: the response is the month itself
    lines.push(...topLevelLines(data));
    return lines.join("\n");
  }
  const { months, trends, ...rest } = data;
  lines.push(...topLevelLines(rest));
  // First → last month changes sit one level deeper; print them so the model quotes them instead of subtracting
  for (const [label, changes] of Object.entries(trends ?? {})) {
    if (isObj(changes)) lines.push(`  change ${label}:`, ...kvLines(changes).map((l) => `  ${l}`));
  }
  if (Array.isArray(trends?.churnTrend)) {
    lines.push("  churn by month:", ...trends.churnTrend.map((t: Json) => `    ${t.month}: ${t.churnRate ?? "—"}%${t.judgment ? ` (${t.judgment})` : ""}`));
  }
  for (const m of months) {
    const name = m.monthName ?? monthName(m.month);
    lines.push("", `${name} ${data.year ?? ""}`.trim());
    lines.push(...topLevelLines(m).filter((l) => !/^\s+(month|monthName):/.test(l)));
  }
  return lines.join("\n");
}

const pctText = (n: number | null | undefined) => (n === null || n === undefined ? "—" : `${n}%`);

const versus = (now: number, was: number | null | undefined) => (was === null || was === undefined ? "" : ` (${signed(Math.round((now - was) * 100) / 100)})`);

function pnlFooter(data: Json) {
  return (
    `Data: generated ${pacific(data?._meta?.generatedAt)} (Pacific), from the saved P&L months. Revenue = Stripe charges net of refunds + QuickBooks other income; ` +
    "expenses = QuickBooks expense categories + Stripe's fees. A saved month is as fresh as its last refresh on the dashboard, and only as complete as the bookkeeping in QuickBooks."
  );
}

function formatPnlYear(data: Json) {
  const lines = [`P&L ${data.year}: revenue ${money(data.totals.revenue)}, expenses ${money(data.totals.expenses)}, net income ${money(data.totals.netIncome)} (margin ${pctText(data.totals.marginPercent)})`];
  if (!data.months?.length) lines.push("No saved months.");
  for (const m of data.months ?? [])
    lines.push(
      `- ${monthLabel(m.month)}: revenue ${money(m.revenue)} (Stripe ${money(m.stripeRevenue)} + other ${money(m.otherIncome)}), expenses ${money(m.expenses)}, net ${money(m.netIncome)}, margin ${pctText(m.marginPercent)}` +
        (m.saved === "draft" ? " — DRAFT" : "") +
        (m.quickbooksIncluded ? "" : " — NO QUICKBOOKS DATA"),
    );
  lines.push("");
  if (data.best) lines.push(`Best net income: ${monthLabel(data.best)}. Lowest: ${monthLabel(data.worst)}.`);
  if (data.drafts?.length) lines.push(`Not finalized: ${data.drafts.map(monthLabel).join(", ")}. Treat as provisional.`);
  lines.push("Call again with month (YYYY-MM) for one month line by line.", "", pnlFooter(data));
  return lines.join("\n");
}

function formatPnlMonth(data: Json) {
  if (data?.status === "not_found") return data.message;
  const b = data.monthBefore;
  const u = data.usual;
  const lines = [
    `P&L ${monthLabel(data.month)} — ${data.saved === "draft" ? "DRAFT (not finalized)" : "final"}, last refreshed ${pacific(data.refreshedAt)}`,
    `Revenue: ${money(data.revenue)} = Stripe ${money(data.stripeRevenue)} + other income ${money(data.otherIncome)}`,
    `Expenses: ${money(data.expenses)}`,
    `Net income: ${money(data.netIncome)} (margin ${pctText(data.marginPercent)})`,
    "",
  ];
  if (b) lines.push(`Month before (${monthLabel(b.month)}): revenue ${money(b.revenue)}${versus(data.revenue, b.revenue)}, expenses ${money(b.expenses)}${versus(data.expenses, b.expenses)}, net ${money(b.netIncome)}${versus(data.netIncome, b.netIncome)}. The bracket is this month minus that one.`);
  if (u) lines.push(`Usual (average of the year's ${u.months} other finalized months): revenue ${money(u.revenue)}, expenses ${money(u.expenses)}, net ${money(u.netIncome)}, margin ${pctText(u.marginPercent)}, other income ${money(u.otherIncome)}.`);
  lines.push("", "Expenses, largest first (this month | month before | usual):");
  for (const l of data.expenseLines) {
    if (!l.amount && !l.monthBefore && !l.usual) continue;
    lines.push(`- ${l.label}: ${money(l.amount)} | ${l.monthBefore === null ? "—" : money(l.monthBefore)} | ${l.usual === null ? "—" : money(l.usual)}`);
  }
  lines.push("", `Stripe paid out ${money(data.stripePayouts)} to the bank in the month (QuickBooks books Stripe income by deposit, so its own income figure follows payouts, not charges).`);
  if (data.flags?.length) {
    lines.push("", "What stands out (by rule, not judgement):");
    for (const f of data.flags) lines.push(`- ${f}`);
  }
  if (data.accounts) {
    const a = data.accounts;
    lines.push("", `QuickBooks accounts, live (this month | ${monthLabel(a.monthBefore)}):`, "Income:");
    for (const r of a.income) lines.push(`- ${r.account}: ${money(r.amount)} | ${r.monthBefore === null ? "—" : money(r.monthBefore)} — ${r.category}`);
    if (!a.income.length) lines.push("- none");
    lines.push("Expenses:");
    for (const r of a.expenses) lines.push(`- ${r.account}: ${money(r.amount)} | ${r.monthBefore === null ? "—" : money(r.monthBefore)} — ${r.category}`);
    if (!a.expenses.length) lines.push("- none");
    if (a.notThisMonth?.length) {
      lines.push(`Had spend in ${monthLabel(a.monthBefore)}, nothing this month:`);
      for (const r of a.notThisMonth) lines.push(`- ${r.account}: ${money(r.monthBefore)} — ${r.category}`);
    }
    lines.push(`QuickBooks' own totals for the month: income ${money(a.quickbooksTotals.income)}, expenses ${money(a.quickbooksTotals.expenses)}, net ${money(a.quickbooksTotals.netIncome)}. These differ from the P&L above because QuickBooks counts Stripe by deposit, and a deposit arrives after Stripe has taken its fees and any refunds.`);
  } else if (data.accountsNote) lines.push("", data.accountsNote);
  else lines.push("", "For the QuickBooks accounts behind these lines, call again with accounts: true.");
  lines.push("", pnlFooter(data));
  return lines.join("\n");
}

function formatPnlTransactions(data: Json) {
  if (data?.status === "unavailable") return data.message;
  const f = data.filter;
  const lines = [
    `QuickBooks transactions, ${data.range.start} to ${data.range.end}` + (f.account ? `, accounts matching "${f.account}"` : "") + (f.vendor ? `, payee or memo matching "${f.vendor}"` : "") + `: ${data.total} transactions`,
  ];
  if (!data.total) {
    lines.push("Nothing matches.", "", "Accounts with transactions in the range:");
    for (const a of data.allAccounts ?? []) lines.push(`- ${a}`);
    if (!data.allAccounts?.length) lines.push(`- none read (report columns: ${(data.reportColumns ?? []).join(", ") || "none"})`);
  } else {
    lines.push("", "By account:");
    for (const a of data.accounts) lines.push(`- ${a.path}: ${money(a.total)} in ${a.count}`);
    lines.push("", "Transactions (date | payee | amount | type | memo):");
    let path = "";
    for (const t of data.transactions) {
      if (t.path !== path) lines.push(`${t.path}:`);
      path = t.path;
      lines.push(`  - ${t.date} | ${t.name || "no payee"} | ${money(t.amount)} | ${t.type}${t.number ? ` #${t.number}` : ""}${t.memo ? ` | ${t.memo}` : ""}`);
    }
    if (data.truncated) lines.push(`(first ${data.transactions.length} shown: narrow with account or vendor)`);
  }
  lines.push("", `Data: live from QuickBooks (Profit and Loss Detail), generated ${pacific(data?._meta?.generatedAt)} (Pacific). Only what is entered in QuickBooks appears.`);
  return lines.join("\n");
}

function formatPayouts(data: Json) {
  if (data?.status === "not_found") return data.message;
  const e = data.earned;
  const lines = [
    `Stripe to the bank, ${monthLabel(data.month)}${data.inProgress ? " (month in progress)" : ""}`,
    `Held in Stripe at the start of the month: ${money(data.heldAtStart)}`,
    `+ Earned in the month: ${money(e.net)} = charges ${money(e.charges)} (${e.chargeCount}) less refunds ${money(e.refunds)}, less Stripe's fees ${money(e.fees)}` + (e.other ? `, and other movements ${signed(e.other)}` : ""),
    `- Sent to the bank: ${money(data.sent.total)} in ${data.sent.count} payouts`,
    `= Held in Stripe at the end of the month: ${money(data.heldAtEnd)}` + (data.heldSince ? (data.heldSince.startsWith("before") ? " (part of it earned before the month began)" : ` (earned from about ${data.heldSince} on)`) : ""),
    "",
  ];
  if (e.otherList?.length) {
    lines.push("Other movements (neither a charge nor a refund):");
    for (const o of e.otherList)
      lines.push(
        `- ${o.day}: ${o.type} ${signed(o.amount)}${o.fee ? `, plus a ${money(o.fee)} Stripe fee` : ""} (net ${signed(o.net)}) — ${o.description}` +
          (o.who || o.chargedOn ? ` — the charge${o.who ? ` by ${o.who}` : ""}${o.chargedOn ? ` was made ${o.chargedOn}` : ""}` : "") +
          (o.dispute ? ` — dispute status: ${o.dispute}` : ""),
      );
    lines.push("These are not in the P&L tab's revenue or fees: the tab counts charges, refunds and the fees on charges only.", "");
  }
  lines.push("Payouts sent in the month (sent | arrives | amount):");
  if (!data.sent.list.length) lines.push("- none yet");
  for (const p of data.sent.list) lines.push(`- ${p.sent} | ${p.arrival} | ${money(p.amount)}${p.status !== "paid" ? ` (${p.status})` : ""}${p.sentBy === "by hand" ? " — sent by hand" : ""}`);
  lines.push(
    "",
    `Arrived in the bank in the month (the P&L tab's Payouts figure): ${money(data.arrivedInBank.total)} in ${data.arrivedInBank.count} payouts` +
      (data.arrivedInBank.sentThisMonthArrivingLater ? `; ${money(data.arrivedInBank.sentThisMonthArrivingLater)} sent this month arrives the month after` : "") + ".",
  );
  if (data.nextPayouts?.length) lines.push(`Where the month-end balance went: ${data.nextPayouts.map((p: Json) => `${money(p.amount)} sent ${p.sent}`).join(", ")}.`);
  else if (data.heldAtEnd > 0.005) lines.push(`No payout has been sent since. Held in Stripe right now: ${money(data.heldNow)}.`);
  lines.push(
    "",
    "Why charged and paid out differ: Stripe pays out on a weekly schedule, so each month pays out part of the month before and leaves its own last days for the next. No money is missing when start + earned - sent = end, which is how these figures are built.",
    "",
    `Data: live from Stripe (G1 Fitness account), generated ${pacific(data?._meta?.generatedAt)} (Pacific). Balances are worked back from today's Stripe balance.`,
  );
  return lines.join("\n");
}

function reconciliationFooter(data: Json) {
  return (
    `Data: generated ${pacific(data?._meta?.generatedAt)} (Pacific). Billed = GymMaster payments collected through billing or Stripe (both GymMaster accounts during the move); ` +
    "Charged = succeeded charges in the G1 Fitness Stripe account. Both net of refunds, before Stripe's fees. QuickBooks and bank deposits are not part of this check."
  );
}

function formatReconciliationYear(data: Json) {
  const lines = [`Billed vs Charged, ${data.year} (the P&L table's saved months)`];
  if (!data.months?.length) lines.push("No saved months.");
  for (const m of data.months ?? [])
    lines.push(`- ${monthLabel(m.month)}: billed ${money(m.billed)}, charged ${money(m.charged)}, gap ${signed(m.gap)} — ${m.status}`);
  lines.push(
    "",
    data.open?.length ? `Months that do not agree: ${data.open.map(monthLabel).join(", ")}. Call again with month (YYYY-MM) to see why.` : "Every finished month agrees.",
    "Saved figures: the current month and a month refreshed long ago can be behind. The month view is live.",
    "",
    reconciliationFooter(data),
  );
  return lines.join("\n");
}

function formatReconciliationMonth(data: Json) {
  if (data?.status === "not_found") return data.message;
  const lines = [
    `Billed vs Charged, ${monthLabel(data.month)} — ${data.tableStatus}`,
    `Billed (GymMaster): ${money(data.billed.net)} from ${data.billed.payments} payments` + (data.billed.refunds ? ` (${money(data.billed.gross)} less ${money(data.billed.refunds)} refunded)` : ""),
    `Charged (Stripe): ${money(data.charged.net)} from ${data.charged.charges} charges` + (data.charged.refunds ? ` (${money(data.charged.gross)} less ${money(data.charged.refunds)} refunded)` : ""),
    `Gap (Charged minus Billed): ${signed(data.gap)}`,
    "",
  ];
  if (!data.items.length) lines.push("Nothing is left over: every payment pairs with a Stripe charge.");
  else lines.push("What makes up the gap:");
  data.items.forEach((i: Json, n: number) => {
    lines.push(
      `${n + 1}. ${signed(i.effect)} — ${i.kind}` +
        (i.who ? ` — ${i.who}${i.memberId ? ` (member #${i.memberId})` : ""}` : "") +
        (i.timingOnly ? " — TIMING ONLY: the neighbouring month shows the opposite, no money is missing" : ""),
      `   Why: ${i.why}`,
    );
    for (const l of i.lines) lines.push(`   · ${l.date}: ${money(l.amount)} — ${l.what}${l.otherDate ? ` (the other side has it on ${l.otherDate})` : ""}`);
  });
  lines.push(
    "",
    `The parts add up to ${signed(Math.round((data.gap - data.unexplained) * 100) / 100)}. Unexplained: ${money(Math.abs(data.unexplained))}` +
      (Math.abs(data.unexplained) >= 0.01
        ? " — say so; this part has no known cause yet."
        : data.items.some((i: Json) => /no Stripe charge found|no GymMaster payment/.test(i.kind))
          ? " (every dollar is placed, but a line above with no matching charge or payment still has no known cause: say so)."
          : " (the gap is fully explained)."),
    `Everything else pairs one to one: ${data.paired.payments} payments, ${money(data.paired.amount)}.`,
  );
  if (data.inProgress) lines.push("The month is still in progress, so these figures will move.");
  lines.push("", reconciliationFooter(data));
  return lines.join("\n");
}

export const moneyLookUps = (read: Read): GymTool[] => [
  lookUp({
    name: "monthly_summary",
    title: "Monthly KPIs",
    description:
      "Monthly KPIs for one month or a range within one year, as on the KPI dashboard: members, new, lost (holds count), churn, " +
      "GymMaster revenue split into recurring (Classes + Open Gym) and one-off PT, ARM and ARM (Classes), " +
      "the founders' judgment for each (fine / watch / act), and the change vs last month. A range adds first → last month changes. " +
      "Use for: how are we doing, members, churn, revenue, ARM, compare months, why did revenue or ARM move, is it concerning. " +
      "Omit month and range for year-to-date. Same year rules as churned_members.",
    input: MONTHS_ASKED,
    run: async (args) => {
      const range = askedMonths(args);
      const data = await read("monthly-summary", rangeQuery(range));
      return { data, text: formatMonthlySummary(data, range) };
    },
  }),
  lookUp({
    name: "pnl",
    title: "Monthly P&L: revenue, expenses, net income",
    description:
      "The gym's profit and loss, as on the dashboard's P&L tab. Pass year (or nothing) for every month's revenue, expenses, net income and margin, with the year's totals. " +
      "Pass month (YYYY-MM) for one month line by line: revenue split into Stripe and other income, each expense category beside the month before and the usual, and what stands out. " +
      "Add accounts: true to see the QuickBooks accounts behind the lines, live, beside the month before (what the 'Other' bucket is, which account moved, what is missing). " +
      "Add transactions: true for the single QuickBooks transactions behind the lines (date, payee, amount, memo), for a month or a whole year; narrow with account (part of an account name) or vendor (part of a payee or memo): which bill made utilities jump, what did we pay a vendor this year. " +
      "Use for: how did we do in November, what did we spend, why were expenses up, what's in Other, is the month finalized, best and worst month, margin. " +
      "For members, churn and ARM use monthly_summary; for why GymMaster and Stripe differ use reconciliation.",
    input: {
      month: aMonth("One month, YYYY-MM (e.g. '2026-11')."),
      year: z.number().int().min(2025).max(2100).optional().describe("A year's months at a glance. Default: this year. Ignored when month is given."),
      accounts: z.boolean().optional().describe("With month: also read the QuickBooks accounts behind the lines (live, a few seconds slower)."),
      transactions: z.boolean().optional().describe("The QuickBooks transactions behind the lines, live. With month: that month. Without: the whole year (pass account or vendor to keep it small)."),
      account: words("With transactions: only accounts whose name contains this (e.g. 'utilit', 'software')."),
      vendor: words("With transactions: only lines whose payee or memo contains this."),
    },
    note:
      "Give the three headline numbers first, then the two or three lines that actually moved, each with its amount and what it is compared with. " +
      "Say when a month is a draft: its figures are provisional, and a line at $0 or a missing income line may only mean the bookkeeping is not entered yet, so offer that reading and do not call it a saving. " +
      "The \"what stands out\" lines are computed by rule: say what they show and leave the judgement (is it a problem) to the founder unless asked. Net income counts only what is booked in QuickBooks. " +
      "From a transaction list, name the transaction that explains the move, and say so when nothing in the list does. For GymMaster against Stripe use reconciliation.",
    run: async ({ month, year, accounts, transactions, account, vendor }) => {
      if (transactions) {
        const data = await read("pnl", { month, year: month ? undefined : year, transactions: 1, account, vendor });
        return { data, text: formatPnlTransactions(data) };
      }
      const data = await read("pnl", month ? { month, accounts: accounts ? 1 : undefined } : { year });
      return { data, text: data.view === "year" ? formatPnlYear(data) : formatPnlMonth(data) };
    },
  }),
  lookUp({
    name: "payouts",
    title: "Stripe to the bank: charged vs paid out",
    description:
      "For one month, how what Stripe charged became what reached the bank: the balance held in Stripe at the start, what the month earned (charges less refunds and Stripe's fees), each payout sent, and what was still held at the end, with where that went. " +
      "Also lists anything that is neither a charge nor a refund, such as a chargeback (dispute) and its fee, with whose charge it was and the dispute's status. " +
      "Use for: why did we charge $6,200 in September but only $3,800 hit the bank, where is the money, when is the next payout, how much is sitting in Stripe, did we get a chargeback, what did Stripe take in fees.",
    input: {
      month: aMonth("The month, YYYY-MM. Default: this month."),
    },
    note:
      "Explain a gap as the four lines printed (start + earned - sent = end): Stripe pays out weekly, so a month's last days land in the next month, and that is timing, not missing money. " +
      "Always mention a chargeback (a member disputing a charge with their bank) when one is listed, since the P&L tab's revenue and fees do not include it, and give its status as Stripe states it without guessing the outcome.",
    run: async (args) => {
      const data = await read("payouts", { month: args.month });
      return { data, text: formatPayouts(data) };
    },
  }),
  lookUp({
    name: "reconciliation",
    title: "Billed vs Charged: why a month's GymMaster and Stripe figures differ",
    description:
      "The P&L table's Billed (GymMaster) against Charged (Stripe). Pass month (YYYY-MM) for the reason behind that month's gap: every GymMaster payment is paired with a Stripe charge, " +
      "and what is left is named, person by person, with the cause: a payment counted in one month and charged in another (timing, cancels out), money Stripe collected that the app leaves out of Billed (for example a purchase by someone from another club), " +
      "a payment with no Stripe charge, a Stripe charge with no payment, or a refund on one side only. It also says how much of the gap is still unexplained. " +
      "Pass year (or nothing) for every month's billed, charged, gap and whether they agree. " +
      "Use for: why is November open, what is the $105 discrepancy, which months don't reconcile, did Stripe take money GymMaster doesn't show.",
    input: {
      month: aMonth("One month, YYYY-MM (e.g. '2026-11'): the gap explained."),
      year: z.number().int().min(2025).max(2100).optional().describe("A year's months at a glance. Default: this year. Ignored when month is given."),
    },
    note:
      "Answer the way this is laid out: the gap first, then each part with its amount and who it is, then that the parts add up (do the sum in the answer). Separate the three kinds plainly: " +
      "timing (counted in one month, charged in another: the neighbouring month shows the opposite and no money is missing); money Stripe collected that is not counted as Anaheim's (say whose it is, that the fix is in GymMaster, and that handing it back is the partners' call); " +
      "and unexplained (say it is unexplained; never invent a cause). Say what is certain (the money is in Stripe, GymMaster lists the payment) apart from what is inferred (why GymMaster routed it that way). " +
      "To go deeper on one person, follow with gymmaster_member and gymmaster_report (103 payments, 318 charge lines). This covers GymMaster against Stripe only: QuickBooks and bank deposits are not in it, so say so if asked whether the books match the bank.",
    run: async ({ month, year }) => {
      const data = await read("reconciliation", month ? { month } : { year });
      return { data, text: data.view === "year" ? formatReconciliationYear(data) : formatReconciliationMonth(data) };
    },
  }),
];
