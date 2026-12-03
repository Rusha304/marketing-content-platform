import { createHmac } from "node:crypto";
import type { Env } from "@/lib/env-schema";

/**
 * The demo identity provider stands in for Google and Microsoft in mock mode.
 * It could sign anyone in as anyone, so it works only when asked for and only
 * on this machine: AUTH_MOCK=1, a secret, and an APP_URL on localhost. The
 * database adds its own lock (demo identities exist only where a local seed
 * or a test made them).
 */
export function authMockEnabled(e: Pick<Env, "AUTH_MOCK" | "AUTH_MOCK_SECRET" | "APP_URL">): boolean {
  if (!e.AUTH_MOCK || !e.AUTH_MOCK_SECRET) return false;
  let host: string;
  try {
    host = new URL(e.APP_URL).hostname;
  } catch {
    return false;
  }
  return host === "localhost" || host === "127.0.0.1" || host === "[::1]";
}

/** A demo identity's password: known only to whoever holds the secret, so only the demo provider can sign in as it. */
export function demoPassword(secret: string, email: string): string {
  return createHmac("sha256", secret).update(email.trim().toLowerCase()).digest("base64url");
}
