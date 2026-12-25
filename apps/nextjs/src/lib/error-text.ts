/**
 * An error in a few words, fit for an answer or a log. The message of a failed query holds the whole
 * query and its values, members' names among them: only the database's own reason is kept of it.
 */
export function shortError(err: unknown): string {
  const text = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const reason = err instanceof Error && err.message.startsWith("Failed query") ? `the database said: ${text(err.cause)}` : text(err);
  return reason.replace(/\s+/g, " ").trim().slice(0, 200);
}
