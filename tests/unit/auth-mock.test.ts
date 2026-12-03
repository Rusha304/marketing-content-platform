import { describe, expect, it } from "vitest";
import { authMockEnabled, demoPassword } from "@/lib/auth/mock";

const secret = "s".repeat(40);

describe("the demo identity provider", () => {
  it("works only when asked for, with a secret, on this machine", () => {
    expect(authMockEnabled({ AUTH_MOCK: true, AUTH_MOCK_SECRET: secret, APP_URL: "http://localhost:3000" })).toBe(true);
    expect(authMockEnabled({ AUTH_MOCK: true, AUTH_MOCK_SECRET: secret, APP_URL: "http://127.0.0.1:3100" })).toBe(true);
    expect(authMockEnabled({ AUTH_MOCK: false, AUTH_MOCK_SECRET: secret, APP_URL: "http://localhost:3000" })).toBe(false);
    expect(authMockEnabled({ AUTH_MOCK: true, AUTH_MOCK_SECRET: undefined, APP_URL: "http://localhost:3000" })).toBe(false);
  });

  it("refuses a hosted address, however it is dressed up", () => {
    for (const APP_URL of ["https://app.example.com", "https://localhost.example.com", "http://localhost.evil.test", "https://127.0.0.1.nip.io", "http://10.0.0.5:3000"]) {
      expect(authMockEnabled({ AUTH_MOCK: true, AUTH_MOCK_SECRET: secret, APP_URL }), APP_URL).toBe(false);
    }
  });

  it("derives a password per address from the secret", () => {
    expect(demoPassword(secret, "Ana@Uni.example")).toBe(demoPassword(secret, "ana@uni.example"));
    expect(demoPassword(secret, "ana@uni.example")).not.toBe(demoPassword(secret, "ben@uni.example"));
    expect(demoPassword(secret, "ana@uni.example")).not.toBe(demoPassword("t".repeat(40), "ana@uni.example"));
    expect(demoPassword(secret, "ana@uni.example")).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });
});
