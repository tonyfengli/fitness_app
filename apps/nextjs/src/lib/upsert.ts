import type { SQL, SQLWrapper } from "@acme/db";
import { sql } from "@acme/db";

const given = (column: string) => sql`excluded.${sql.identifier(column.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`))}`;

/**
 * For saving many rows with one statement: where a row is already there, take the new values.
 * `.onConflictDoUpdate({ target, set: takeNew(["name", "daysGone"]) })`
 */
export const takeNew = (columns: string[]): Record<string, SQL> => Object.fromEntries(columns.map((c) => [c, given(c)]));

/** The same for values an answer can lack: where the new one is empty, the one already there stays */
export const takeKnown = (columns: Record<string, SQLWrapper>): Record<string, SQL> =>
  Object.fromEntries(Object.entries(columns).map(([c, before]) => [c, sql`coalesce(${given(c)}, ${before})`]));
