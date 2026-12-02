import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Compares a bearer token with the expected secret in constant time. Both are
 * hashed first, so different lengths cannot throw or leak timing. A missing
 * secret on either side always fails.
 */
export function bearerMatches(header: string | null, secret: string | undefined): boolean {
  if (!secret || !header?.startsWith("Bearer ")) return false;
  const given = createHash("sha256").update(header.slice("Bearer ".length)).digest();
  const expected = createHash("sha256").update(secret).digest();
  return timingSafeEqual(given, expected);
}
