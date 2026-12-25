/**
 * The gym's look-ups and task tools for outside assistants, over MCP. POST /api/mcp
 *
 * Access: the assistant's own key ("Authorization: Bearer <key>"), good for this address and
 * its listed tools only. Rules in ~/lib/mcp/gym-mcp; the tools in ~/lib/mcp/look-ups (they only
 * read) and ~/lib/mcp/changes (they act as the key's owner); calls are counted by
 * ~/lib/mcp/calls and traced in Langfuse by ~/lib/mcp/trace.
 *
 * To cut an assistant off: remove its key in Vercel and redeploy (removing the connection on
 * its side works at once).
 */

import { after } from "next/server";

import { recordCall } from "~/lib/mcp/calls";
import { taskTools } from "~/lib/mcp/changes/tasks";
import { createGymMcp } from "~/lib/mcp/gym-mcp";
import { gymLookUps } from "~/lib/mcp/look-ups";
import { readPage } from "~/lib/mcp/look-ups/read";
import { sendTrace } from "~/lib/mcp/trace";
import { recordActivity } from "~/lib/team/activity";
import { founders } from "~/lib/team/people";
import * as tasks from "~/lib/team/tasks";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const tools = [...gymLookUps(readPage), ...taskTools({ ...tasks, founders, recordActivity })];

const handle = createGymMcp({
  tools,
  assistants: [{ id: "grok", owner: "Tony", key: process.env.GROK_MCP_KEY?.trim(), tools: tools.map((tool) => tool.name), callsPerHour: 300 }],
  record: recordCall,
  trace: (call) => after(() => sendTrace(call)),
});

export { handle as DELETE, handle as GET, handle as POST };
