import { existsSync } from "node:fs";

// Evals call the AI providers set up in .env.local, on purpose.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
process.env.AI_MOCK = "0";

// Chains left empty get the Gemini chain the README suggests. Flash-Lite
// comes first for drafting too: 3.6 Flash often took longer than a job step
// may run.
const gemini = "google:gemini-3.5-flash-lite,google:gemini-3.6-flash";
for (const name of ["AI_CHAIN_EXTRACT", "AI_CHAIN_VISION", "AI_CHAIN_DOCUMENT", "AI_CHAIN_VERIFY", "AI_CHAIN_DRAFT"]) {
  process.env[name] ||= gemini;
}

const { hostname } = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "http://missing.invalid");
if (!["127.0.0.1", "localhost"].includes(hostname)) {
  throw new Error(`Evals only run against local Supabase, not "${hostname}".`);
}
if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
  throw new Error("Evals need GOOGLE_GENERATIVE_AI_API_KEY in .env.local.");
}
