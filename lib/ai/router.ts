import "server-only";
import { createHash } from "node:crypto";
import { APICallError, generateText, NoObjectGeneratedError, Output, RetryError, type LanguageModel, type ModelMessage } from "ai";
import type { z } from "zod";
import { forModel } from "@/lib/ai/wire";
import { languageModel, parseChain, providerOptions, usableLinks, type ChainLink, type Media } from "@/lib/ai/models";
import type { ServiceClient } from "@/lib/db/service";
import { env } from "@/lib/env";
import { WaitForModelError } from "@/lib/jobs/errors";

export type AiTask =
  | "extract_facts"
  | "crosscheck_facts"
  | "read_document"
  | "describe_image"
  | "style_profile"
  | "draft_campaign"
  | "transcreate"
  | "rewrite_post"
  | "verify_claims"
  | "classify_content"
  | "phrase_insights";

const CHAIN_VARIABLE: Record<
  AiTask,
  "AI_CHAIN_EXTRACT" | "AI_CHAIN_CROSSCHECK" | "AI_CHAIN_DOCUMENT" | "AI_CHAIN_VISION" | "AI_CHAIN_DRAFT" | "AI_CHAIN_VERIFY"
> = {
  extract_facts: "AI_CHAIN_EXTRACT",
  crosscheck_facts: "AI_CHAIN_CROSSCHECK",
  style_profile: "AI_CHAIN_EXTRACT",
  read_document: "AI_CHAIN_DOCUMENT",
  describe_image: "AI_CHAIN_VISION",
  draft_campaign: "AI_CHAIN_DRAFT",
  transcreate: "AI_CHAIN_DRAFT",
  rewrite_post: "AI_CHAIN_DRAFT",
  verify_claims: "AI_CHAIN_VERIFY",
  // The light chain: short labels and one-line phrasings.
  classify_content: "AI_CHAIN_VERIFY",
  phrase_insights: "AI_CHAIN_VERIFY",
};

/** Most calls answer in seconds; this leaves a job step room for the rest. */
const CALL_TIMEOUT_MS = 45_000;
/**
 * Writing a whole language's posts takes a stronger model over a minute
 * (gemini-3.6-flash took about 64 s for four channels). The tick may run for
 * 300 s, so one long call still fits.
 */
const WRITING_TIMEOUT_MS = 110_000;
const WRITING_TASKS: ReadonlySet<AiTask> = new Set(["draft_campaign", "transcreate", "rewrite_post"]);
const CACHE_DAYS = 30;

export interface TaskRequest<S extends z.ZodType> {
  task: AiTask;
  workspaceId: string;
  schema: S;
  instructions: string;
  messages: ModelMessage[];
  media: Media;
  /** A stable description of the input, used for the cache key. */
  cacheInput: unknown;
  /** The offline answer for AI_MOCK=1. */
  mock: () => z.output<S>;
}

export interface RouterDeps {
  db: ServiceClient;
  /** Lets tests supply models instead of real providers. */
  model?: (link: ChainLink) => LanguageModel;
  chain?: ChainLink[];
  mockMode?: boolean;
}

type Outcome = "ok" | "cached" | "rate_limited" | "error" | "invalid_output";

/**
 * A missing field in the input (a hash not computed yet, say) would make
 * different inputs share a key, so such requests are never cached.
 */
function hasMissingField(input: unknown): boolean {
  if (input === null || input === undefined) return true;
  if (typeof input !== "object" || Array.isArray(input)) return false;
  return Object.values(input).some((value) => value === null || value === undefined);
}

function cacheKey(task: string, link: ChainLink, instructions: string, input: unknown) {
  // The instructions are part of the key, so a changed prompt is not answered
  // from the old prompt's cache.
  return createHash("sha256")
    .update(JSON.stringify({ task, provider: link.provider, model: link.model, instructions, input }))
    .digest("hex");
}

type Failure = "rate_limited" | "transient" | "permanent";

/** Rate limits mean "wait"; timeouts, server errors and lost connections mean "try another provider". */
function classify(error: unknown): Failure {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  if (cause instanceof DOMException && (cause.name === "TimeoutError" || cause.name === "AbortError")) return "transient";
  if (APICallError.isInstance(cause)) {
    const status = cause.statusCode;
    if (status === 429) return "rate_limited";
    if (status === undefined || status === 408 || status === 409 || status >= 500) return "transient";
  }
  return "permanent";
}

/** The error for the log; for a refused answer, also which fields were wrong. */
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  if (NoObjectGeneratedError.isInstance(error) && error.cause) {
    return `${error.message} ${String(error.cause instanceof Error ? error.cause.message : error.cause).replace(/\s+/g, " ")}`;
  }
  return error.message;
}

/**
 * Runs one AI task. Tries each provider in the task's chain in turn, validates
 * the answer against the schema (retrying once with the validation error),
 * caches successful answers and logs every call. When no provider can answer
 * right now, throws WaitForModelError so the job waits instead of failing.
 */
export async function runTask<S extends z.ZodType>(request: TaskRequest<S>, deps: RouterDeps): Promise<z.output<S>> {
  const { db } = deps;
  const log = async (
    link: ChainLink,
    status: Outcome,
    extra: { inputTokens?: number; outputTokens?: number; latencyMs?: number; key?: string; output?: unknown; error?: string } = {},
  ) => {
    await db.from("ai_calls").insert({
      workspace_id: request.workspaceId,
      task: request.task,
      provider: link.provider,
      model: link.model,
      status,
      input_tokens: Number.isFinite(extra.inputTokens) ? extra.inputTokens : null,
      output_tokens: Number.isFinite(extra.outputTokens) ? extra.outputTokens : null,
      latency_ms: extra.latencyMs ?? null,
      cache_key: extra.key ?? null,
      output: (extra.output ?? null) as never,
      error: extra.error?.slice(0, 500) ?? null,
    });
  };

  if (deps.mockMode ?? env().AI_MOCK) {
    const output = request.schema.parse(request.mock());
    await log({ provider: "google", model: "mock" }, "ok", { latencyMs: 0 });
    return output;
  }

  // A chain supplied by a caller (tests) is used as given; the configured one
  // keeps only providers with a key that can take this kind of input.
  const chain = deps.chain ?? usableLinks(parseChain(env()[CHAIN_VARIABLE[request.task]]), request.media);
  if (chain.length === 0) {
    throw new WaitForModelError(
      `No AI provider is set up for ${request.task.replace("_", " ")}`,
      6 * 60 * 60,
    );
  }

  let lastError: unknown;
  const failures: Failure[] = [];
  const cacheable = !hasMissingField(request.cacheInput);

  for (const link of chain) {
    const key = cacheable ? cacheKey(request.task, link, request.instructions, request.cacheInput) : undefined;
    if (key) {
      const since = new Date(Date.now() - CACHE_DAYS * 86_400_000).toISOString();
      const cached = await db
        .from("ai_calls")
        .select("output")
        .eq("cache_key", key)
        .eq("status", "ok")
        .gte("created_at", since)
        .not("output", "is", null)
        .order("created_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (cached.data?.output != null) {
        const parsed = request.schema.safeParse(cached.data.output);
        if (parsed.success) return parsed.data;
      }
    }

    const model = (deps.model ?? languageModel)(link);
    let messages = request.messages;

    for (let attempt = 0; attempt < 2; attempt++) {
      const started = Date.now();
      try {
        const result = await generateText({
          model,
          instructions: request.instructions,
          messages,
          // Bounds are checked after the answer arrives; see forModel.
          output: Output.object({ schema: forModel(request.schema) }),
          maxRetries: 0,
          timeout: WRITING_TASKS.has(request.task) ? WRITING_TIMEOUT_MS : CALL_TIMEOUT_MS,
          providerOptions: providerOptions(link),
        });
        const output = result.output as z.output<S>;
        await log(link, "ok", {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          latencyMs: Date.now() - started,
          key,
          output,
        });
        return output;
      } catch (error) {
        lastError = error;
        const latencyMs = Date.now() - started;
        if (NoObjectGeneratedError.isInstance(error) && attempt === 0) {
          await log(link, "invalid_output", { latencyMs, error: describe(error) });
          // One more try on the same model, told what was wrong.
          messages = [
            ...request.messages,
            { role: "assistant", content: error.text ?? "" },
            {
              role: "user",
              content: `That answer did not match the required JSON schema: ${String(error.cause ?? error.message).slice(0, 800)}. Reply again with only valid JSON.`,
            },
          ];
          continue;
        }
        const failure = classify(error);
        failures.push(failure);
        await log(
          link,
          failure === "rate_limited" ? "rate_limited" : NoObjectGeneratedError.isInstance(error) ? "invalid_output" : "error",
          { latencyMs, error: describe(error) },
        );
        break; // next provider
      }
    }
  }

  // Only when every provider said "too many requests" is it worth waiting
  // without spending an attempt. Anything else counts as a failed attempt.
  if (failures.length > 0 && failures.every((failure) => failure === "rate_limited")) {
    throw new WaitForModelError("Every AI provider is out of quota right now", 15 * 60);
  }
  throw lastError instanceof Error ? lastError : new Error("The AI task failed");
}
