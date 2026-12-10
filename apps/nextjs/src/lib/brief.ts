/**
 * The combined brief for outside readers (Instinct's morning brief): payments needing
 * attention, at-risk members, leads waiting on us, and open team tasks, in one answer.
 * Served by /api/agent/brief from a saved copy; rebuilt by /api/cron/retention-lists.
 *
 * Names only, by design: no phone numbers, emails, dollar amounts, member numbers or card
 * details leave through this file. Anything added here must keep to that.
 * Payments and at-risk are taken from their own saved copies, so each section says how old it
 * is (`asOf`); a section that can't be read is null, which a reader treats as unknown.
 */

import { inArray } from "@acme/db";
import { db } from "@acme/db/client";
import { TeamTask, user } from "@acme/db/schema";

import type { PaymentRow } from "~/app/save-calls/types";
import { hasNoCard } from "~/app/save-calls/rules";
import { firstLast } from "./gymmaster-standard";
import { newLeads, waitingLeads } from "./kilo-leads";
import { MAX_AGE_MS, readSaved } from "./saved-list";

const ptDay = (d: Date) => d.toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** A lead with no name in Kilo shows as a phone number or an email: never pass those on */
export function safeName(name: unknown): string {
  const s = String(name ?? "").trim();
  if (!s || s.includes("@") || s.replace(/\D/g, "").length >= 7) return "Unnamed lead";
  return s;
}
/** Free text (a task title): long digit runs and dollar amounts are masked */
const safeText = (s: string) => s.replace(/\$\s?\d[\d,]*(\.\d+)?/g, "$…").replace(/\+?\d[\d\s().-]{6,}\d/g, "…");
const firstName = (name: string | null | undefined) => (name ? name.trim().split(/\s+/)[0] ?? null : null);

function paymentReasons(m: PaymentRow): string[] {
  const reasons: string[] = [];
  if (m.ledger.some((l) => l.failed.some((f) => !f.recovered))) reasons.push("declined charge");
  if (m.signupIncomplete) reasons.push("sign-up not completed");
  if (m.billingGaps.length > 0) reasons.push("short or missed billing");
  if (m.cardCheckFailed) reasons.push("card check failed");
  if (m.owed > 0) reasons.push("balance owing");
  if (hasNoCard(m)) reasons.push("no card on file");
  return reasons;
}

async function paymentsSection() {
  const saved = await readSaved("payments");
  if (!saved || Date.now() - saved.builtAt.getTime() > MAX_AGE_MS) return null;
  const rows = ((saved.data.members as (PaymentRow & { needsAttention?: boolean })[]) ?? []).filter((m) => m.needsAttention);
  return {
    asOf: saved.builtAt.toISOString(),
    needAttention: rows.length,
    members: rows.map((m) => ({
      name: firstLast(m.name),
      reasons: paymentReasons(m),
      lastDeclined: m.ledger.flatMap((l) => l.failed).filter((f) => !f.recovered).map((f) => f.date).sort().pop() ?? null,
      onHold: !!m.onHold,
    })),
  };
}

async function atRiskSection() {
  const saved = await readSaved("at-risk");
  if (!saved || Date.now() - saved.builtAt.getTime() > MAX_AGE_MS) return null;
  const rows = (saved.data.atRiskMembers as { name: string; daysGone: number; statusTier: string }[]) ?? [];
  return {
    asOf: saved.builtAt.toISOString(),
    total: rows.length,
    members: rows.map((m) => ({ name: firstLast(m.name), daysSinceLastVisit: m.daysGone, tier: m.statusTier })),
  };
}

async function leadsSection(now: Date) {
  const [waiting, fresh] = await Promise.all([waitingLeads(), newLeads(ptDay(now))]);
  const days = (at: string) => Math.max(0, Math.floor((now.getTime() - Date.parse(at)) / 86400000));
  const untouched = fresh.rows.filter((r) => !r.firstTouch);
  return {
    asOf: now.toISOString(),
    waitingOnUs: waiting.count,
    rows: waiting.rows.map((r) => ({ name: safeName(r.name), waitingDays: days(r.lastWroteAt), assignedTo: firstName(r.assignedTo), cardClosed: r.closed })),
    newWithNoHandSentTouch: { count: untouched.length, names: untouched.map((r) => safeName(r.name)) },
    notCountedAsLeads: waiting.notLeads.map((r) => ({ name: safeName(r.name), why: r.notLead ?? "" })),
  };
}

async function tasksSection(now: Date) {
  const [tasks, people] = await Promise.all([
    db.select().from(TeamTask).where(inArray(TeamTask.status, ["open", "in_progress", "blocked"])),
    db.select({ id: user.id, name: user.name }).from(user),
  ]);
  const nameOf = new Map(people.map((p) => [p.id, p.name]));
  const today = ptDay(now);
  return {
    asOf: now.toISOString(),
    open: tasks
      .map((t) => {
        const due = t.dueAt ? ptDay(t.dueAt) : null;
        return { owner: firstName(t.ownerId ? nameOf.get(t.ownerId) : null), title: safeText(t.title), due, overdue: !!due && due < today };
      })
      .sort((a, b) => (a.due ?? "9999").localeCompare(b.due ?? "9999")),
  };
}

export async function buildBrief(now = new Date()) {
  const section = async <T>(name: string, run: () => Promise<T>): Promise<T | null> => {
    try {
      return await run();
    } catch (err) {
      console.error(`[brief] ${name} failed:`, (err instanceof Error ? err.message : String(err)).slice(0, 160));
      return null;
    }
  };
  const [payments, atRisk, leads, tasks] = await Promise.all([
    section("payments", paymentsSection),
    section("atRisk", atRiskSection),
    section("leads", () => leadsSection(now)),
    section("tasks", () => tasksSection(now)),
  ]);
  const times = [payments, atRisk, leads, tasks].flatMap((s) => (s ? [s.asOf] : [])).sort();
  return {
    status: payments && atRisk && leads && tasks ? "ok" : "partial",
    builtAt: times[0] ?? now.toISOString(), // the oldest section
    payments,
    atRisk,
    leads,
    tasks,
  };
}
