import { parseEnv } from "@/lib/env-schema";

// The proxy cannot import `server-only` modules, so it reads the two public
// values here. Both are safe to expose.
const parsed = parseEnv(process.env);

export const env = {
  NEXT_PUBLIC_SUPABASE_URL: parsed.NEXT_PUBLIC_SUPABASE_URL,
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: parsed.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
} as const;
