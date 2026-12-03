import { Client } from "pg";

// SUPABASE_DB_URL points at another local stack when several share this machine.
const LOCAL_URL = process.env.SUPABASE_DB_URL ?? "postgresql://postgres:postgres@127.0.0.1:54322/postgres";

/**
 * Runs `body` in a transaction that is always rolled back, so a test may change
 * grants or rows without leaving anything behind.
 */
export async function inRolledBackTransaction(
  body: (db: Client) => Promise<void>,
) {
  const db = new Client({ connectionString: LOCAL_URL });
  // A dropped connection already rejects the pending query with its cause.
  db.on("error", () => {});
  await db.connect();
  try {
    await db.query("begin");
    await body(db);
  } finally {
    // Closing the connection aborts the transaction anyway, so a failed
    // cleanup must not replace the error that the test body raised.
    await db.query("rollback").catch(() => {});
    await db.end().catch(() => {});
  }
}
