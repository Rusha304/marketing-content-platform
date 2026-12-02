import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Meta's signed_request: "<signature>.<payload>", both base64url, where the
 * signature is HMAC-SHA256 of the payload text with the app secret. Returns
 * the payload's user id when one of the secrets signed it, else null.
 */
export function verifySignedRequest(signed: string | null, secrets: (string | undefined)[]): { userId: string } | null {
  if (!signed) return null;
  const [signature, payload] = signed.split(".", 2);
  if (!signature || !payload) return null;
  const given = Buffer.from(signature, "base64url");
  const valid = secrets.some((secret) => {
    if (!secret) return false;
    const expected = createHmac("sha256", secret).update(payload).digest();
    return expected.length === given.length && timingSafeEqual(expected, given);
  });
  if (!valid) return null;
  try {
    const data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as { algorithm?: string; user_id?: unknown };
    if (typeof data.algorithm === "string" && data.algorithm.toUpperCase() !== "HMAC-SHA256") return null;
    const userId = typeof data.user_id === "string" || typeof data.user_id === "number" ? String(data.user_id) : null;
    return userId && /^[0-9]{1,30}$/.test(userId) ? { userId } : null;
  } catch {
    return null;
  }
}
