/**
 * The lead record brought up to this minute for the board: whoever's card or conversation moved since the hourly job is
 * read again from Kilo, and so is the board. Nothing is saved here. Their visits, payments and notes are as the job left them.
 */

import type { Board, BoardCard } from "../kilo-leads";
import type { CardMove, SavedLog } from "./facts";
import type { LeadRow } from "./store";
import { boardNow, CONCURRENCY, conversationsSince, conversationsWith, mapLimit, messagesOf, staff } from "../kilo-leads";
import { EMPTY_BESIDE, EMPTY_LOG, readLog } from "./facts";
import { logOf } from "./funnel";
import { lastChecked, savedLeads } from "./store";
import { WHOLE_LOG } from "./sync";

/** The job reads for a while before it notes the time, so what changed just before that is read again too */
const OVERLAP_MS = 5 * 60_000;

export interface OnRecord {
  kiloId: string;
  /** Null for someone who came in since the hourly job */
  lead: LeadRow | null;
  /** Their card on the board now; null when it was deleted */
  card: BoardCard | null;
  log: SavedLog;
}
export interface Fresh {
  board: Board;
  people: OnRecord[];
  /** Leads whose log Kilo wouldn't show just now: what happened to them since the hourly job isn't known */
  unread: string[];
}

const ms = (at: string | Date | null | undefined) => (at ? new Date(at).getTime() : 0);

/** The moves as written down, ending where the card stands now: the board is the truth, and its log can be a moment behind */
export function upToNow(moves: CardMove[], card: BoardCard, column: string): CardMove[] {
  const last = moves.filter((m) => m.card === card.id || !m.card).at(-1);
  if (last?.to === column && last.status === card.status) return moves;
  return [...moves, { at: new Date(Math.max(ms(card.changedAt), ms(last?.at) + 1)).toISOString(), card: card.id, from: last?.to ?? null, to: column, status: card.status }];
}

/** Everyone who ever had a card, with what is known up to now. `since`: the first moment the answer is about. */
export async function freshLeads(since: number): Promise<Fresh> {
  const [saved, board, { byUserId }] = await Promise.all([savedLeads(), boardNow("all"), staff()]);
  const column = new Map(board.stages.map((s) => [s.id, s.name]));
  const cards = new Map<string, BoardCard>();
  // One card per person: the open one, else whichever changed last
  for (const c of [...board.cards].sort((a, b) => Number(a.status === "open") - Number(b.status === "open") || ms(a.changedAt) - ms(b.changedAt))) cards.set(c.contactId, c);
  const leads = new Map(saved.map((l) => [l.kiloId, l]));
  const wrote = new Map((await conversationsSince(Math.max(since, ms(lastChecked(saved)) - OVERLAP_MS))).map((c) => [c.contactId, c]));

  const unread: string[] = [];
  const nameOf = (id?: string | null) => (id ? (byUserId.get(id)?.name ?? null) : null);
  const withCard = await mapLimit([...cards.values()], CONCURRENCY, async (card): Promise<OnRecord> => {
    const lead = leads.get(card.contactId) ?? null;
    const stage = column.get(card.stageId) ?? "unknown column";
    const kept: SavedLog = lead ? logOf(lead) : { ...EMPTY_LOG, ...EMPTY_BESIDE };
    const lastWrote = wrote.get(card.contactId)?.lastMessageDate ?? 0;
    const read = ms(lead?.checkedAt) - OVERLAP_MS;
    const last = kept.moves.at(-1);
    const isKept = !!lead && "moves" in lead.log && last?.to === stage && last.status === card.status && ms(card.changedAt) < read && lastWrote < read;
    // Nothing happened to them in the time asked about, and they weren't open then either: nobody needs their log
    const isAside = card.status !== "open" && Math.max(ms(card.changedAt), lastWrote) < since;
    if (isKept || isAside) return { kiloId: card.contactId, lead, card, log: kept };
    try {
      const ids = kept.conversationId ? [kept.conversationId] : await conversationsWith(card.contactId);
      const messages = (await Promise.all(ids.map((id) => messagesOf(id, 0, WHOLE_LOG, `${lastWrote}/${card.changedAt ?? ""}`)))).flat();
      const log = { ...kept, ...readLog(messages, nameOf), conversationId: ids[0] ?? null };
      return { kiloId: card.contactId, lead, card, log: { ...log, moves: upToNow(log.moves, card, stage) } };
    } catch (err) {
      console.warn("[fresh-leads] a conversation could not be read:", err instanceof Error ? err.message.slice(0, 120) : err);
      unread.push(card.contactId);
      return { kiloId: card.contactId, lead, card, log: { ...kept, moves: upToNow(kept.moves, card, stage) } };
    }
  });
  const withoutCard = saved.filter((l) => !cards.has(l.kiloId) && logOf(l).moves.length).map((lead): OnRecord => {
    const log = logOf(lead);
    // Found gone by the hourly job, or since then
    return { kiloId: lead.kiloId, lead, card: null, log: { ...log, cardGoneAt: log.cardGoneAt ?? lead.checkedAt.toISOString() } };
  });
  return { board, people: [...withCard, ...withoutCard], unread };
}
