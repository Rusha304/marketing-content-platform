import { existsSync } from "node:fs";

if (existsSync(".env.local")) process.loadEnvFile(".env.local");
// loadEnvFile does not override existing variables, but be explicit: these
// tests never reach real AI providers.
process.env.AI_MOCK = "1";
process.env.CHANNELS_MOCK = "1";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const { hostname } = new URL(url || "http://missing.invalid");

// These tests create and delete users and rows.
if (!["127.0.0.1", "localhost"].includes(hostname)) {
  throw new Error(
    `RLS tests only run against local Supabase, not "${hostname}". Run pnpm db:start and pnpm env:local first.`,
  );
}
