/** For the tests: made-up founders, and a way to ask a tool through the real door (gym-mcp.ts), as Grok does, so inputs and answers are checked too. */

import type { Founder } from "../../team/people";
import type { FinishedCall, GymTool } from "../gym-mcp";
import { createGymMcp } from "../gym-mcp";

export const FOUNDERS: Founder[] = [
  { userId: "u-tony", name: "Tony Example", aliases: [], slackUserId: "U0TONY" },
  { userId: "u-dana", name: "Dana Sample", aliases: ["Dee"], slackUserId: "U0DANA" },
  { userId: "u-sam", name: "Sam Sample", aliases: [], slackUserId: null },
];

interface Content {
  type: string;
  text?: string;
  data?: string;
  mimeType?: string;
}

export function testDoor(tools: GymTool[]) {
  const key = "k".repeat(40);
  const calls: FinishedCall[] = [];
  const handle = createGymMcp({
    tools,
    assistants: [{ id: "grok", owner: "Tony", key, tools: tools.map((t) => t.name), callsPerHour: 1000 }],
    record: () => Promise.resolve(null),
    trace: (call) => void calls.push(call),
    log: { info: () => undefined, warn: () => undefined },
  });
  const send = async (method: string, params: unknown) => {
    const headers = { "content-type": "application/json", accept: "application/json, text/event-stream", authorization: `Bearer ${key}` };
    const text = await (await handle(new Request("https://gym.example/api/mcp", { method: "POST", headers, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) }))).text();
    return (JSON.parse(text.startsWith("{") ? text : (/^data: (.+)$/m.exec(text)?.[1] ?? "null")) as { result: unknown }).result;
  };
  return {
    /** Every call so far, as it goes to Langfuse */
    calls,
    list: async () => ((await send("tools/list", {})) as { tools: { name: string; description: string; annotations: Record<string, boolean> }[] }).tools,
    ask: async (name: string, args: Record<string, unknown> = {}) => {
      const { content, isError = false } = (await send("tools/call", { name, arguments: args })) as { content: Content[]; isError?: boolean };
      return { text: content.find((c) => c.type === "text")?.text ?? "", pictures: content.filter((c) => c.type === "image"), isError };
    },
  };
}
