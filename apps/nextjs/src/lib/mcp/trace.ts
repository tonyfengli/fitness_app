/**
 * Sends every finished call to Langfuse, where G1 Bot's traces already are, so Claude Code can look
 * up what an assistant asked, what it was told and how long it took. One trace per call; the calls
 * of one chat share a session. An assistant's own words and thinking never reach us, so they aren't here.
 * Left out: a routine's checks for new meeting notes and new texts of a shift (`onlyWatching`).
 *
 * Plain JSON to Langfuse's OpenTelemetry address (langfuse.com/integrations/native/opentelemetry), so
 * the app needs no tracing library. Without the three LANGFUSE_ settings nothing is sent, and a failure
 * is only logged: an answer never waits for this.
 */

import { randomBytes } from "node:crypto";

import type { FinishedCall } from "./gym-mcp";

const TIMEOUT_MS = 5000;

const text = (key: string, value: string | null) => (value === null ? [] : [{ key, value: { stringValue: value } }]);

/** One call as an OpenTelemetry trace, with the names Langfuse reads */
export function traceOf(call: FinishedCall) {
  const input = { ...(call.question === null ? {} : { question: call.question }), ...call.args };
  const span = {
    traceId: call.traceId,
    spanId: randomBytes(8).toString("hex"),
    name: call.tool,
    kind: 2, // server
    startTimeUnixNano: `${call.startedAt}000000`,
    endTimeUnixNano: `${call.endedAt}000000`,
    status: { code: call.error === null ? 1 : 2 },
    attributes: [
      ...text("langfuse.trace.name", `${call.who} ${call.tool}`),
      { key: "langfuse.trace.tags", value: { arrayValue: { values: [{ stringValue: call.who }] } } },
      ...text("langfuse.session.id", call.conversation),
      ...text("langfuse.user.id", call.owner),
      ...text("langfuse.environment", process.env.VERCEL_ENV ?? "development"),
      ...text("langfuse.observation.type", "tool"),
      ...text("langfuse.observation.input", JSON.stringify(input)),
      ...text("langfuse.observation.output", call.answer),
      ...text("langfuse.observation.level", call.error === null ? "DEFAULT" : "ERROR"),
      ...text("langfuse.observation.status_message", call.error),
      ...text("langfuse.observation.metadata.call_id", call.callId),
      ...text("langfuse.observation.metadata.client", call.client),
      ...text("langfuse.observation.metadata.from", call.from),
    ],
  };
  return { resourceSpans: [{ resource: { attributes: text("service.name", "gym-mcp") }, scopeSpans: [{ scope: { name: "gym-mcp" }, spans: [span] }] }] };
}

/** A routine that watches for new meeting notes or for the next text of a shift asks every few minutes, outside any chat. Unless one fails, those would only bury what people asked. */
export const onlyWatching = (call: Pick<FinishedCall, "tool" | "args" | "conversation" | "error">) =>
  (call.tool === "meeting_posts" || (call.tool === "shift" && call.args.format === "json")) && call.conversation === null && call.error === null;

export async function sendTrace(call: FinishedCall): Promise<void> {
  if (onlyWatching(call)) return;
  const host = process.env.LANGFUSE_HOST?.trim().replace(/\/+$/, "");
  const [open, secret] = [process.env.LANGFUSE_PUBLIC_KEY?.trim(), process.env.LANGFUSE_SECRET_KEY?.trim()];
  if (!host || !open || !secret) return;
  try {
    const res = await fetch(`${host}/api/public/otel/v1/traces`, {
      method: "POST",
      headers: { Authorization: `Basic ${Buffer.from(`${open}:${secret}`).toString("base64")}`, "Content-Type": "application/json", "x-langfuse-ingestion-version": "4" },
      body: JSON.stringify(traceOf(call)),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) console.warn(`[mcp] not traced: Langfuse answered ${res.status}`);
  } catch (err) {
    console.warn(`[mcp] not traced: ${err instanceof Error ? err.message : String(err)}`);
  }
}
