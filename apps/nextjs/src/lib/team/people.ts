/** Who can own a founders' task, and the names people call them by. */

import { and, eq } from "@acme/db";
import { db } from "@acme/db/client";
import { TeamProfile, user } from "@acme/db/schema";

import { getGymBusinessId } from "../business";

export interface Founder {
  userId: string;
  name: string;
  aliases: string[];
  slackUserId: string | null;
}

export async function founders(): Promise<Founder[]> {
  const businessId = await getGymBusinessId();
  return db
    .select({ userId: user.id, name: user.name, aliases: TeamProfile.aliases, slackUserId: TeamProfile.slackUserId })
    .from(TeamProfile)
    .innerJoin(user, eq(user.id, TeamProfile.userId))
    .where(and(eq(TeamProfile.businessId, businessId), eq(TeamProfile.active, true)));
}

export const firstName = (f: { name: string }) => f.name.split(" ")[0] ?? f.name;

/** A founder by first name, full name or alias ("Richie"); undefined when none or several match */
export function founderNamed(all: Founder[], said: string): Founder | undefined {
  const name = said.trim().toLowerCase();
  const hits = name ? all.filter((f) => [f.name, firstName(f), ...f.aliases].some((n) => n.toLowerCase() === name)) : [];
  return hits.length === 1 ? hits[0] : undefined;
}
