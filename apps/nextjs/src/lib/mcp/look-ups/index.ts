/**
 * Every look-up G1 Bot has (ai-crew gym/gym-mcp/server.mjs), for assistants that call the gym app
 * directly. Same data and same wording, so a question gets the same answer from either. Ten are only
 * here: what_changed, lead_funnel, lead_pages and lead_fixes, on the gym's history (docs/GYM-HISTORY.md),
 * and call_list, call_list_history, sales_scorecard, lead_insights, member_cards and member_story, on the
 * sales process (docs/SALES-PROCESS.md).
 *
 * The tools that change something, or go with one that does, are in ../changes. Nowhere: group_chat_recent,
 * which reads the founders' iMessage group on the Mac Mini.
 */

import type { GymTool } from "../gym-mcp";
import type { Read } from "./read";
import { billingLookUps } from "./billing";
import { classLookUps } from "./classes";
import { historyLookUps } from "./history";
import { leadLookUps } from "./leads";
import { marketingLookUps } from "./marketing";
import { memberListLookUps } from "./member-list";
import { memberLookUps } from "./members";
import { moneyLookUps } from "./money";
import { retentionLookUps } from "./retention";
import { salesLookUps } from "./sales";
import { teamLookUps } from "./team";

export const gymLookUps = (read: Read): GymTool[] =>
  [memberLookUps, retentionLookUps, historyLookUps, classLookUps, leadLookUps, salesLookUps, memberListLookUps, billingLookUps, moneyLookUps, teamLookUps, marketingLookUps].flatMap((group) => group(read));
