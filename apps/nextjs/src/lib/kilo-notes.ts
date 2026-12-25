/**
 * The Notes tab of a contact in Kilo: reading it, and adding to it. Nothing here changes or deletes a note
 * that is there. The only one who adds is an assistant's tool, after a founder's yes (mcp/changes/lead-note.ts).
 */

import { kiloRequest } from "./kilo";

export interface KiloNote {
  id: string;
  body?: string | null;
  /** The Kilo login that wrote it; none when something automatic did */
  userId?: string | null;
  dateAdded: string;
}

/** Every note on the tab, as it is right now */
export async function readNotes(contactId: string): Promise<KiloNote[]> {
  return (await kiloRequest<{ notes?: KiloNote[] }>("GET", `contacts/${contactId}/notes`)).notes ?? [];
}

/** Add one note, signed with a Kilo login when there is one */
export async function addNote(contactId: string, body: string, userId?: string): Promise<KiloNote> {
  const { note } = await kiloRequest<{ note?: KiloNote }>("POST", `contacts/${contactId}/notes`, { body: { body, ...(userId && { userId }) } });
  if (!note?.id) throw new Error("Kilo took the note but didn't say it was saved");
  return note;
}
