import "server-only";
import { timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { decrypt, encrypt } from "@/lib/security/crypto";

/**
 * What an OAuth round trip must find unchanged when it comes back: kept in an
 * encrypted, http-only cookie for ten minutes, so nothing about it is stored
 * server-side and nobody else's browser can complete it.
 */
const State = z.object({ state: z.string().min(32), workspace: z.string(), user: z.string(), expires: z.number() });
export type OAuthState = z.infer<typeof State>;

export const STATE_TTL_SECONDS = 600;
export const cookieName = (provider: string) => `oauth_${provider}`;
/** The workspace a connection started from (not secret), for coming back after the state ran out. */
export const RETURN_COOKIE = "oauth_return";

export function sealState(value: Omit<OAuthState, "expires">): string {
  return encrypt(JSON.stringify({ ...value, expires: Date.now() + STATE_TTL_SECONDS * 1000 }));
}

/** The stored state when the returned one matches it, the same person is signed in, and it has not expired. */
export function openState(sealed: string | undefined, returned: string | null, user: string): OAuthState | null {
  if (!sealed || !returned) return null;
  try {
    const value = State.parse(JSON.parse(decrypt(sealed)));
    const a = Buffer.from(value.state);
    const b = Buffer.from(returned);
    if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
    if (value.user !== user || value.expires < Date.now()) return null;
    return value;
  } catch {
    return null;
  }
}
