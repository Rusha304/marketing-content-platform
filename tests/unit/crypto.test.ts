import { randomBytes } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { decrypt, encrypt } = await import("@/lib/security/crypto");

const key = randomBytes(32);

describe("token encryption", () => {
  it("round-trips, with a fresh nonce every time", () => {
    const token = "ya29.a0AfH6SM-example-token-한국어";
    const one = encrypt(token, key);
    const two = encrypt(token, key);
    expect(one).toMatch(/^v1\.[A-Za-z0-9_-]+$/);
    expect(one).not.toBe(two);
    expect(decrypt(one, key)).toBe(token);
    expect(decrypt(two, key)).toBe(token);
    expect(one).not.toContain("ya29");
  });

  it("refuses a value changed in any way, or sealed with another key", () => {
    const sealed = encrypt("secret", key);
    const flipped = `${sealed.slice(0, -2)}${sealed.at(-2) === "A" ? "B" : "A"}${sealed.at(-1)}`;
    expect(() => decrypt(flipped, key)).toThrow();
    expect(() => decrypt(sealed, randomBytes(32))).toThrow();
    expect(() => decrypt("v2.abc", key)).toThrow();
    expect(() => decrypt("plain text", key)).toThrow();
  });
});
