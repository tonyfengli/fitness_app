/**
 * Every look-up G1 Bot has (ai-crew gym/gym-mcp/server.mjs), for assistants that call the gym app
 * directly. Same data and same wording, so a question gets the same answer from either.
 *
 * The tools that change something, or go with one that does, are in ../changes. Nowhere: group_chat_recent,
 * which reads the founders' iMessage group on the Mac Mini.
 */

import type { GymTool } from "../gym-mcp";
import type { Read } from "./read";
import { billingLookUps } from "./billing";
import { classLookUps } from "./classes";
import { leadLookUps } from "./leads";
import { marketingLookUps } from "./marketing";
import { memberLookUps } from "./members";
import { moneyLookUps } from "./money";
import { retentionLookUps } from "./retention";
import { teamLookUps } from "./team";

export const gymLookUps = (read: Read): GymTool[] =>
  [memberLookUps, retentionLookUps, classLookUps, leadLookUps, billingLookUps, moneyLookUps, teamLookUps, marketingLookUps].flatMap((group) => group(read));
