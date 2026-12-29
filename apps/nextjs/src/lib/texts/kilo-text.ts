/**
 * One text through Kilo, and what became of it. The only place in the gym app that sends one.
 *
 * It goes to a contact Kilo already has, by its id, so it can't make a new one (that rings and texts the
 * person by itself), and always from the gym's 902 number: nobody can pick another one here. Needs the
 * permission conversations/message.write on the gym's key in Kilo.
 */

import type { KiloMessage } from "../kilo-leads-core";
import { kiloRequest } from "../kilo";
import { conversationsWith } from "../kilo-leads";
import { kindOf } from "../kilo-leads-core";

/** Anaheim's own number. Kilo also has 714-410-6295, which must not be used. */
export const GYM_NUMBER = "+17149022495";
export const GYM_NUMBER_SAID = "714-902-2495";
const TIMEOUT_MS = 15_000;
const MAX_PAGES = 10; // of 100 messages: only stops a conversation that never ends

/**
 * Hand a text to Kilo. A KiloError below 500 means it was refused and didn't go out; any other error means
 * nobody knows: ask `findText`.
 */
export async function sendText(contactId: string, words: string): Promise<{ messageId: string }> {
  const taken = await kiloRequest<{ messageId?: string }>("POST", "conversations/messages", {
    body: { type: "SMS", contactId, message: words, fromNumber: GYM_NUMBER },
    timeoutMs: TIMEOUT_MS,
  });
  if (!taken.messageId) throw new Error("Kilo took a text and gave no id for it");
  return { messageId: taken.messageId };
}

export interface TextNow {
  /** "pending", "sent", "delivered", "undelivered", "failed", ... */
  status: string;
  from: string | null;
}

/** A text as Kilo has it now */
export async function textNow(messageId: string): Promise<TextNow> {
  const { message } = await kiloRequest<{ message: { status?: string | null; from?: string | null } }>("GET", `conversations/messages/${messageId}`, { timeoutMs: TIMEOUT_MS });
  return { status: (message.status ?? "unknown").toLowerCase(), from: message.from ?? null };
}

const plain = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** Kilo's id of a text with these words to this person since then, or null: whether one that got no answer went out after all */
export async function findText(contactId: string, words: string | ((body: string) => boolean), since: Date): Promise<string | null> {
  const isIt = typeof words === "string" ? (body: string) => plain(body).startsWith(plain(words)) : words;
  const from = since.getTime() - 60_000;
  for (const id of await conversationsWith(contactId)) {
    let before: string | undefined;
    // Newest first, back to when it was sent
    for (let i = 0; i < MAX_PAGES; i++) {
      const { messages } = await kiloRequest<{ messages: { messages?: KiloMessage[]; lastMessageId?: string; nextPage?: boolean } }>("GET", `conversations/${id}/messages`, {
        query: { limit: 100, ...(before ? { lastMessageId: before } : {}) },
        timeoutMs: TIMEOUT_MS,
      });
      const page = messages.messages ?? [];
      const found = page.find((m) => m.direction === "outbound" && kindOf(m) === "text" && Date.parse(m.dateAdded) >= from && isIt(m.body ?? ""));
      if (found) return found.id;
      const oldest = page.at(-1);
      if (!messages.nextPage || !oldest || Date.parse(oldest.dateAdded) < from) break;
      before = messages.lastMessageId ?? oldest.id;
    }
  }
  return null;
}
