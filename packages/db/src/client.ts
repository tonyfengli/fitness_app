import { createPool, sql } from "@vercel/postgres";
import { drizzle } from "drizzle-orm/vercel-postgres";

import * as schema from "./schema";
import * as workoutRelations from "../drizzle/workout-relations";

// Combine schema with workout relations
const fullSchema = {
  ...schema,
  ...workoutRelations,
};

export const db = drizzle({
  client: sql,
  schema: fullSchema,
  casing: "snake_case",
});

export type Database = typeof db;

const connectSeparately = () => {
  const pool = createPool({ max: 1 });
  // Without a listener, a connection that drops while idle would be an uncaught error
  pool.on("error", (err: Error) => console.warn(`[db] a separate connection dropped: ${err.message}`));
  return drizzle({ client: pool, schema: fullSchema, casing: "snake_case" });
};
let separate: ReturnType<typeof connectSeparately> | undefined;

/**
 * The same database on one connection of its own, where a transaction is a real one:
 * `separateDb().transaction(...)`.
 *
 * `db.transaction` is not. Drizzle sets a connection aside only when its client is a VercelPool, and
 * `sql` isn't one, so each step goes out on whichever connection is free. Several at once can mix,
 * and leave a row locked until the server stops (Dec 24, 2026: calls to /api/mcp hung for a minute).
 *
 * There is only the one connection, so never start a transaction inside another.
 */
export const separateDb = () => (separate ??= connectSeparately());
