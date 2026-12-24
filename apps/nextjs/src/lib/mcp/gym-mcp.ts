/**
 * The door for outside assistants (Grok Bot first): the gym's tools over MCP, the format AI
 * apps use to call tools. Served at /api/mcp; this file holds the rules and no data, so they
 * can be tested without a database (gym-mcp.test.ts).
 *
 *  - Each assistant has its own key and its own short list of tools. A tool that isn't on the
 *    list doesn't exist for that key. No key set = nobody gets in.
 *  - Read-only: only add tools that read. One that changes something needs a person's own key.
 *  - Every tool call is written down before it is answered (`record`, which also holds the
 *    hourly limit). If it can't be written down, it isn't answered.
 *  - Logins and cookies are ignored here: only the key counts.
 *  - One question, one answer: nobody can hold a line open (maxSubscriptions: 0).
 */

import { createHash, timingSafeEqual } from "node:crypto";
import { createMcpHandler, fromJsonSchema, McpServer, originValidationResponse } from "@modelcontextprotocol/server";

export interface GymTool {
  name: string;
  title: string;
  description: string;
  input: { type: "object"; properties: Record<string, Record<string, unknown>>; required?: string[] };
  run: (args: Record<string, unknown>) => Promise<string>;
}

export interface Assistant {
  id: string;
  key: string | undefined;
  tools: string[];
  callsPerHour: number;
}

export interface ToolCall {
  who: string;
  tool: string;
  args: Record<string, unknown>;
  from: string | null; // the caller's address
}

/** A mistake in what was asked: the one kind of error whose words are passed on */
export class AskError extends Error {}

const MIN_KEY = 32;
const MAX_BODY = 64 * 1024;
const INSTRUCTIONS =
  "Live, read-only numbers from Elev8 Anaheim's own gym system. Give the numbers exactly as returned and say which dates they cover. " +
  "If a tool returns an error, say so. Never estimate or fill in a number.";

const digest = (text: string) => createHash("sha256").update(text).digest();
const callerAddress = (request?: Request) => request?.headers.get("x-real-ip") ?? null;

export function createGymMcp(options: {
  tools: GymTool[];
  assistants: Assistant[];
  /** Write the call down; answers with the minutes to wait when the hour's calls are used up */
  record: (call: ToolCall, callsPerHour: number) => Promise<number | null>;
  log?: Pick<Console, "info" | "warn">;
}) {
  const { tools, record, log = console } = options;
  const assistants = options.assistants.flatMap((a) => (a.key && a.key.length >= MIN_KEY ? [{ ...a, digest: digest(a.key) }] : []));

  const failed = (text: string) => ({ isError: true, content: [{ type: "text" as const, text }] });

  const handler = createMcpHandler(
    ({ authInfo, requestInfo }) => {
      const who = assistants.find((a) => a.id === authInfo?.clientId);
      const server = new McpServer({ name: "elev8-gym", version: "1.0.0" }, { instructions: INSTRUCTIONS });
      for (const tool of tools) {
        if (!who?.tools.includes(tool.name)) continue;
        server.registerTool(
          tool.name,
          {
            title: tool.title,
            description: tool.description,
            inputSchema: fromJsonSchema<Record<string, unknown>>(tool.input),
            annotations: { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false },
          },
          async (given) => {
            const started = Date.now();
            // Only the inputs this tool has, so nothing else is kept or passed on
            const args = Object.fromEntries(Object.keys(tool.input.properties).flatMap((k) => (given[k] === undefined ? [] : [[k, given[k]]])));
            const done = (result: string) => log.info(`[mcp] ${who.id} ${tool.name} ${result} in ${Date.now() - started} ms`);
            try {
              const wait = await record({ who: who.id, tool: tool.name, args, from: callerAddress(requestInfo) }, who.callsPerHour);
              if (wait) {
                done("over the limit");
                return failed(`Too many questions this hour (the limit is ${who.callsPerHour}). Try again in ${wait} minute${wait === 1 ? "" : "s"}.`);
              }
              const text = await tool.run(args);
              done("answered");
              return { content: [{ type: "text" as const, text }] };
            } catch (err) {
              if (err instanceof AskError) {
                done("asked wrongly");
                return failed(err.message);
              }
              // The reason stays in our log; an outside assistant only learns that it failed
              done(`failed (${(err instanceof Error ? err.message : String(err)).slice(0, 160)})`);
              return failed("The gym system couldn't answer just now. Say so, and don't guess the numbers. Trying again in a few minutes may work.");
            }
          },
        );
      }
      return server;
    },
    { maxSubscriptions: 0, maxRequestBodySize: MAX_BODY, onerror: (err) => log.warn(`[mcp] ${err.message.slice(0, 160)}`) },
  );

  return async function handle(request: Request): Promise<Response> {
    const given = /^Bearer\s+(\S+)$/i.exec(request.headers.get("authorization") ?? "")?.[1];
    const givenDigest = given ? digest(given) : null;
    const who = givenDigest ? assistants.find((a) => timingSafeEqual(a.digest, givenDigest)) : undefined;
    if (!who) {
      log.warn(`[mcp] refused: ${given ? "wrong key" : "no key"} from ${callerAddress(request) ?? "unknown"}`);
      return Response.json({ error: "unauthorized" }, { status: 401, headers: { "WWW-Authenticate": "Bearer", "Cache-Control": "no-store" } });
    }
    // Assistants call from their own servers. A web page calling with a key is refused.
    const fromAPage = originValidationResponse(request, [new URL(request.url).hostname]);
    const response = fromAPage ?? (await handler.fetch(request, { authInfo: { token: "", clientId: who.id, scopes: who.tools } }));

    // Header names only, never values: shows how the assistant connects and whether it says who is asking
    const names = [...request.headers.keys()].filter((h) => !/^(x-vercel|x-forwarded|x-real|forwarded)/.test(h)).join(",");
    log.info(`[mcp] ${who.id} ${request.method} ${response.status} from ${callerAddress(request) ?? "unknown"} (${request.headers.get("user-agent")?.slice(0, 80) ?? "no name"}; ${names})`);
    response.headers.set("Cache-Control", "no-store");
    return response;
  };
}
