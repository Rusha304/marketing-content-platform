import { describe, expect, it } from "vitest";
import { parseEnv } from "@/lib/env-schema";

const minimal = {
  NEXT_PUBLIC_SUPABASE_URL: "http://127.0.0.1:54321",
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_test",
};

describe("parseEnv", () => {
  it("accepts a setup with no AI or channel keys", () => {
    const env = parseEnv({ ...minimal, AI_MOCK: "1", CHANNELS_MOCK: "1" });
    expect(env.AI_MOCK).toBe(true);
    expect(env.CHANNELS_MOCK).toBe(true);
    expect(env.GROQ_API_KEY).toBeUndefined();
  });

  it("treats blank values as unset", () => {
    const env = parseEnv({
      ...minimal,
      APP_URL: "",
      CRON_SECRET: " ",
      TOKEN_ENCRYPTION_KEY: "",
      EMBEDDING_DIM: "",
      GROQ_API_KEY: "",
      OPENROUTER_API_KEY: "  ",
      AI_MOCK: "",
    });
    expect(env.APP_URL).toBe("http://localhost:3000");
    expect(env.CRON_SECRET).toBeUndefined();
    expect(env.TOKEN_ENCRYPTION_KEY).toBeUndefined();
    expect(env.EMBEDDING_DIM).toBeUndefined();
    expect(env.GROQ_API_KEY).toBeUndefined();
    expect(env.OPENROUTER_API_KEY).toBeUndefined();
    expect(env.AI_MOCK).toBe(false);
  });

  it("turns mock mode off unless it is asked for", () => {
    const env = parseEnv(minimal);
    expect(env.AI_MOCK).toBe(false);
    expect(env.CHANNELS_MOCK).toBe(false);
  });

  it("accepts an explicit 0 for both mock flags", () => {
    const env = parseEnv({ ...minimal, AI_MOCK: "0", CHANNELS_MOCK: "0" });
    expect(env.AI_MOCK).toBe(false);
    expect(env.CHANNELS_MOCK).toBe(false);
  });

  it.each(["NEXT_PUBLIC_SUPABASE_URL", "APP_URL"])(
    "requires %s to be an http or https URL",
    (name) => {
      for (const value of ["not a url", "localhost:54321", "ftp://x.test"]) {
        expect(() => parseEnv({ ...minimal, [name]: value })).toThrow(name);
      }
      expect(() =>
        parseEnv({ ...minimal, [name]: "https://x.test" }),
      ).not.toThrow();
    },
  );

  it("reads the embedding dimension as a positive whole number", () => {
    expect(parseEnv({ ...minimal, EMBEDDING_DIM: "768" }).EMBEDDING_DIM).toBe(
      768,
    );
    for (const value of ["abc", "0", "1.5"]) {
      expect(() => parseEnv({ ...minimal, EMBEDDING_DIM: value })).toThrow(
        "EMBEDDING_DIM",
      );
    }
  });

  it("rejects an ambiguous mock flag", () => {
    expect(() => parseEnv({ ...minimal, AI_MOCK: "true" })).toThrow("AI_MOCK");
  });

  it("names every missing required variable", () => {
    expect(() => parseEnv({})).toThrow(
      /NEXT_PUBLIC_SUPABASE_URL[\s\S]*NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY/,
    );
  });

  it("requires exactly 32 bytes for the token encryption key", () => {
    const key = (bytes: number) => Buffer.alloc(bytes, 7).toString("base64");
    expect(
      parseEnv({ ...minimal, TOKEN_ENCRYPTION_KEY: key(32) })
        .TOKEN_ENCRYPTION_KEY,
    ).toBe(key(32));
    for (const bytes of [16, 31, 33]) {
      expect(() =>
        parseEnv({ ...minimal, TOKEN_ENCRYPTION_KEY: key(bytes) }),
      ).toThrow("TOKEN_ENCRYPTION_KEY");
    }
  });

  it("refuses Google or Microsoft sign-in without its secret and the key that keeps refresh tokens", () => {
    const keyValue = Buffer.alloc(32, 7).toString("base64");
    expect(() => parseEnv({ ...minimal, GOOGLE_OAUTH_CLIENT_ID: "id", TOKEN_ENCRYPTION_KEY: keyValue })).toThrow("GOOGLE_OAUTH_CLIENT_SECRET");
    expect(() => parseEnv({ ...minimal, AZURE_OAUTH_CLIENT_ID: "id", AZURE_OAUTH_CLIENT_SECRET: "secret" })).toThrow("TOKEN_ENCRYPTION_KEY");
    expect(parseEnv({ ...minimal, GOOGLE_OAUTH_CLIENT_ID: "id", GOOGLE_OAUTH_CLIENT_SECRET: "secret", TOKEN_ENCRYPTION_KEY: keyValue }).GOOGLE_OAUTH_CLIENT_ID).toBe("id");
  });

  it("never repeats a rejected value in the error", () => {
    const secret = "short-but-secret";
    let message = "";
    try {
      parseEnv({ ...minimal, CRON_SECRET: secret });
    } catch (error) {
      message = error instanceof Error ? error.message : "";
    }
    expect(message).toContain("CRON_SECRET");
    expect(message).not.toContain(secret);
  });
});
