/**
 * Archive the old GymMaster account into gymmaster_archive_* (Nov 2026 move to a new account).
 *
 * Reads only. For each report the app uses: one pull per calendar month (1st to last day;
 * GymMaster's end date is inclusive, so months never overlap) and one whole-history pull.
 * Every other report with anything in it, and the lists that aren't reports (the plans, with
 * what each includes): one whole-history pull, which nothing reads, kept because the account is
 * deleted afterwards. Then the staff API profile and membership of everyone the account knows:
 * members, former members and prospects. Re-running replaces a pull with the same report and
 * start date, so a later pass overwrites the partial month and the whole-history pulls. About
 * ten minutes: it leaves room for the live app, which shares the account's limits. What this
 * does not save: the signed agreements and waivers themselves, and member photos.
 *
 * --from YYYY-MM-01 leaves earlier months' pulls as they are (they are already converted and
 * finalized months were computed from them); the whole-history pull is still replaced.
 *
 * Run from apps/nextjs:
 *   npx tsx --env-file=.env.local --tsconfig tsconfig.json scripts/archive-old-gymmaster.ts --pass 1 [--from 2026-11-01] [--end 2026-11-08] [--skip-members] [--only 103,9425,-1]
 */

import { and, eq } from "@acme/db";
import { db, separateDb } from "@acme/db/client";
import { GymMasterArchiveMember, GymMasterArchivePull, GymMasterArchiveRow } from "@acme/db/schema";

import { gymMasterAmount, parseGymMasterDate } from "~/lib/gymmaster-report";
import { fetchOldAccountReport } from "~/lib/gymmaster-sources";

const ACCOUNT = "old";
const HISTORY_START = "2025-01-01"; // whole-history pulls start here; the account's first rows are Dec 2025
const FIRST_MONTH = "2025-12-01";

// Report -> the column that dates a row and the one that holds its amount (when it has them)
const REPORTS: Record<number, { name: string; date?: string; amount?: string }> = {
  1: { name: "members" },
  9: { name: "bookings", date: "Booking Date" },
  13: { name: "owing", amount: "Owe End" },
  103: { name: "payments", date: "Payment Date", amount: "Payment Amount" },
  104: { name: "birthdays" },
  116: { name: "new members", date: "Membership Start Date" },
  130: { name: "billing outcomes", date: "Billing Date", amount: "Amount" },
  311: { name: "failed billing", date: "Billing Date", amount: "Amount" },
  314: { name: "on hold", date: "Date Hold Starts" },
  327: { name: "cancellations", date: "Membership Cancellation Date" },
};

// Every other report that held anything on Jan 1, 2027: all of GymMaster's own list
// (/api/v2/report/standard_report/list) and the numbers up to 400 that aren't on it. Left out:
// the staff's logins, key fobs and access rights (344, 347, 9417), the logs of reports run and
// made (9394, 9433), and the twelve-month summaries, which stop before the start date (9399 to
// 9402, 9407).
const OTHER_REPORTS = [
  2, 4, 5, 6, 8, 10, 11, 12, 14, 30, 32, 33, 101, 102, 109, 110, 112, 114, 115, 119, 122, 126, 127, 128, 129, 131, 132, 133, 134, 135, 136, 137, 138, 140, 141, 142,
  301, 302, 303, 304, 305, 308, 310, 312, 313, 315, 316, 317, 318, 319, 320, 321, 323, 324, 326, 328, 329, 330, 332, 333, 334, 335, 336, 337, 338, 339, 341, 342,
  346, 348, 349, 351, 352, 353, 354, 356, 357, 358, 361, 362, 363, 365, 367, 368, 369, 371, 372, 373, 376,
  9378, 9381, 9382, 9384, 9386, 9387, 9389, 9390, 9392, 9393, 9395, 9398, 9403, 9405, 9406, 9408, 9409, 9410, 9411, 9412, 9413, 9415, 9416, 9418, 9419, 9421, 9424,
  9425, 9432, 9435, 9437, 9439, 9440, 9441, 9442,
];

// What GymMaster keeps as a list and not as a report, saved under numbers of our own, below zero.
// A saved membership only carries its plan's number: the plan list is what gives it a name.
const PLANS = -1;
const LISTS: [id: number, path: string][] = [
  [PLANS, "/membershiptype/"],
  [-2, "/membershiptype/division"],
  [-3, "/resource/"],
  [-4, "/resource/type"],
  [-5, "/company/"],
  [-6, "/visit/door"],
];

const arg = (name: string) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const PASS = Number(arg("pass"));
const END = arg("end") ?? new Date().toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });
const FROM = arg("from"); // first month to (re)pull; earlier months stay untouched
const SKIP_MEMBERS = process.argv.includes("--skip-members");
const ONLY = arg("only")?.split(",").map(Number); // just these reports and lists, and no people
const wanted = (id: number) => !ONLY || ONLY.includes(id);

const ymd = (d: Date) => d.toISOString().slice(0, 10);

/** Calendar months from FIRST_MONTH to END, the last one cut at END */
function months(): Array<[string, string]> {
  const out: Array<[string, string]> = [];
  const d = new Date(`${FIRST_MONTH}T00:00:00Z`);
  while (ymd(d) <= END) {
    const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0));
    if (!FROM || ymd(d) >= FROM) out.push([ymd(d), ymd(last) < END ? ymd(last) : END]);
    d.setUTCMonth(d.getUTCMonth() + 1);
  }
  return out;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * One read after the other with a pause between, because the live app shares the account's
 * limits (160 reports and 400 people lookups every two minutes). A read that fails is tried
 * again in the next window, then stops the run: better no copy than one with holes.
 */
async function patiently<T>(pauseMs: number, read: () => Promise<T>): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    await pause(pauseMs);
    try {
      return await read();
    } catch (err) {
      if (attempt === 4) throw err;
      await pause(45_000);
    }
  }
}

async function savePull(reportId: number, start: string, end: string, rows: Record<string, unknown>[]) {
  const spec = REPORTS[reportId];
  await separateDb().transaction(async (tx) => {
    await tx
      .delete(GymMasterArchivePull)
      .where(
        and(
          eq(GymMasterArchivePull.account, ACCOUNT),
          eq(GymMasterArchivePull.reportId, reportId),
          eq(GymMasterArchivePull.startDate, start),
        ),
      );
    const [pull] = await tx
      .insert(GymMasterArchivePull)
      .values({ account: ACCOUNT, reportId, startDate: start, endDate: end, pass: PASS, rowCount: rows.length })
      .returning({ id: GymMasterArchivePull.id });
    for (let i = 0; i < rows.length; i += 500) {
      await tx.insert(GymMasterArchiveRow).values(
        rows.slice(i, i + 500).map((row) => {
          const date = spec?.date ? parseGymMasterDate(row[spec.date]) : null;
          return {
            pullId: pull!.id,
            reportId,
            memberId: row["Member ID"] != null ? String(row["Member ID"]) : null,
            rowDate: date ? date.toLocaleDateString("en-CA") : null,
            amount: spec?.amount ? gymMasterAmount(row[spec.amount]).toFixed(2) : null,
            data: row,
          };
        }),
      );
    }
  });
}

/** Null only when GymMaster has no such record */
async function staffApi<T>(path: string): Promise<T | null> {
  const baseUrl = process.env.GYMMASTER_BASE_URL;
  const apiKey = process.env.GYMMASTER_STAFF_API_KEY;
  if (!baseUrl || !apiKey) throw new Error("Missing GymMaster staff API configuration");
  return patiently(350, async () => {
    const response = await fetch(`${baseUrl}/api/v3${path}`, { headers: { Accept: "application/json", "X-GM-API-KEY": apiKey } });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`GymMaster staff API error: ${response.status}`);
    return (await response.json()) as T;
  });
}

async function staffList(path: string): Promise<Record<string, unknown>[]> {
  const raw = await staffApi<Record<string, unknown>[] | { result?: Record<string, unknown>[] }>(path);
  return Array.isArray(raw) ? raw : (raw?.result ?? []);
}

/** Everyone the account lists: members, former members and prospects */
async function everyone(): Promise<string[]> {
  const ids = new Set<string>();
  for (let page = 1; ; page++) {
    const before = ids.size;
    for (const m of await staffList(`/member/?type=1&page=${page}&limit=100`)) ids.add(String(m.id));
    if (ids.size === before) return [...ids];
  }
}

const text = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
const dateOnly = (v: unknown) => {
  const d = parseGymMasterDate(v);
  return d ? d.toLocaleDateString("en-CA") : null;
};

async function main() {
  if (!PASS) throw new Error("--pass <number> is required");
  console.log(`Archiving the old account ${FROM ? `from ${FROM} ` : ""}through ${END} (pass ${PASS})`);
  const memberIds = new Set<string>();

  for (const reportId of Object.keys(REPORTS).map(Number).filter(wanted)) {
    const counts: string[] = [];
    for (const [start, end] of [...months(), [HISTORY_START, END] as [string, string]]) {
      const rows = await patiently(1000, () => fetchOldAccountReport(reportId, start, end));
      await savePull(reportId, start, end, rows);
      for (const row of rows) if (row["Member ID"] != null) memberIds.add(String(row["Member ID"]));
      counts.push(`${start === HISTORY_START ? "all" : start.slice(0, 7)} ${rows.length}`);
    }
    console.log(`${reportId} ${REPORTS[reportId]!.name}: ${counts.join(", ")}`);
  }

  let others = 0;
  const otherReports = OTHER_REPORTS.filter(wanted);
  for (const reportId of otherReports) {
    const rows = await patiently(1000, () => fetchOldAccountReport(reportId, HISTORY_START, END));
    await savePull(reportId, HISTORY_START, END, rows);
    others += rows.length;
  }
  console.log(`${otherReports.length} other reports, whole history: ${others} rows`);

  for (const [id, path] of LISTS.filter(([id]) => wanted(id))) {
    const rows = await staffList(path);
    if (!rows.length) throw new Error(`Nothing at ${path}`); // an empty answer must not replace a good copy
    if (id === PLANS) for (const plan of rows) plan.benefits = await staffList(`/membershiptype/${String(plan.id)}/benefit`);
    await savePull(id, HISTORY_START, END, rows);
    console.log(`${id} ${path}: ${rows.length}`);
  }

  if (SKIP_MEMBERS || ONLY) return;
  for (const id of await everyone()) memberIds.add(id);
  console.log(`Profiles for ${memberIds.size} people`);
  let missing = 0;
  for (const memberId of memberIds) {
    const raw = await staffApi<Record<string, unknown> | Record<string, unknown>[]>(`/member/${memberId}`);
    const profile = Array.isArray(raw) ? raw[0] : raw;
    const membership = await staffApi<unknown>(`/member/${memberId}/membership`);
    // No longer in GymMaster: an earlier copy stays as it is
    if (!profile) {
      missing++;
      continue;
    }
    const values = {
      account: ACCOUNT,
      memberId,
      name: [text(profile.firstname), text(profile.surname)].filter(Boolean).join(" ") || null,
      email: text(profile.email),
      phone: text(profile.phonecell) ?? text(profile.phonehome) ?? text(profile.phonework),
      birthday: dateOnly(profile.dob),
      joinedOn: dateOnly(profile.joindate),
      profile,
      membership,
      pass: PASS,
      pulledAt: new Date(),
    };
    await db
      .insert(GymMasterArchiveMember)
      .values(values)
      .onConflictDoUpdate({ target: [GymMasterArchiveMember.account, GymMasterArchiveMember.memberId], set: values });
  }
  console.log(`Profiles saved; ${missing} not found in the staff API`);
}

main().then(
  () => process.exit(0),
  (err) => {
    console.error(err);
    process.exit(1);
  },
);
