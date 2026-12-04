/**
 * Raw, read-only looks into the new GymMaster account (Anaheim only), for the Chief's
 * gym__gymmaster_report and gym__gymmaster_member tools: the way to check a fact that no
 * prepared tool shows. Nothing here can change GymMaster: a report request only reads,
 * and the member calls are GETs.
 *
 * Guard rails:
 *   - only the reports listed below can be asked for
 *   - rows are kept only for Anaheim's member numbers (the account is shared with Costa Mesa)
 *   - contact and identity fields (phone, email, address, birthday, emergency contact, key
 *     fob, photo) are removed from every row and record
 *   - a request returns at most MAX_ROWS rows
 */

import { ANAHEIM, getAnaheimMemberIds, newAccountApi } from "./gymmaster-sources";

type Row = Record<string, unknown>;

/** The reports the Chief may read, with what each holds and what to watch for */
export const RAW_REPORTS: Record<number, { name: string; holds: string; caution?: string }> = {
  1: { name: "Current members", holds: "Plan name, fee, start and end date per member with a live plan in the range." },
  9: { name: "Bookings", holds: "Class and service bookings in the range, with their result (attended, cancelled, no-show)." },
  12: { name: "Starting memberships", holds: "Plans starting in the range: total value, fee, sign-up fee, price description, promotion, discount code, whether the member has incomplete memberships." },
  13: { name: "Owing", holds: "What each owing member owed at the start and end of the range, and their last payment date.", caution: "Only members GymMaster counts as owing appear. An unpaid first charge of an unfinished sign-up is not counted." },
  103: { name: "Payments", holds: "Every payment in the range: amount, method, origin, plan, note." },
  115: { name: "Live plans", holds: "Members with a live plan: start, end, daily charge, days left, future revenue, first payment date." },
  116: { name: "New members", holds: "Members joining in the range: fee, sign-up fee, total paid to date, status, first payment date." },
  127: { name: "Billing fees", holds: "Fee, price description, last payment, billing provider, average payment per day, total plan value." },
  128: { name: "First payment dates", holds: "Join date and first payment date per member with a first payment in the range." },
  130: { name: "Billing attempts", holds: "A billing attempt with its status (SUCCESS, REFUSED, FAILED, NOTSENT), amount and GymMaster's reason.", caution: "Returns ONE attempt per member per request, whatever the range. Ask one day at a time (start = end) to see every attempt." },
  303: { name: "Memberships with state", holds: "Each membership in the range: type, category, start, end, amount, sign-up fee, special conditions, cancel and termination dates, state." },
  311: { name: "Failed billing", holds: "One row per member with failed billing in the range: every failed date, total amount, statuses, reasons, count.", caution: "Amount and Member Owing are totals across the attempts, not the balance. Use report 13 for the balance." },
  314: { name: "Holds", holds: "Holds in the range: start, end, length, fee, reason, whether fees are frozen and entry allowed." },
  318: { name: "Charge lines", holds: "Every charge GymMaster posted in the range, one line each: date, charge name, charged, paid. Includes first charges dated ahead.", caution: "A negative line is an adjustment, a discount, or a charge moved to the member who pays. Lines are not labelled: match them by date and amount. Ordinary future cycles are not posted ahead." },
  327: { name: "Cancellations", holds: "Memberships cancelled in the range." },
  333: { name: "Invoices", holds: "Invoices in the range: number, date, whether emailed, total charged and paid." },
  335: { name: "Revenue per member", holds: "Total revenue per member in the range, with plan and fee." },
};

export const MAX_ROWS = 300;

/** Removed everywhere: contact and identity details the Chief does not need to check a fact */
const PRIVATE = /cell|phone|mobile|email|address|street|suburb|city|phys_|post_?code|zip|custom_fields|bgcolour|birthday|dob|birth|emergency|fob|photo|image|password|token|card|bank|licen[cs]e|ssn/i;

function clean(row: Row): Row {
  const out: Row = {};
  for (const [key, value] of Object.entries(row)) {
    if (key.startsWith("sorted_") || PRIVATE.test(key)) continue;
    if (value === null || value === undefined || value === "") continue;
    out[key] = value;
  }
  return out;
}

const memberIdOf = (row: Row) => {
  const id = row["Member ID"] ?? row["member_id"] ?? row["Member Number"];
  return id == null ? null : String(id);
};

export async function readRawReport(reportId: number, startDate: string, endDate: string, memberId?: string, limit = 100) {
  const [anaheim, data] = await Promise.all([
    getAnaheimMemberIds(),
    newAccountApi<{ result?: Row[] }>("/api/v2/report/standard_report", {
      method: "POST",
      body: JSON.stringify({ report_id: reportId, start_date: startDate, end_date: endDate, company_id: Number(ANAHEIM) }),
    }),
  ]);
  const all = data.result ?? [];
  // A row with a member number must be Anaheim's; a summary row without one is kept
  let rows = all.filter((row) => {
    const id = memberIdOf(row);
    return id === null || anaheim.has(id);
  });
  if (memberId) rows = rows.filter((row) => memberIdOf(row) === memberId);
  const capped = rows.slice(0, Math.min(Math.max(limit, 1), MAX_ROWS));
  return {
    total: rows.length,
    returned: capped.length,
    truncated: capped.length < rows.length,
    columns: capped[0] ? Object.keys(clean(capped[0])) : [],
    rows: capped.map(clean),
  };
}

const unwrap = <T>(value: T | T[] | { result?: T | T[] } | null): T[] => {
  if (value == null) return [];
  if (Array.isArray(value)) return value;
  const inner = (value as { result?: T | T[] }).result;
  if (inner !== undefined) return Array.isArray(inner) ? inner : [inner];
  return [value as T];
};

/** Everything GymMaster holds on one Anaheim member (contact details removed), plus every membership */
export async function readRawMember(memberId: string) {
  const anaheim = await getAnaheimMemberIds();
  if (!anaheim.has(memberId)) return null;
  const [profile, memberships] = await Promise.all([
    newAccountApi<Row | Row[] | { result?: Row | Row[] }>(`/api/v3/member/${memberId}`).catch(() => null),
    newAccountApi<Row[] | { result?: Row[] }>(`/api/v3/member/${memberId}/membership`).catch(() => null),
  ]);
  return {
    profile: unwrap<Row>(profile).map(clean)[0] ?? null,
    memberships: unwrap<Row>(memberships).map(clean),
  };
}
