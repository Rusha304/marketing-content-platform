import "server-only";
import { createServerClient } from "@supabase/ssr";
import { cookies, headers } from "next/headers";
import type { Database } from "@/lib/db/types";
import { env } from "@/lib/env";

/**
 * Supabase client for Server Components, Server Actions and Route Handlers.
 * It acts as the signed-in user, so row-level security applies. Create one
 * per request; never share it.
 */
export async function createClient() {
  const [cookieStore, incoming] = await Promise.all([cookies(), headers()]);
  // Sign-in happens here, on the server: passing the person's browser along
  // lets their sessions list name the device instead of this server.
  const agent = incoming.get("user-agent")?.slice(0, 512);

  return createServerClient<Database>(
    env().NEXT_PUBLIC_SUPABASE_URL,
    env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
    {
      ...(agent ? { global: { headers: { "User-Agent": agent } } } : {}),
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            for (const { name, value, options } of cookiesToSet) {
              cookieStore.set(name, value, options);
            }
          } catch {
            // Server Components cannot write cookies. The proxy refreshes the
            // session on every request, so nothing is lost.
          }
        },
      },
    },
  );
}
