/**
 * Who a change is made as, and how it is signed. A tool that changes something acts as the founder the
 * assistant's key belongs to. What it leaves in a history carries "<assistant>:<trace>", so the exact
 * call and the founder's own words can be found in Langfuse.
 */

import type { Founder, founders } from "../../team/people";
import type { Caller } from "../gym-mcp";
import { firstName, founderNamed } from "../../team/people";
import { AskError } from "../gym-mcp";

/** Which screen or chat a change came from. Assistants have no name of their own there: the trace says which one it was. */
export const CHANNEL = "system";

export interface Acting {
  all: Founder[];
  me: Founder;
  actor: { kind: "person"; userId: string; traceId: string };
}

export const traceOfCall = (caller: Caller) => `${caller.id}:${caller.traceId}`;

export async function actingFor(caller: Caller, list: typeof founders): Promise<Acting> {
  const all = await list();
  const me = founderNamed(all, caller.owner);
  if (!me) throw new Error(`${caller.owner}, the owner of the "${caller.id}" key, isn't an active founder on file`);
  return { all, me, actor: { kind: "person", userId: me.userId, traceId: traceOfCall(caller) } };
}

/** The founder someone means by a first name; "me" is the one the assistant works for */
export function named(said: string, { all, me }: Pick<Acting, "all" | "me">): Founder {
  const founder = /^(me|myself)$/i.test(said.trim()) ? me : founderNamed(all, said);
  if (!founder) throw new AskError(`Nothing was changed: "${said}" isn't one of the founders, and it has to be one. Use a first name: ${all.map(firstName).join(", ")}.`);
  return founder;
}

export const isNobody = (said: string) => /^(nobody|no one|none|unassigned)$/i.test(said.trim());

/** How a change through an assistant is marked in the activity record */
export const through = (caller: Caller) => `(through ${caller.id.charAt(0).toUpperCase()}${caller.id.slice(1)})`;
