import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/db/types";
import { env } from "@/lib/env";

/**
 * Acts as the service role and bypasses row-level security. Only the job
 * runner may use it (enforced by an ESLint rule); everything a person does
 * goes through their own session instead.
 */
export function createServiceClient() {
  const key = env().SUPABASE_SECRET_KEY;
  if (!key) throw new Error("SUPABASE_SECRET_KEY is not set; the job runner cannot start.");
  return createClient<Database>(env().NEXT_PUBLIC_SUPABASE_URL, key, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type ServiceClient = ReturnType<typeof createServiceClient>;
