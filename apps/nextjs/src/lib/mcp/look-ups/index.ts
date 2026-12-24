/**
 * Every look-up G1 Bot has (ai-crew gym/gym-mcp/server.mjs), for assistants that call the gym app
 * directly. Same data and same wording, so a question gets the same answer from either.
 *
 * Not here: granola_note (saves the meeting it reads), group_chat_recent (needs the Mac Mini), day_of
 * (only feeds the reminder run) and the tools that change something.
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
