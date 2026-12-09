import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import type { ImageModel, JSONValue, LanguageModel } from "ai";
import { env } from "@/lib/env";

/** "cloudflare" and "azure" make images only (Workers AI FLUX; Azure OpenAI gpt-image deployments). */
export type ProviderName = "google" | "groq" | "openrouter" | "cloudflare" | "azure";

export interface ChainLink {
  provider: ProviderName;
  model: string;
}

/** What a task sends besides text. Groq takes images only; documents and video need Google. */
export type Media = "none" | "image" | "document";

const CAPABLE: Record<Media, ReadonlySet<ProviderName>> = {
  none: new Set(["google", "groq", "openrouter", "cloudflare", "azure"]),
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
      if (!model || !["google", "groq", "openrouter", "cloudflare", "azure"].includes(provider)) return [];
      return [{ provider: provider as ProviderName, model }];
    });
}

/** Links whose provider has a key and can take this kind of input. */
export function usableLinks(chain: ChainLink[], media: Media): ChainLink[] {
  const { GOOGLE_GENERATIVE_AI_API_KEY, GROQ_API_KEY, OPENROUTER_API_KEY, CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN, AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY } = env();
  const keys: Record<ProviderName, string | undefined> = {
    google: GOOGLE_GENERATIVE_AI_API_KEY,
    groq: GROQ_API_KEY,
    openrouter: OPENROUTER_API_KEY,
    cloudflare: CLOUDFLARE_ACCOUNT_ID && CLOUDFLARE_API_TOKEN ? CLOUDFLARE_API_TOKEN : undefined,
    azure: AZURE_OPENAI_ENDPOINT && AZURE_OPENAI_API_KEY ? AZURE_OPENAI_API_KEY : undefined,
  };
  return chain.filter((link) => keys[link.provider] && CAPABLE[media].has(link.provider));
}

/**
 * OpenRouter routes each request to one of a model's providers. Only those
 * that honour every parameter (the JSON schema above all) and keep no data
 * are used, and each answer reports what it cost, for the daily budget.
 *
 * A ":free" variant is the exception for data. Its providers are mostly ones
 * that may keep prompts, so asking for "deny" leaves it no provider at all and
 * every call fails with a 404. It is sent without the request's own data
 * policy, so the account's privacy settings at openrouter.ai decide instead
 * (the README asks for training to be turned off there). Naming a ":free"
 * model in a chain is choosing that.
 */
export function openRouterRouting(model: string) {
  return model.endsWith(":free")
    ? ({ require_parameters: true } as const)
    : ({ require_parameters: true, data_collection: "deny" } as const);
}

/**
 * The same data policy for image models, without require_parameters: the
 * images endpoint takes no JSON schema to insist on, and an aspect ratio a
 * provider ignores is no reason to have none answer.
 */
export function openRouterImageRouting(model: string) {
  return model.endsWith(":free") ? undefined : ({ data_collection: "deny" } as const);
}

export function languageModel(link: ChainLink): LanguageModel {
  const e = env();
  switch (link.provider) {
    case "google":
      return createGoogleGenerativeAI({ apiKey: e.GOOGLE_GENERATIVE_AI_API_KEY })(link.model);
    case "groq":
      return createGroq({ apiKey: e.GROQ_API_KEY })(link.model);
    case "openrouter":
      // Reasoning is asked for per call (see providerOptions), so a model
      // that cannot reason can be asked again without it.
      return createOpenRouter({ apiKey: e.OPENROUTER_API_KEY }).chat(link.model, {
        provider: openRouterRouting(link.model),
        usage: { include: true },
      });
    case "cloudflare":
    case "azure":
      // Never reached: text tasks drop image-only links (configuredChain).
      throw new Error(`${link.provider} is used for images only; it cannot answer a text task.`);
  }
}

/**
 * What an image answer cost, read off the response on its way through. The
 * provider drops the cost OpenRouter reports for images, so without this the
 * daily budget never sees what backgrounds cost. A body that is not JSON, or
 * has no cost, is passed on untouched.
 */
export function costReadingFetch(onCost: (usd: number) => void, base: typeof fetch = globalThis.fetch): typeof fetch {
  return async (input, init) => {
    const response = await base(input, init);
    try {
      const body: unknown = await response.clone().json();
      const cost = reportedCost({ openrouter: { usage: (body as { usage?: unknown } | null)?.usage } });
      if (cost !== null) onCost(cost);
    } catch {
      // Not JSON: the provider reports the problem itself.
    }
    return response;
  };
}

/**
 * Image models: only OpenRouter offers them here. Null for a link that cannot
 * make images. `onCost` hears what each answer cost, when OpenRouter says.
 */
export function imageModel(link: ChainLink, onCost?: (usd: number) => void): ImageModel | null {
  if (link.provider !== "openrouter") return null;
  const routing = openRouterImageRouting(link.model);
  return createOpenRouter({ apiKey: env().OPENROUTER_API_KEY, ...(onCost ? { fetch: costReadingFetch(onCost) } : {}) }).imageModel(
    link.model,
    routing ? { provider: routing } : {},
  );
}

/**
 * What an OpenRouter answer cost, in US dollars, when it says: in the
 * answer's provider metadata, or in the raw usage, which is all an answer
 * that failed validation still carries.
 */
export function reportedCost(providerMetadata: unknown, usage?: { raw?: unknown }): number | null {
  const fromMetadata = (providerMetadata as { openrouter?: { usage?: { cost?: unknown } } } | undefined)?.openrouter?.usage?.cost;
  const fromUsage = (usage?.raw as { cost?: unknown } | undefined)?.cost;
  for (const cost of [fromMetadata, fromUsage]) {
    if (typeof cost === "number" && Number.isFinite(cost) && cost >= 0) return cost;
  }
  return null;
}

/**
 * OpenRouter models found to have no provider once reasoning is asked for.
 * `require_parameters` keeps only providers that take every parameter sent,
 * so a model that cannot reason answers 404 to any call with reasoning in it.
 * Such a model is asked again without, and left without from then on, while
 * the JSON schema stays required.
 */
const NO_REASONING = new Set<string>();

/** The reasoning effort to send to this link, if any. */
export function reasoningFor(link: ChainLink): NonNullable<ReturnType<typeof env>["OPENROUTER_REASONING"]> | undefined {
  const effort = env().OPENROUTER_REASONING;
  return link.provider === "openrouter" && effort && !NO_REASONING.has(link.model) ? effort : undefined;
}

/** Stops sending reasoning to a model that OpenRouter has no provider for with it. */
export function stopReasoning(link: ChainLink): void {
  NO_REASONING.add(link.model);
}

/**
 * Sends reasoning to the model again: the 404 that stopped it came back
 * without reasoning too, so something else (the model id, the data policy)
 * was the cause.
 */
export function resumeReasoning(link: ChainLink): void {
  NO_REASONING.delete(link.model);
}

/**
 * Per-call settings. Newer Gemini models think at length by default, which
 * does not fit a job step: 3.6 Flash took 27 s on a five-line extraction.
 * Flash-Lite already defaults to minimal thinking. OpenRouter models get the
 * configured reasoning effort, unless they turned out not to take it.
 */
export function providerOptions(link: ChainLink): Record<string, Record<string, JSONValue>> | undefined {
  if (link.provider === "google" && /gemini-[34]/.test(link.model) && !link.model.includes("lite")) {
    return { google: { thinkingConfig: { thinkingLevel: "low" } } };
  }
  const effort = reasoningFor(link);
  if (effort) return { openrouter: { reasoning: { effort } } };
  return undefined;
}
