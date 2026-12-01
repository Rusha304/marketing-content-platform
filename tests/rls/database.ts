import { Client } from "pg";

const LOCAL_URL = "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/**
 * Runs `body` in a transaction that is always rolled back, so a test may change
 * grants or rows without leaving anything behind.
 */
export async function inRolledBackTransaction(
  body: (db: Client) => Promise<void>,
) {
  const db = new Client({ connectionString: LOCAL_URL });
  await db.connect();
  try {
    await db.query("begin");
    await body(db);
  } finally {
    await db.query("rollback");
    await db.end();
  }
}
