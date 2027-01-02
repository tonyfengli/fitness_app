/**
 * What Stripe says about a member: the card on file, the cards it refused (GymMaster doesn't list every one), and what a card
 * was really charged on a day. Read only.
 */

import Stripe from "stripe";

import type { Refusal } from "./rules";
import { getMatches } from "../gymmaster-sources";
import { pacificToday, shownSince } from "../member-billing";

/** Charges are read this many months back, for the card of somebody who has none saved */
const CARD_MONTHS = 6;

export interface StripeSide {
  card: string;
  cardStatus: "ok" | "expired" | "none" | "wallet" | "unknown"; // unknown: Stripe couldn't be read
  cardLastCharged: string;
  refusals: Refusal[];
  /** Day -> what the card was charged, less what was given back */
  taken: Map<string, number>;
}
const unknown = (card: string): StripeSide => ({ card, cardStatus: "unknown", cardLastCharged: "", refusals: [], taken: new Map() });
export const LOOKUP_FAILED = unknown("Card lookup failed");

/** Every customer by member number, and every charge by customer, the newest first */
interface StripeBook {
  customersByMid: Map<string, Stripe.Customer[]>;
  chargesByCustomer: Map<string, Stripe.Charge[]>;
}

// Stripe's word for a refusal, as a sentence like GymMaster's
const DECLINE_REASONS: Record<string, string> = {
  insufficient_funds: "insufficient funds",
  expired_card: "card expired",
  incorrect_cvc: "incorrect CVC",
  incorrect_number: "incorrect card number",
  lost_card: "card reported lost",
  stolen_card: "card reported stolen",
  processing_error: "processing error",
  authentication_required: "needs authentication",
};
const declineReason = (charge: Stripe.Charge) => DECLINE_REASONS[charge.outcome?.reason ?? charge.failure_code ?? ""] ?? "card declined";

// Gym-local calendar date, so Stripe timestamps line up with GymMaster payment dates
const localDate = (unix: number) => new Date(unix * 1000).toLocaleDateString("en-CA", { timeZone: "America/Los_Angeles" });

/** One retry loop for Stripe reads: a busy or rate-limited answer is asked again, a little later each time */
async function stripeRead<T>(fn: () => Promise<T>): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await fn();
    } catch (err) {
      if (attempt >= 3) throw err;
      await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
    }
  }
}

/**
 * Read the whole account in a handful of paged calls instead of searching per member.
 * (Per-member search hit Stripe's search rate limit and dropped members' declines at random.)
 */
async function loadStripeBook(stripe: Stripe, since: string): Promise<StripeBook> {
  const [customers, charges] = await Promise.all([
    stripeRead(() => stripe.customers.list({ limit: 100 }).autoPagingToArray({ limit: 10000 })),
    stripeRead(() => stripe.charges.list({ limit: 100, created: { gte: Math.floor(Date.parse(`${since}T00:00:00Z`) / 1000) } }).autoPagingToArray({ limit: 10000 })),
  ]);
  const customersByMid = new Map<string, Stripe.Customer[]>();
  for (const c of customers) if (c.metadata?.mid) customersByMid.set(c.metadata.mid, [...(customersByMid.get(c.metadata.mid) ?? []), c]);
  const chargesByCustomer = new Map<string, Stripe.Charge[]>();
  for (const c of charges) {
    const id = typeof c.customer === "string" ? c.customer : c.customer?.id;
    if (!id) continue;
    if (!chargesByCustomer.has(id)) chargesByCustomer.set(id, []);
    chargesByCustomer.get(id)!.push(c);
  }
  return { customersByMid, chargesByCustomer };
}

/**
 * Card on file: the customer's default card, else the newest saved card, else the card (or Link wallet) of the last charge that
 * went through. With the refusals and the charges since `since`.
 */
async function lookUp(stripe: Stripe, book: StripeBook, memberId: string, since: string): Promise<StripeSide> {
  // Stripe customers carry the old account's member number in `mid`; new numbers are matched too
  const oldId = (await getMatches()).newToOld.get(memberId);
  const customers = [memberId, oldId].flatMap((id) => (id ? (book.customersByMid.get(id) ?? []) : []));

  const cards: { id: string; brand: string; last4: string; expYear: number; expMonth: number; created: number }[] = [];
  const defaults = new Set<string>();
  let hasLink = false;
  let lastCharge: Stripe.Charge | null = null;
  const refusals: Refusal[] = [];
  const taken = new Map<string, number>();

  for (const customer of customers) {
    const methods = await stripeRead(() => stripe.customers.listPaymentMethods(customer.id, { limit: 20 }));
    for (const pm of methods.data) {
      if (pm.type === "card" && pm.card) {
        cards.push({ id: pm.id, brand: pm.card.brand, last4: pm.card.last4, expYear: pm.card.exp_year, expMonth: pm.card.exp_month, created: pm.created });
      } else if (pm.type === "link") hasLink = true;
    }
    const dflt = customer.invoice_settings?.default_payment_method;
    if (dflt) defaults.add(typeof dflt === "string" ? dflt : dflt.id);
    for (const c of book.chargesByCustomer.get(customer.id) ?? []) {
      const date = localDate(c.created);
      if (c.status === "succeeded" && (!lastCharge || c.created > lastCharge.created)) lastCharge = c;
      if (date < since) continue;
      if (c.status === "failed") refusals.push({ date, amount: c.amount / 100, reason: declineReason(c) });
      if (c.status === "succeeded") taken.set(date, Math.round((taken.get(date) ?? 0) * 100 + c.amount - c.amount_refunded) / 100);
    }
  }

  const last = lastCharge?.payment_method_details;
  const lastDate = lastCharge ? new Date(lastCharge.created * 1000).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "America/Los_Angeles" }) : "";
  const cardLastCharged = last?.type === "card" && last.card ? `•${last.card.last4} on ${lastDate}` : last?.type === "link" ? `Link on ${lastDate}` : "";
  const found = { cardLastCharged, refusals, taken };

  let pick = cards.find((c) => defaults.has(c.id)) ?? cards.sort((a, b) => b.created - a.created)[0];
  if (!pick && last?.type === "card" && last.card) pick = { id: "", brand: last.card.brand ?? "card", last4: last.card.last4 ?? "", expYear: last.card.exp_year ?? 0, expMonth: last.card.exp_month ?? 0, created: 0 };
  if (pick) {
    const now = new Date();
    const expired = pick.expYear < now.getFullYear() || (pick.expYear === now.getFullYear() && pick.expMonth < now.getMonth() + 1);
    const brand = pick.brand.charAt(0).toUpperCase() + pick.brand.slice(1);
    const exp = `${String(pick.expMonth).padStart(2, "0")}/${String(pick.expYear).slice(2)}`;
    return { card: `${brand} •${pick.last4} exp ${exp}${expired ? " EXPIRED" : ""}`, cardStatus: expired ? "expired" : "ok", ...found };
  }
  if (hasLink || last?.type === "link") return { card: "Stripe Link wallet (no card digits)", cardStatus: "wallet", ...found };
  return { card: "No card", cardStatus: "none", ...found };
}

/** Reads the account once, and answers for one member at a time, with the refusals and charges since a day. What can't be read never stops the list. */
export async function openStripe(since: string): Promise<(memberId: string) => Promise<StripeSide>> {
  const key = process.env.STRIPE_SECRET_KEY;
  if (!key) return () => Promise.resolve(unknown("Stripe not configured"));
  const stripe = new Stripe(key, { apiVersion: "2024-12-18.acacia" as Stripe.LatestApiVersion, maxNetworkRetries: 3 });
  const book = await loadStripeBook(stripe, shownSince(pacificToday(), CARD_MONTHS)).catch((err) => {
    console.error("[payments] Stripe account read failed:", err);
    return null;
  });
  if (!book) return () => Promise.resolve(LOOKUP_FAILED);
  return (memberId) =>
    lookUp(stripe, book, memberId, since).catch((err) => {
      console.error(`[payments] Stripe lookup failed for ${memberId}:`, err);
      return LOOKUP_FAILED;
    });
}
