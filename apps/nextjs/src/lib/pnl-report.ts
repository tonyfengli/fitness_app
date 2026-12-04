/**
 * The monthly P&L for the Chief (gym__pnl), read from the saved months the P&L tab shows
 * (pnl_monthly_snapshot), with the same lines (lib/pnl-lines.ts):
 *   revenue  = Stripe charged net of refunds + QuickBooks other income
 *   expenses = QuickBooks expense categories + Stripe processing fees
 * A month is compared with the month before and with the average of the year's other
 * finished months, and what stands out is flagged by rule. The account lines behind the
 * categories come live from QuickBooks, read-only.
 */

import { and, asc, eq, or } from "@acme/db";
import { db } from "@acme/db/client";
import { PnlMonthlySnapshot } from "@acme/db/schema";

import { pnlLines, type PnlLines } from "./pnl-lines";
import { fetchProfitAndLoss, fetchProfitAndLossDetail } from "./quickbooks";
import { categorizeExpense, type MonthlyReconciliation } from "./revenue-reconciliation";

export const EXPENSE_LABELS: Record<string, string> = {
  advertisingMarketing: "Advertising & marketing",
  contractLabor: "Contract labor",
  appsSoftware: "Apps & software",
  materialsSupplies: "Materials & supplies",
  liabilityInsurance: "Liability insurance",
  utilities: "Utilities",
  repairsMaintenance: "Repairs & maintenance",
  businessLicenses: "Business licenses",
  clientCompensation: "Client compensation",
  other: "Other (QuickBooks accounts that fit no category)",
  stripeFees: "Stripe processing fees",
};

const round = (n: number) => Math.round(n * 100) / 100;
const pct = (part: number, whole: number) => (whole ? Math.round((part / whole) * 1000) / 10 : null);

export interface PnlMonth {
  month: string; // YYYY-MM
  saved: "draft" | "finalized";
  refreshedAt: string;
  quickbooksIncluded: boolean;
  stripeRevenue: number;
  otherIncome: number;
  revenue: number;
  expenses: number;
  netIncome: number;
  marginPercent: number | null;
  /** What landed in the bank from Stripe in the month (QuickBooks books Stripe income by deposit) */
  stripePayouts: number;
  expenseLines: { key: string; label: string; amount: number }[];
}

function toMonth(row: { month: number; year: number; status: string; refreshedAt: Date; data: Record<string, unknown> }): PnlMonth {
  const data = row.data as unknown as MonthlyReconciliation;
  const p: PnlLines = pnlLines(data);
  const { total: _total, ...categories } = p.expenseBreakdown;
  return {
    month: `${row.year}-${String(row.month).padStart(2, "0")}`,
    saved: row.status === "finalized" ? "finalized" : "draft",
    refreshedAt: row.refreshedAt.toISOString(),
    quickbooksIncluded: Boolean(data.quickbooks?.connected),
    stripeRevenue: round(p.stripeRevenue),
    otherIncome: round(p.otherIncome),
    revenue: round(p.allRevenue),
    expenses: round(p.expenses),
    netIncome: round(p.netIncome),
    marginPercent: pct(p.netIncome, p.allRevenue),
    stripePayouts: round(data.payouts ?? 0),
    expenseLines: Object.entries(categories)
      .map(([key, amount]) => ({ key, label: EXPENSE_LABELS[key] ?? key, amount: round(amount as number) }))
      .sort((a, b) => b.amount - a.amount),
  };
}

/** Saved months of a year and the year before (January's "month before" is last December) */
async function savedMonths(year: number): Promise<PnlMonth[]> {
  const rows = await db
    .select()
    .from(PnlMonthlySnapshot)
    .where(or(eq(PnlMonthlySnapshot.year, year), and(eq(PnlMonthlySnapshot.year, year - 1), eq(PnlMonthlySnapshot.month, 12))))
    .orderBy(asc(PnlMonthlySnapshot.year), asc(PnlMonthlySnapshot.month));
  return rows.map(toMonth);
}

export async function pnlYear(year: number) {
  const months = (await savedMonths(year)).filter((m) => m.month.startsWith(String(year)));
  const sum = (pick: (m: PnlMonth) => number) => round(months.reduce((s, m) => s + pick(m), 0));
  const revenue = sum((m) => m.revenue);
  const netIncome = sum((m) => m.netIncome);
  const byNet = [...months].sort((a, b) => b.netIncome - a.netIncome);
  return {
    year,
    months: months.map(({ expenseLines: _lines, ...m }) => m),
    totals: { revenue, expenses: sum((m) => m.expenses), netIncome, marginPercent: pct(netIncome, revenue), otherIncome: sum((m) => m.otherIncome) },
    best: byNet[0]?.month ?? null,
    worst: byNet.at(-1)?.month ?? null,
    drafts: months.filter((m) => m.saved === "draft").map((m) => m.month),
  };
}

export interface PnlLineCompare {
  key: string;
  label: string;
  amount: number;
  monthBefore: number | null;
  /** Average over the year's other finished months */
  usual: number | null;
}

export async function pnlMonth(month: string) {
  const year = Number(month.slice(0, 4));
  const all = await savedMonths(year);
  const current = all.find((m) => m.month === month);
  if (!current) return null;
  const before = all.filter((m) => m.month < month).at(-1) ?? null;
  // "Usual": the year's other finalized months (a draft may be half-booked)
  const others = all.filter((m) => m.month !== month && m.month.startsWith(String(year)) && m.saved === "finalized");
  const usualOf = (pick: (m: PnlMonth) => number) => (others.length ? round(others.reduce((s, m) => s + pick(m), 0) / others.length) : null);
  const lineOf = (m: PnlMonth | null, key: string) => (m ? (m.expenseLines.find((l) => l.key === key)?.amount ?? 0) : null);

  const expenseLines: PnlLineCompare[] = current.expenseLines.map((l) => ({
    ...l,
    monthBefore: lineOf(before, l.key),
    usual: usualOf((m) => lineOf(m, l.key) ?? 0),
  }));

  const flags: string[] = [];
  if (current.saved === "draft") flags.push("The month is a draft: not finalized, so QuickBooks entries may still be missing or change.");
  if (!current.quickbooksIncluded) flags.push("QuickBooks was not connected when this month was last saved: expenses and other income are missing.");
  const withOther = others.filter((m) => m.otherIncome > 0).length;
  if (current.otherIncome === 0 && others.length >= 3 && withOther / others.length >= 0.5)
    flags.push(`No other income is booked, where ${withOther} of the ${others.length} finished months have some (usual: $${usualOf((m) => m.otherIncome)?.toFixed(2)}). Either there was none, or it is not entered in QuickBooks yet.`);
  for (const l of expenseLines) {
    if (l.usual === null || l.key === "stripeFees" || l.key === "other") continue;
    if (l.amount >= l.usual * 1.5 && l.amount - l.usual >= 100) flags.push(`${l.label} is $${l.amount.toFixed(2)}, well above its usual $${l.usual.toFixed(2)}.`);
    if (l.amount === 0 && l.usual >= 100 && others.filter((m) => (lineOf(m, l.key) ?? 0) > 0).length / others.length >= 0.5)
      flags.push(`${l.label} is $0.00, where it is usually about $${l.usual.toFixed(2)}. A bill may not be entered yet.`);
  }
  const other = expenseLines.find((l) => l.key === "other");
  if (other && other.amount >= 100) flags.push(`$${other.amount.toFixed(2)} sits in "Other": QuickBooks accounts that match none of the categories. Ask for the account lines to see what they are.`);
  const usualMargin = usualOf((m) => m.marginPercent ?? 0);
  if (current.marginPercent !== null && usualMargin !== null && Math.abs(current.marginPercent - usualMargin) >= 10)
    flags.push(`Margin is ${current.marginPercent}% against a usual ${usualMargin}%.`);

  const { expenseLines: _own, ...headline } = current;
  return {
    ...headline,
    monthBefore: before && { month: before.month, revenue: before.revenue, expenses: before.expenses, netIncome: before.netIncome, otherIncome: before.otherIncome, stripeRevenue: before.stripeRevenue, marginPercent: before.marginPercent },
    usual: others.length
      ? { months: others.length, revenue: usualOf((m) => m.revenue), expenses: usualOf((m) => m.expenses), netIncome: usualOf((m) => m.netIncome), otherIncome: usualOf((m) => m.otherIncome), marginPercent: usualMargin }
      : null,
    expenseLines,
    flags,
  };
}

/** The QuickBooks accounts behind a month's lines, live, beside the month before */
export async function pnlAccounts(month: string) {
  const range = (ym: string) => {
    const [y, m] = ym.split("-").map(Number) as [number, number];
    return [`${ym}-01`, `${ym}-${String(new Date(Date.UTC(y, m, 0)).getUTCDate()).padStart(2, "0")}`] as const;
  };
  const [y, m] = month.split("-").map(Number) as [number, number];
  const beforeMonth = new Date(Date.UTC(y, m - 2, 1)).toISOString().slice(0, 7);
  const [now, before] = await Promise.all([fetchProfitAndLoss(...range(month)), fetchProfitAndLoss(...range(beforeMonth))]);
  if (!now) return null;

  const beforeBy = new Map([...(before?.income ?? []), ...(before?.expenses ?? [])].map((r) => [r.account, r.amount]));
  const line = (r: { account: string; amount: number }, category: string) => ({
    account: r.account,
    category,
    amount: round(r.amount),
    monthBefore: before ? round(beforeBy.get(r.account) ?? 0) : null,
  });
  const income = now.income.map((r) => line(r, r.account.toLowerCase().includes("stripe") ? "Stripe deposits (the P&L uses Stripe's own charges for this instead)" : "Other income"));
  const expenses = now.expenses.map((r) => line(r, EXPENSE_LABELS[categorizeExpense(r.account)] ?? "Other")).sort((a, b) => b.amount - a.amount);
  // Accounts that had spend the month before and none now
  const seen = new Set(now.expenses.map((r) => r.account));
  const gone = (before?.expenses ?? []).filter((r) => !seen.has(r.account) && r.amount !== 0).map((r) => ({ account: r.account, category: EXPENSE_LABELS[categorizeExpense(r.account)] ?? "Other", monthBefore: round(r.amount) }));
  return {
    month,
    monthBefore: beforeMonth,
    income,
    expenses,
    notThisMonth: gone,
    quickbooksTotals: { income: round(now.totalIncome), expenses: round(now.totalExpenses), netIncome: round(now.netIncome) },
  };
}

const MAX_TRANSACTIONS = 200;

/**
 * The QuickBooks transactions behind the P&L for a date range, live: optionally only the
 * accounts whose name contains `account`, or the lines whose payee or memo contains `vendor`.
 */
export async function pnlTransactions(startDate: string, endDate: string, account?: string, vendor?: string) {
  const detail = await fetchProfitAndLossDetail(startDate, endDate);
  if (!detail) return null;
  const has = (text: string, part?: string) => !part || text.toLowerCase().includes(part.toLowerCase());
  const matching = detail.lines.filter((l) => has(l.path, account) && (has(l.name, vendor) || has(l.memo, vendor)));

  const byAccount = new Map<string, { path: string; account: string; total: number; count: number }>();
  for (const l of matching) {
    const a = byAccount.get(l.path) ?? { path: l.path, account: l.account, total: 0, count: 0 };
    a.total = round(a.total + l.amount);
    a.count++;
    byAccount.set(l.path, a);
  }
  const lines = [...matching].sort((a, b) => a.path.localeCompare(b.path) || a.date.localeCompare(b.date));
  return {
    range: { start: startDate, end: endDate },
    filter: { account: account ?? null, vendor: vendor ?? null },
    accounts: [...byAccount.values()].sort((a, b) => Math.abs(b.total) - Math.abs(a.total)),
    total: matching.length,
    truncated: lines.length > MAX_TRANSACTIONS,
    transactions: lines.slice(0, MAX_TRANSACTIONS),
    // Every account name in the range, so a filter that matched nothing can be corrected
    allAccounts: [...new Set(detail.lines.map((l) => l.path))].sort(),
    reportColumns: detail.columns,
  };
}
