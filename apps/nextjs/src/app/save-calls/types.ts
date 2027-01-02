/**
 * Types for the Save Calls dashboard
 * Tracks retention specialist's daily call activities
 */

import type { Chip, Flag, NextCharge, StoryLine } from "~/lib/payments/rules";

export type CallBlockStatus = "past_due" | "nothing_due" | "to_do" | "deadline_soon";
export type AtRiskTier = "Best odds" | "Fading" | "Long shot" | "Critical";

export interface CallBlock {
  id: string;
  title: string;
  timeLabel: string; // "Already late", "2pm to 2:30pm", "by Fri 8pm"
  description: string;
  count: number;
  total: number;
  doneCount: number;
  status: CallBlockStatus;
  members?: MemberCallItem[];
}

export interface WeeklyVisits {
  week0: number; // current week
  week1: number;
  week2: number;
  week3: number;
  week4: number;
}

export interface MemberCallItem {
  memberId: string;
  name: string;
  membershipType: string;
  monthlyRate: number;
  paidBy?: string | null; // another member pays for their membership
  tenureMonths: number;
  daysGone: number;
  tier: AtRiskTier;
  phone: string | null;
  touchCount: number;
  lastTouchType: string | null; // "call + VM + text"
  lastTouchDate: string | null;
  callDueDate: string | null; // "1d ago", "today"
  lastAttemptResult: string | null; // "No answer, 2d ago"
  frequencyInfo?: string; // For slowing/below-healthy: "50% drop (2.5 → 1.2/wk)"
  planPrice?: string | null; // GymMaster plan price per month, e.g. "$148/mo"
  onboarding?: { daysUncontacted: number; onboardedOn: string | null }; // New members tab: replaces days gone + tier
  weeklyVisits?: WeeklyVisits; // For expandable detail view
  totalVisits?: number; // Total visits in weeks 0-3
  kilo?: { stage: string; url: string } | null; // the member's card on the Kilo retention board
}

export interface DayStats {
  liveConversations: number;
  liveConversationsGoal: number;
  touches: number;
  booked: number;
  swipedBackIn: number;
}

export interface WeeklyGoal {
  target: number;
  current: number;
  deadline: string;
  behindPace: number | null; // e.g., 12 means "behind pace (12)"
}

export interface SaveCallsDayData {
  date: string;
  dayOfWeek: string; // "Thursday"
  owner: string;
  blocks: CallBlock[];
  stats: DayStats;
  weeklyGoal: WeeklyGoal;
}

// Status display config
export const STATUS_CONFIG: Record<CallBlockStatus, {
  label: string;
  textColor: string;
  bgColor: string;
  borderColor: string;
  dotColor: string;
}> = {
  past_due: {
    label: "Past due",
    textColor: "text-red-600",
    bgColor: "bg-red-50",
    borderColor: "border-l-red-500",
    dotColor: "bg-red-500"
  },
  nothing_due: {
    label: "Nothing due",
    textColor: "text-gray-500",
    bgColor: "bg-gray-50",
    borderColor: "border-l-gray-300",
    dotColor: "bg-gray-400"
  },
  to_do: {
    label: "To do",
    textColor: "text-green-600",
    bgColor: "bg-green-50",
    borderColor: "border-l-green-500",
    dotColor: "bg-green-500"
  },
  deadline_soon: {
    label: "Deadline soon",
    textColor: "text-yellow-600",
    bgColor: "bg-yellow-50",
    borderColor: "border-l-yellow-500",
    dotColor: "bg-yellow-500"
  },
};

export const TIER_CONFIG: Record<AtRiskTier, {
  label: string;
  bgColor: string;
  textColor: string;
  borderColor: string;
}> = {
  "Best odds": {
    label: "Best odds",
    bgColor: "bg-green-100",
    textColor: "text-green-700",
    borderColor: "border-l-green-500",
  },
  "Fading": {
    label: "Fading",
    bgColor: "bg-yellow-100",
    textColor: "text-yellow-700",
    borderColor: "border-l-yellow-500",
  },
  "Long shot": {
    label: "Long shot",
    bgColor: "bg-orange-100",
    textColor: "text-orange-700",
    borderColor: "border-l-orange-500",
  },
  "Critical": {
    label: "Critical",
    bgColor: "bg-red-100",
    textColor: "text-red-700",
    borderColor: "border-l-red-500",
  },
};

// Payments tab: one row per person (from /api/agent/payments, built in lib/payments/rows.ts by the rule in lib/payments/rules.ts)
export interface PaymentCharge {
  date: string; // YYYY-MM-DD
  amount: number;
}

export interface PaymentFailure {
  date: string; // YYYY-MM-DD
  amount: number;
  reason: string; // "not enough funds", "card declined", ...
  recovered: boolean; // paid since, the bill was cancelled, or nobody asks for it now (`flag`)
}

export interface PaymentRow {
  memberId: string;
  name: string;
  phone: string | null;
  /** finalized: on the last finalized month's list. below: not on it, with a plan that was signed for or paid */
  section: "finalized" | "below";
  /** On the list of members, and no founder took them off: nobody else can need attention */
  counts: boolean;
  /** owes: a charge in GymMaster is unpaid. not_charged: the sign-up was never finished, so GymMaster doesn't run their bills */
  flag: Flag | null;
  needsAttention: boolean;
  /** Under the name: the plan and its price */
  helper: string;
  next: NextCharge;
  chip: Chip | null;
  story: StoryLine[];
  /** Everything that is unpaid now, also for somebody on hold or off the list (who needs attention is in `flag`) */
  owed: number;
  unpaid: (PaymentCharge & { failed: boolean })[]; // failed: the card was refused; else it was billed and never asked for
  /** The last refusal of what is unpaid now */
  refused: { date: string; reason: string } | null;
  ledger: { month: string; charges: PaymentCharge[]; failed: PaymentFailure[] }[]; // "YYYY-MM", oldest first
  paidBy: { memberId: string; name: string } | null; // another member's card pays for this membership
  plan: string;
  price: string;
  planPrice: string | null; // GymMaster plan price per month, e.g. "$148/mo"
  frequency: string;
  startDate: string;
  nextCharge: string;
  card: string;
  cardStatus: "ok" | "expired" | "none" | "wallet" | "unknown"; // unknown: Stripe lookup failed
  cardLastCharged: string;
  signupIncomplete: boolean;
  onHold: boolean;
  /** Stripe could not be read for this member: a card it refused may be missing from the story */
  cardCheckFailed: boolean;
  /** GymMaster could not be read for this member's plans: plan, price and next charge are missing, not gone */
  plansUnread: boolean;
  /** Always empty: the old bot on the Mac Mini still looks for it */
  billingGaps: never[];
}

// Milestones tab: attended-class count per member (from /api/agent/milestones)
export interface MilestoneRow {
  memberId: string;
  name: string;
  plan: string;
  planPrice: string | null; // GymMaster plan price per month
  phone: string | null;
  classes: number; // attended since counting started (Aug 1, 2026)
  reached: { milestone: number; date: string }[]; // oldest first; date = day of that class
  next: number;
  toGo: number;
  perWeek: number; // average classes per week since counting started
  lastClass: string | null;
}
