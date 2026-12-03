import "server-only";
import { createClient } from "@/lib/db/server";

export interface AccountSession {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  userAgent: string | null;
  current: boolean;
  /** How it was signed in, when with Google or Microsoft (real or demo). */
  provider: "google" | "azure" | null;
  demo: boolean;
  /** Turned off at the provider: it reaches nothing. */
  revoked: boolean;
}

/** This account's signed-in sessions, newest first. */
export async function mySessions(): Promise<AccountSession[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("my_sessions");
  if (error) throw new Error(`Could not list sessions: ${error.message}`);
  return (data ?? []).map((row) => ({
    id: row.id,
    createdAt: row.created_at,
    lastActiveAt: row.last_active_at,
    userAgent: row.user_agent,
    current: row.current,
    provider: row.provider === "google" || row.provider === "azure" ? row.provider : null,
    demo: row.demo,
    revoked: row.revoked,
  }));
}
