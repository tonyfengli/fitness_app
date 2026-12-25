/** The leads Kilo got in the last hours, told apart from everybody else by the rules of the lead record, without GymMaster: it is asked every few minutes. The hourly job looks again with everything. */

import { listKiloCustomFields } from "../kilo";
import type { NewLead } from "../lead-record/store";
import { contactsSince, staff } from "../kilo-leads";
import { formAnswers, leadFacts, readLog } from "../lead-record/facts";

const NOT_LISTED = { now: false, months: [], finalized: null };

export async function newContacts(sinceMs: number, now = new Date()): Promise<Pick<NewLead, "kiloId" | "name" | "log" | "cameInAt" | "wants" | "source">[]> {
  const found = await contactsSince(sinceMs);
  if (!found.length) return [];
  const [fields, { byUserId }] = await Promise.all([listKiloCustomFields(), staff()]);
  const questions = new Map(fields.map((f) => [f.id, f.name]));
  const nameOf = (id?: string | null) => (id ? (byUserId.get(id)?.name ?? null) : null);
  return found.flatMap(({ contact, conversationId, messages }) => {
    const log = { ...readLog(messages, nameOf), conversationId };
    const facts = leadFacts({ contact, answers: formAnswers(contact, (id) => questions.get(id)), loaded: false, owner: null, card: null, appointments: [], log, gym: null, list: NOT_LISTED, now });
    return facts.leftOut ? [] : [{ ...facts, log: { ...facts.log } }];
  });
}
