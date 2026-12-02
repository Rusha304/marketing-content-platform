import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { LanguageModel } from "ai";
import { env } from "@/lib/env";

export type ProviderName = "google" | "groq" | "openrouter";

export interface ChainLink {
  provider: ProviderName;
  model: string;
}

/** What a task sends besides text. Groq takes images only; documents and video need Google. */
export type Media = "none" | "image" | "document";

const CAPABLE: Record<Media, ReadonlySet<ProviderName>> = {
  none: new Set(["google", "groq", "openrouter"]),
  image: new Set(["google", "groq", "openrouter"]),
  document: new Set(["google"]),
};

/**
 * "google:gemini-x,groq:openai/gpt-oss-20b,openrouter:vendor/model:free".
 * Model ids contain "/" and ":", so each entry splits on its first ":" only.
 */
export function parseChain(value: string | undefined): ChainLink[] {
  if (!value) return [];
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .flatMap((entry) => {
      const at = entry.indexOf(":");
      if (at <= 0) return [];
      const provider = entry.slice(0, at).trim();
      const model = entry.slice(at + 1).trim();
      if (!model || !["google", "groq", "openrouter"].includes(provider)) return [];
      return [{ provider: provider as ProviderName, model }];
    });
}

/** Links whose provider has a key and can take this kind of input. */
export function usableLinks(chain: ChainLink[], media: Media): ChainLink[] {
  const { GOOGLE_GENERATIVE_AI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY } = env();
  const keys: Record<ProviderName, string | undefined> = {
    google: GOOGLE_GENERATIVE_AI_API_KEY,
    groq: GROQ_API_KEY,
    openrouter: OPENROUTER_API_KEY,
  };
  return chain.filter((link) => keys[link.provider] && CAPABLE[media].has(link.provider));
}

export function languageModel(link: ChainLink): LanguageModel {
  const e = env();
  switch (link.provider) {
    case "google":
      return createGoogleGenerativeAI({ apiKey: e.GOOGLE_GENERATIVE_AI_API_KEY })(link.model);
    case "groq":
      return createGroq({ apiKey: e.GROQ_API_KEY })(link.model);
    case "openrouter":
      return createOpenRouter({ apiKey: e.OPENROUTER_API_KEY }).chat(link.model);
  }
}

/**
 * Per-model settings. Newer Gemini models think at length by default, which
 * does not fit a job step: 3.6 Flash took 27 s on a five-line extraction.
 * Flash-Lite already defaults to minimal thinking.
 */
export function providerOptions(link: ChainLink) {
  if (link.provider === "google" && /gemini-[34]/.test(link.model) && !link.model.includes("lite")) {
    return { google: { thinkingConfig: { thinkingLevel: "low" } } };
  }
  return undefined;
}
