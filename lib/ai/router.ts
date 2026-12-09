import "server-only";
import { createHash } from "node:crypto";
import {
  APICallError,
  generateImage,
  generateText,
  NoObjectGeneratedError,
  Output,
  RetryError,
  type ImageModel,
  type LanguageModel,
  type ModelMessage,
} from "ai";
import type { z } from "zod";
import { AzureImageError, azureImageCost, azureImages, isFlux } from "@/lib/ai/azure";
import { CLOUDFLARE_IMAGE_COST_USD, CloudflareImageError, cloudflareImages, imageType } from "@/lib/ai/cloudflare";
import { forModel } from "@/lib/ai/wire";
import {
  imageModel,
  languageModel,
  parseChain,
  providerOptions,
  reasoningFor,
  reportedCost,
  resumeReasoning,
  stopReasoning,
  usableLinks,
  type ChainLink,
  type Media,
} from "@/lib/ai/models";
import { limits } from "@/lib/config";
import type { ServiceClient } from "@/lib/db/service";
import { env } from "@/lib/env";
import { RetryLaterError, WaitForModelError } from "@/lib/jobs/errors";

export type AiTask =
  | "extract_facts"
  | "crosscheck_facts"
  | "read_document"
  | "describe_image"
  | "style_profile"
  | "draft_campaign"
  | "campaign_options"
  | "transcreate"
  | "rewrite_post"
  | "verify_claims"
  | "classify_content"
  | "phrase_insights"
  // The AI pipeline and the suggestions around it.
  | "design_post"
  | "review_post"
  | "polish_post"
  | "analyze_brand"
  | "suggest_campaign"
  | "label_source"
  | "check_injection"
  | "generate_background"
  | "generate_illustration"
  // A finished post made by the image model, read and cleaned for editable layers (lib/ai/post-image.ts).
  | "post_brief"
  | "generate_post"
  | "judge_post"
  | "read_post_layout"
  | "clean_post";

export type ChainVariable =
  | "AI_CHAIN_EXTRACT"
  | "AI_CHAIN_CROSSCHECK"
  | "AI_CHAIN_DOCUMENT"
  | "AI_CHAIN_VISION"
  | "AI_CHAIN_DRAFT"
  | "AI_CHAIN_VERIFY"
  | "AI_CHAIN_DESIGN"
  | "AI_CHAIN_REVIEW"
  | "AI_CHAIN_IMAGE";

export const CHAIN_VARIABLE: Record<AiTask, ChainVariable> = {
  extract_facts: "AI_CHAIN_EXTRACT",
  crosscheck_facts: "AI_CHAIN_CROSSCHECK",
  style_profile: "AI_CHAIN_EXTRACT",
  read_document: "AI_CHAIN_DOCUMENT",
  describe_image: "AI_CHAIN_VISION",
  draft_campaign: "AI_CHAIN_DRAFT",
  campaign_options: "AI_CHAIN_DRAFT",
  transcreate: "AI_CHAIN_DRAFT",
  rewrite_post: "AI_CHAIN_DRAFT",
  // Judging what a sentence states against the facts needs a careful reader:
  // the reviewer, a different family from the writer.
  verify_claims: "AI_CHAIN_REVIEW",
  // The light chain: short labels and one-line phrasings.
  classify_content: "AI_CHAIN_VERIFY",
  phrase_insights: "AI_CHAIN_VERIFY",
  // The writer polishes; the art director designs; a different model reviews.
  polish_post: "AI_CHAIN_DRAFT",
  design_post: "AI_CHAIN_DESIGN",
  review_post: "AI_CHAIN_REVIEW",
  analyze_brand: "AI_CHAIN_VISION",
  suggest_campaign: "AI_CHAIN_VERIFY",
  label_source: "AI_CHAIN_VERIFY",
  check_injection: "AI_CHAIN_VERIFY",
  generate_background: "AI_CHAIN_IMAGE",
  // An illustration in the photo's place, for a post no uploaded photo fits.
  generate_illustration: "AI_CHAIN_IMAGE",
  // The art director writes the creative brief the image model works from.
  post_brief: "AI_CHAIN_DESIGN",
  // The post's scenes, the winner made again for another size, and the product blended in.
  generate_post: "AI_CHAIN_IMAGE",
  // The reviewer scores the options side by side; the best is kept.
  judge_post: "AI_CHAIN_REVIEW",
  clean_post: "AI_CHAIN_IMAGE",
  // Where each part of the banner sits: a vision model's reading.
  read_post_layout: "AI_CHAIN_VISION",
};

/** Most calls answer in seconds; this leaves a job step room for the rest. */
const CALL_TIMEOUT_MS = 45_000;
/**
 * Writing a whole language's posts takes a stronger model over a minute
 * (gemini-3.6-flash took about 64 s for four channels). The tick may run for
 * 300 s, so one long call still fits.
 */
const WRITING_TIMEOUT_MS = 110_000;
const WRITING_TASKS: ReadonlySet<AiTask> = new Set(["draft_campaign", "campaign_options", "transcreate", "rewrite_post", "polish_post"]);
/** A review reads several images and the copy together. */
const REVIEW_TIMEOUT_MS = 75_000;
const IMAGE_TIMEOUT_MS = 90_000;
/**
 * The most one task may take across its whole chain, so a chain of slow
 * links cannot outrun the job step. The tick runs for at most 300 s and
 * claims no new work after 120 s, so a task started then still ends in time.
 * Image tasks share the general budget.
 */
const WRITING_BUDGET_MS = 150_000;
const TASK_BUDGET_MS = 100_000;
/** Not worth starting a call with less time than this left. */
const MIN_CALL_MS = 8_000;
const CACHE_DAYS = 30;
/**
 * What one generated image is taken to cost when OpenRouter does not say:
 * the model's list price at about a megapixel when it is known, else about
 * what the dearer image model in the README charges, so the daily budget errs
 * towards stopping early rather than late.
 */
const IMAGE_COST_ESTIMATE_USD = 0.04;
export function imageCostEstimate(model: string): number {
  if (/gemini-3-pro-image/i.test(model)) return 0.134;
  if (/qwen-image-3-pro/i.test(model)) return 0.043;
  return IMAGE_COST_ESTIMATE_USD;
}

const IMAGE_TASKS: ReadonlySet<AiTask> = new Set(["generate_background", "generate_illustration", "generate_post", "clean_post"]);

function callTimeout(task: AiTask): number {
  if (WRITING_TASKS.has(task)) return WRITING_TIMEOUT_MS;
  if (task === "review_post" || task === "analyze_brand" || task === "design_post" || task === "read_post_layout" || task === "judge_post") return REVIEW_TIMEOUT_MS;
  if (IMAGE_TASKS.has(task)) return IMAGE_TIMEOUT_MS;
  return CALL_TIMEOUT_MS;
}

function taskBudget(task: AiTask): number {
  return WRITING_TASKS.has(task) ? WRITING_BUDGET_MS : TASK_BUDGET_MS;
}

/** The day's paid budget, in US dollars. */
export function dailyBudgetUsd(): number {
  return env().AI_DAILY_BUDGET_USD ?? limits.ai.dailyBudgetUsd;
}

/**
 * What the workspace's model calls have cost since midnight UTC, in US
 * dollars. Summed in the database: rows read through the API stop at its row
 * limit (1000), which would let a busy day's spend slip past the budget.
 */
export async function spentTodayUsd(db: ServiceClient, workspaceId: string): Promise<number> {
  const { data, error } = await db.rpc("ai_spend_today", { ws: workspaceId });
  if (error) throw new Error(`Could not read today's AI spend: ${error.message}`);
  // A numeric can arrive as a string.
  const spent = Number(data ?? 0);
  if (!Number.isFinite(spent)) throw new Error(`Could not read today's AI spend: got ${String(data)}`);
  return spent;
}

/**
 * The chain to try: paid links are left out once the day's budget is spent,
 * so the free providers at the end of the chain answer instead.
 */
async function affordable(db: ServiceClient, workspaceId: string, chain: ChainLink[]): Promise<ChainLink[]> {
  if (!chain.some((link) => link.provider === "openrouter")) return chain;
  const spent = await spentTodayUsd(db, workspaceId);
  if (spent < dailyBudgetUsd()) return chain;
  return chain.filter((link) => link.provider !== "openrouter");
}

/** The links configured for a task that can take its input. */
/** The variable a task's chain is read from: the judge has its own (a stronger model) when it is set, else the review chain. */
export function chainVariableFor(task: AiTask): ChainVariable | "AI_CHAIN_JUDGE" {
  if (task === "judge_post" && env().AI_CHAIN_JUDGE?.trim()) return "AI_CHAIN_JUDGE";
  return CHAIN_VARIABLE[task];
}

export function configuredChain(task: AiTask, media: Media): ChainLink[] {
  const links = usableLinks(parseChain(env()[chainVariableFor(task)]), media);
  // Cloudflare and Azure make images only: a text task never tries them.
  const images = task === "generate_background" || task === "generate_illustration";
  if (images) return links;
  // A finished post is made from the product, the logo and the winning
  // option, and cleaned by editing it: of these only Azure's FLUX takes the
  // images attached (gpt-image deployments and Cloudflare would make an
  // unrelated picture).
  const post = task === "generate_post" || task === "clean_post";
  return links.filter((link) => (link.provider === "azure" ? post && isFlux(link.model) : link.provider !== "cloudflare"));
}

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
  /**
   * When the caller must be done (ms since the epoch), such as its job run's
   * own end. The task's budget applies within it.
   */
  deadline?: number;
}

/** When a task started now must end: its own budget, or the caller's deadline if sooner. */
function deadlineFor(budgetMs: number, callerDeadline: number | undefined): number {
  const own = Date.now() + budgetMs;
  return callerDeadline === undefined ? own : Math.min(own, callerDeadline);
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

/**
 * OpenRouter's answer when no provider of the model can take the request as
 * sent: a parameter it does not support (with require_parameters) or a data
 * policy none of them meets. It is the settings, not the moment, so it fails
 * the same way every time.
 */
function noEndpoint(error: unknown): boolean {
  const cause = RetryError.isInstance(error) ? error.lastError : error;
  return APICallError.isInstance(cause) && cause.statusCode === 404;
}

/** The error for the log; for a refused answer, also which fields were wrong. */
function describe(error: unknown, link?: ChainLink): string {
  if (!(error instanceof Error)) return String(error);
  if (NoObjectGeneratedError.isInstance(error) && error.cause) {
    return `${error.message} ${String(error.cause instanceof Error ? error.cause.message : error.cause).replace(/\s+/g, " ")}`;
  }
  // Said plainly, so a misconfigured chain stands out among passing errors.
  if (link?.provider === "openrouter" && noEndpoint(error)) {
    return `No OpenRouter provider takes this model with these settings (JSON schema, data policy or reasoning): ${error.message}`;
  }
  return error.message;
}

/** What a failed call still cost and used, when the error carries the answer. */
function spentOn(error: unknown): { inputTokens?: number; outputTokens?: number; costUsd: number | null } {
  if (!NoObjectGeneratedError.isInstance(error) || !error.usage) return { costUsd: null };
  return {
    inputTokens: error.usage.inputTokens,
    outputTokens: error.usage.outputTokens,
    costUsd: reportedCost(undefined, error.usage),
  };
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
    extra: {
      inputTokens?: number;
      outputTokens?: number;
      latencyMs?: number;
      key?: string;
      output?: unknown;
      error?: string;
      costUsd?: number | null;
    } = {},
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
      cost_usd: extra.costUsd ?? null,
    });
  };

  if (deps.mockMode ?? env().AI_MOCK) {
    const output = request.schema.parse(request.mock());
    await log({ provider: "google", model: "mock" }, "ok", { latencyMs: 0 });
    return output;
  }

  // A chain supplied by a caller (tests) is used as given; the configured one
  // keeps only providers with a key that can take this kind of input.
  const chain = deps.chain ?? (await affordable(db, request.workspaceId, configuredChain(request.task, request.media)));
  if (chain.length === 0) {
    throw new WaitForModelError(
      `No AI provider is set up for ${request.task.replace("_", " ")}`,
      6 * 60 * 60,
    );
  }

  let lastError: unknown;
  let tried = false;
  const failures: Failure[] = [];
  const cacheable = !hasMissingField(request.cacheInput);
  const deadline = deadlineFor(taskBudget(request.task), deps.deadline);

  for (const link of chain) {
    if (deadline - Date.now() < MIN_CALL_MS) break;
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
    let reasoningStopped = false;

    for (let attempt = 0; attempt < 2; attempt++) {
      const started = Date.now();
      const left = deadline - started;
      if (left < MIN_CALL_MS) break;
      tried = true;
      const reasoning = reasoningFor(link) !== undefined;
      try {
        const result = await generateText({
          model,
          instructions: request.instructions,
          messages,
          // Bounds are checked after the answer arrives; see forModel. Google's
          // links take the plain schema; the others ask for strict mode.
          output: Output.object({ schema: forModel(request.schema, { strict: link.provider !== "google" }) }),
          maxRetries: 0,
          timeout: Math.min(callTimeout(request.task), left),
          providerOptions: providerOptions(link),
        });
        const output = result.output as z.output<S>;
        await log(link, "ok", {
          inputTokens: result.usage.inputTokens,
          outputTokens: result.usage.outputTokens,
          latencyMs: Date.now() - started,
          key,
          output,
          costUsd: reportedCost(result.providerMetadata, result.usage),
        });
        return output;
      } catch (error) {
        lastError = error;
        const latencyMs = Date.now() - started;
        if (reasoning && noEndpoint(error)) {
          // No provider of this model takes reasoning along with the JSON
          // schema. Asked again without reasoning, this try does not count,
          // and the model is not sent reasoning again.
          await log(link, "error", { latencyMs, error: describe(error, link) });
          stopReasoning(link);
          reasoningStopped = true;
          attempt--;
          continue;
        }
        // Still no provider without reasoning: reasoning was not the cause.
        if (reasoningStopped && noEndpoint(error)) resumeReasoning(link);
        if (NoObjectGeneratedError.isInstance(error) && attempt === 0) {
          // A paid answer that failed validation was still paid for.
          await log(link, "invalid_output", { latencyMs, error: describe(error), ...spentOn(error) });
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
          { latencyMs, error: describe(error, link), ...spentOn(error) },
        );
        break; // next provider
      }
    }
  }

  // The caller's time ran out before any model was asked: nothing failed, so
  // the job runs again soon without spending an attempt.
  if (!tried) {
    throw new RetryLaterError(`No time left in this run to ask a model for ${request.task.replaceAll("_", " ")}`, 5);
  }
  // Only when every provider said "too many requests" is it worth waiting
  // without spending an attempt. Anything else counts as a failed attempt.
  if (failures.length > 0 && failures.every((failure) => failure === "rate_limited")) {
    throw new WaitForModelError("Every AI provider is out of quota right now", 15 * 60);
  }
  throw lastError instanceof Error ? lastError : new Error("The AI task failed");
}

export interface ImageRequest {
  task: "generate_background" | "generate_illustration" | "generate_post" | "clean_post";
  workspaceId: string;
  prompt: string;
  /** Images the model works from (a product photo, a logo, the image to edit), for models that take them. */
  images?: Uint8Array[];
  /** How many images, 1 to 4. */
  count: number;
  aspectRatio: `${number}:${number}`;
  /** The offline answer for AI_MOCK=1: the images' bytes. */
  mock: () => Uint8Array[];
}

export interface ImageDeps {
  db: ServiceClient;
  /** Lets tests supply models. `onCost` hears what an answer cost, when the provider says. */
  model?: (link: ChainLink, onCost: (usd: number) => void) => ImageModel | null;
  chain?: ChainLink[];
  mockMode?: boolean;
  /** When the caller must be done (ms since the epoch); the task's budget applies within it. */
  deadline?: number;
  /** Lets tests answer Cloudflare's requests. */
  fetch?: typeof fetch;
}

/**
 * Makes images with the first image model in the chain that answers. Returns
 * no images, rather than throwing, when none is set up, every one fails or
 * the time runs out: generated images are decoration, never something a post
 * waits for.
 */
/** Whether a link's model is given the images a request attaches: Cloudflare, Azure's gpt-image deployments and Recraft take none. */
export function seesImages(link: ChainLink): boolean {
  if (link.provider === "cloudflare") return false;
  if (link.provider === "azure") return isFlux(link.model);
  if (link.provider === "openrouter" && /^recraft\//i.test(link.model)) return false;
  return true;
}

export async function runImageTask(request: ImageRequest, deps: ImageDeps): Promise<{ images: Uint8Array[]; mediaType: string }> {
  const { db } = deps;
  const log = async (link: ChainLink, status: Outcome, extra: { latencyMs?: number; error?: string; costUsd?: number | null } = {}) => {
    await db.from("ai_calls").insert({
      workspace_id: request.workspaceId,
      task: request.task,
      provider: link.provider,
      model: link.model,
      status,
      latency_ms: extra.latencyMs ?? null,
      error: extra.error?.slice(0, 500) ?? null,
      cost_usd: extra.costUsd ?? null,
    });
  };
  if (deps.mockMode ?? env().AI_MOCK) {
    const images = request.mock();
    await log({ provider: "google", model: "mock" }, "ok", { latencyMs: 0 });
    return { images, mediaType: "image/png" };
  }
  const configured = deps.chain ?? (await affordable(db, request.workspaceId, configuredChain(request.task, "none")));
  // A request that attaches images (a scene to recompose, a product to blend, style references) is never sent to a
  // model that cannot see them: it would make an unrelated picture. With none left, nothing is made.
  const chain = request.images?.length ? configured.filter(seesImages) : configured;
  const deadline = deadlineFor(TASK_BUDGET_MS, deps.deadline);
  for (const link of chain) {
    const left = deadline - Date.now();
    if (left < MIN_CALL_MS) break;
    if (link.provider === "azure") {
      const { AZURE_OPENAI_ENDPOINT, AZURE_OPENAI_API_KEY, AZURE_FLUX_ENDPOINT } = env();
      if (!AZURE_OPENAI_ENDPOINT || !AZURE_OPENAI_API_KEY) continue;
      const started = Date.now();
      try {
        const images = await azureImages({
          endpoint: AZURE_OPENAI_ENDPOINT,
          apiKey: AZURE_OPENAI_API_KEY,
          deployment: link.model,
          prompt: request.prompt,
          count: request.count,
          aspectRatio: request.aspectRatio,
          // FLUX works from them; gpt-image deployments are not given them (see azureImages).
          ...(request.images?.length ? { images: request.images } : {}),
          signal: AbortSignal.timeout(Math.min(IMAGE_TIMEOUT_MS, left)),
          ...(AZURE_FLUX_ENDPOINT ? { fluxEndpoint: AZURE_FLUX_ENDPOINT } : {}),
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
        });
        await log(link, "ok", { latencyMs: Date.now() - started, costUsd: images.length * azureImageCost(link.model) });
        if (images.length > 0) return { images, mediaType: imageType(images[0]!) };
      } catch (error) {
        // No quota, a limit (Azure allows a few images a minute) or an outage: the next model in the chain is tried.
        const status = error instanceof AzureImageError ? error.status : 0;
        await log(link, status === 429 ? "rate_limited" : "error", { latencyMs: Date.now() - started, error: error instanceof Error ? error.message : String(error) });
      }
      continue;
    }
    if (link.provider === "cloudflare") {
      const { CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN } = env();
      if (!CLOUDFLARE_ACCOUNT_ID || !CLOUDFLARE_API_TOKEN) continue;
      const started = Date.now();
      try {
        const images = await cloudflareImages({
          accountId: CLOUDFLARE_ACCOUNT_ID,
          token: CLOUDFLARE_API_TOKEN,
          model: link.model,
          prompt: request.prompt,
          count: request.count,
          signal: AbortSignal.timeout(Math.min(IMAGE_TIMEOUT_MS, left)),
          ...(deps.fetch ? { fetch: deps.fetch } : {}),
        });
        await log(link, "ok", { latencyMs: Date.now() - started, costUsd: images.length * CLOUDFLARE_IMAGE_COST_USD });
        if (images.length > 0) return { images, mediaType: imageType(images[0]!) };
      } catch (error) {
        // The day's free allowance used up, a limit or an outage: the next model in the chain is tried.
        const status = error instanceof CloudflareImageError ? error.status : 0;
        await log(link, status === 429 ? "rate_limited" : "error", { latencyMs: Date.now() - started, error: error instanceof Error ? error.message : String(error) });
      }
      continue;
    }
    // What OpenRouter reported for this link's answers, read as they arrive.
    const reported: { usd: number | null } = { usd: null };
    const model = (deps.model ?? imageModel)(link, (usd) => {
      reported.usd = (reported.usd ?? 0) + usd;
    });
    if (!model) continue;
    const started = Date.now();
    try {
      const result = await generateImage({
        model,
        prompt: request.images?.length ? { text: request.prompt, images: request.images } : request.prompt,
        n: Math.min(Math.max(1, request.count), 4),
        aspectRatio: request.aspectRatio,
        maxRetries: 0,
        abortSignal: AbortSignal.timeout(Math.min(IMAGE_TIMEOUT_MS, left)),
      });
      const images = result.images.map((image) => image.uint8Array);
      // Every paid image counts towards the day's budget, priced by estimate
      // when OpenRouter does not say.
      const costUsd =
        reported.usd ??
        reportedCost(result.providerMetadata) ??
        (link.provider === "openrouter" ? images.length * imageCostEstimate(link.model) : null);
      await log(link, "ok", { latencyMs: Date.now() - started, costUsd });
      if (images.length > 0) return { images, mediaType: result.images[0]?.mediaType ?? "image/png" };
    } catch (error) {
      await log(link, classify(error) === "rate_limited" ? "rate_limited" : "error", {
        latencyMs: Date.now() - started,
        error: describe(error, link),
        costUsd: reported.usd,
      });
    }
  }
  return { images: [], mediaType: "image/png" };
}
