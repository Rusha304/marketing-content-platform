import { existsSync } from "node:fs";

// Evals call the AI providers set up in .env.local, on purpose.
if (existsSync(".env.local")) process.loadEnvFile(".env.local");
process.env.AI_MOCK = "0";

// No browser draws previews here: the review reads the layout and the words.
process.env.REVIEW_PREVIEWS = "skip";

// Chains left empty get a preset. EVAL_MODELS=openrouter uses the models the
// README suggests on OpenRouter (it needs OPENROUTER_API_KEY), each falling
// back to free Gemini; otherwise every chain is the free Gemini one, so the
// two runs can be compared. Flash-Lite comes first on the free chain: 3.6
// Flash often took longer than a job step may run.
const gemini = "google:gemini-3.5-flash-lite,google:gemini-3.6-flash";
const OPENROUTER: Record<string, string> = {
  AI_CHAIN_DRAFT: "openrouter:anthropic/claude-sonnet-5.5,openrouter:anthropic/claude-haiku-5.5",
  AI_CHAIN_DESIGN: "openrouter:anthropic/claude-haiku-5.5,openrouter:openai/gpt-6-luna",
  AI_CHAIN_REVIEW: "openrouter:google/gemini-3.8-flash,openrouter:anthropic/claude-haiku-5.5",
  AI_CHAIN_EXTRACT: "openrouter:anthropic/claude-haiku-5.5,openrouter:google/gemini-3.8-flash",
  AI_CHAIN_CROSSCHECK: "openrouter:openai/gpt-6-luna,openrouter:z-ai/glm-5.3-flash",
  AI_CHAIN_VISION: "openrouter:google/gemini-3.5-flash-lite,openrouter:google/gemini-3.1-flash-lite",
  AI_CHAIN_VERIFY: "openrouter:openai/gpt-6-luna,openrouter:z-ai/glm-5.3-flash",
  AI_CHAIN_IMAGE: "openrouter:google/gemini-3.1-flash-lite-image",
};
const useOpenRouter = process.env.EVAL_MODELS === "openrouter";
if (useOpenRouter && !process.env.OPENROUTER_API_KEY) {
  throw new Error("EVAL_MODELS=openrouter needs OPENROUTER_API_KEY in .env.local.");
}
for (const name of ["AI_CHAIN_EXTRACT", "AI_CHAIN_VISION", "AI_CHAIN_DOCUMENT", "AI_CHAIN_VERIFY", "AI_CHAIN_DRAFT", "AI_CHAIN_DESIGN", "AI_CHAIN_REVIEW"]) {
  const preset = useOpenRouter && OPENROUTER[name] ? `${OPENROUTER[name]},${gemini}` : gemini;
  process.env[name] ||= preset;
}
if (useOpenRouter) process.env.AI_CHAIN_IMAGE ||= OPENROUTER.AI_CHAIN_IMAGE;

const { hostname } = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL || "http://missing.invalid");
if (!["127.0.0.1", "localhost"].includes(hostname)) {
  throw new Error(`Evals only run against local Supabase, not "${hostname}".`);
}
if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
  throw new Error("Evals need GOOGLE_GENERATIVE_AI_API_KEY in .env.local.");
}
