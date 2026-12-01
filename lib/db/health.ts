import "server-only";
import { createAnonClient } from "@/lib/db/anon-client";

export type DatabaseHealth = "ready" | "migrations_missing" | "unreachable";

const TIMEOUT_MS = 3000;

/** The API answered, but the function it was asked for does not exist. */
const FUNCTION_NOT_FOUND = "PGRST202";

export async function checkDatabase(
  timeoutMs = TIMEOUT_MS,
): Promise<DatabaseHealth> {
  // Bad configuration throws here on purpose: it is not a database outage.
  const client = createAnonClient();

  const { data, error } = await client
    .rpc("schema_ready")
    .abortSignal(AbortSignal.timeout(timeoutMs));

  if (!error) return data ? "ready" : "migrations_missing";
  if (error.code === FUNCTION_NOT_FOUND) return "migrations_missing";

  console.error("Database health check failed:", error.code, error.message);
  return "unreachable";
}
