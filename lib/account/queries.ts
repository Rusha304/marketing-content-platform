import "server-only";
import { createClient } from "@/lib/db/server";

export interface AccountSession {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  userAgent: string | null;
  ip: string | null;
  current: boolean;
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
    ip: row.ip,
    current: row.current,
  }));
}
