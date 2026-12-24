/**
 * The gym's tools for outside assistants, over MCP. POST /api/mcp
 *
 * Access: the assistant's own key ("Authorization: Bearer <key>"), good for this address and
 * its listed tools only. Rules in ~/lib/mcp/gym-mcp; calls are kept by ~/lib/mcp/calls.
 *
 * To add a tool: write it beside class-attendance-tool.ts, add it to `tools`, and name it in
 * the list of each assistant that may use it. To cut an assistant off: remove its key in Vercel
 * and redeploy (removing the connection on its side works at once).
 */

import { recordCall } from "~/lib/mcp/calls";
import { classAttendanceTool } from "~/lib/mcp/class-attendance-tool";
import { createGymMcp } from "~/lib/mcp/gym-mcp";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const handle = createGymMcp({
  tools: [classAttendanceTool],
  assistants: [{ id: "grok", key: process.env.GROK_MCP_KEY?.trim(), tools: ["class_attendance"], callsPerHour: 60 }],
  record: recordCall,
});

export { handle as DELETE, handle as GET, handle as POST };
