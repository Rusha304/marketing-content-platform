import "server-only";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { env } from "@/lib/env";

/**
 * Tokens for connected accounts are stored encrypted with AES-256-GCM:
 * "v1." + base64url(iv[12] + ciphertext + tag[16]). The key is
 * TOKEN_ENCRYPTION_KEY (32 random bytes, base64). Only the job runner and the
 * OAuth callbacks decrypt; the browser never sees a token or a ciphertext.
 */

const VERSION = "v1";
const IV_BYTES = 12;
const TAG_BYTES = 16;

export class MissingKeyError extends Error {
  constructor() {
    super("TOKEN_ENCRYPTION_KEY is not set");
  }
}

function key(override?: Buffer): Buffer {
  if (override) return override;
  const configured = env().TOKEN_ENCRYPTION_KEY;
  if (!configured) throw new MissingKeyError();
  return Buffer.from(configured, "base64");
}

export function encrypt(plain: string, keyOverride?: Buffer): string {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key(keyOverride), iv);
  const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
  return `${VERSION}.${Buffer.concat([iv, body, cipher.getAuthTag()]).toString("base64url")}`;
}

/** Throws when the value was not made by encrypt() with this key, or was changed since. */
export function decrypt(sealed: string, keyOverride?: Buffer): string {
  const [version, payload] = sealed.split(".", 2);
  if (version !== VERSION || !payload) throw new Error("Not an encrypted value");
  const bytes = Buffer.from(payload, "base64url");
  if (bytes.length < IV_BYTES + TAG_BYTES) throw new Error("Not an encrypted value");
  const decipher = createDecipheriv("aes-256-gcm", key(keyOverride), bytes.subarray(0, IV_BYTES));
  decipher.setAuthTag(bytes.subarray(bytes.length - TAG_BYTES));
  return Buffer.concat([decipher.update(bytes.subarray(IV_BYTES, bytes.length - TAG_BYTES)), decipher.final()]).toString("utf8");
}

export function hasEncryptionKey(): boolean {
  return Boolean(env().TOKEN_ENCRYPTION_KEY);
}
