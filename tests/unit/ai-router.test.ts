import { APICallError, type JSONSchema7 } from "ai";
import { MockImageModelV4, MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import type { ChainLink } from "@/lib/ai/models";
import { azureImageCost } from "@/lib/ai/azure";
import { configuredChain, imageCostEstimate, runImageTask, runTask, seesImages, spentTodayUsd, type ImageRequest, type TaskRequest } from "@/lib/ai/router";
import type { ServiceClient } from "@/lib/db/service";
import { RetryLaterError } from "@/lib/jobs/errors";

// The router reads its chains, keys and settings from the environment.
const settings = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", () => ({ env: () => settings.env }));

const WS = "00000000-0000-4000-8000-000000000001";

beforeEach(() => {
  settings.env = {
    AI_MOCK: false,
    OPENROUTER_API_KEY: "test",
    GOOGLE_GENERATIVE_AI_API_KEY: "test",
    AI_CHAIN_VERIFY: "openrouter:vendor/paid,google:gemini-free",
    AI_CHAIN_IMAGE: "openrouter:vendor/image",
  };
});

/** A stand-in for the database: logged calls are kept, and the day's spend is what the test says. */
function fakeDb(spent: unknown = 0) {
  const rows: Record<string, unknown>[] = [];
  const rpc = vi.fn(async () => ({ data: spent, error: null }));
  const db = {
    rpc,
    from: () => ({
      insert: async (row: Record<string, unknown>) => {
        rows.push(row);
        return { error: null };
      },
    }),
  };
  return { db: db as unknown as ServiceClient, rows, rpc };
}

const Answer = z.object({ label: z.string(), note: z.string().optional() });

function request(): TaskRequest<typeof Answer> {
  return {
    task: "label_source",
    workspaceId: WS,
    schema: Answer,
    instructions: "Label it.",
    messages: [{ role: "user", content: "A price list." }],
    media: "none",
    cacheInput: null,
    mock: () => ({ label: "mock" }),
  };
}

const reply = (value: unknown, raw?: Record<string, number>) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: { inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 4, text: 4, reasoning: 0 }, raw },
  warnings: [],
});

const notFound = () =>
  new APICallError({
    message: "No endpoints found that can handle the requested parameters.",
    url: "https://openrouter.ai/api/v1/chat/completions",
    requestBodyValues: {},
    statusCode: 404,
  });

describe("the daily budget", () => {
  it("is summed in the database, whatever form the number comes in", async () => {
    const { db, rpc } = fakeDb("2.75");
    expect(await spentTodayUsd(db, WS)).toBe(2.75);
    expect(rpc).toHaveBeenCalledWith("ai_spend_today", { ws: WS });
  });

  it("leaves OpenRouter out once the day's budget is spent", async () => {
    const asked: string[] = [];
    const model = (link: ChainLink) => {
      asked.push(link.model);
      return new MockLanguageModelV4({ doGenerate: async () => reply({ label: "ok" }) });
    };
    await runTask(request(), { db: fakeDb(2.5).db, model, mockMode: false });
    expect(asked).toEqual(["gemini-free"]);
    asked.length = 0;
    await runTask(request(), { db: fakeDb(0.5).db, model, mockMode: false });
    expect(asked).toEqual(["vendor/paid"]);
  });

  it("counts what an answer that failed validation cost", async () => {
    const { db, rows } = fakeDb();
    const model = new MockLanguageModelV4({ doGenerate: async () => reply({ nope: 1 }, { cost: 0.003 }) });
    const chain: ChainLink[] = [{ provider: "openrouter", model: "vendor/paid" }];
    await expect(runTask(request(), { db, model: () => model, chain, mockMode: false })).rejects.toThrow();
    expect(rows.map((row) => [row.status, row.cost_usd, row.input_tokens])).toEqual([
      ["invalid_output", 0.003, 12],
      ["invalid_output", 0.003, 12],
    ]);
  });

  it("records the cost an answer reports", async () => {
    const { db, rows } = fakeDb();
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({ ...reply({ label: "ok" }), providerMetadata: { openrouter: { usage: { cost: 0.0015 } } } }),
    });
    await runTask(request(), { db, model: () => model, chain: [{ provider: "openrouter", model: "vendor/paid" }], mockMode: false });
    expect(rows.map((row) => [row.status, row.cost_usd])).toEqual([["ok", 0.0015]]);
  });
});

describe("the schema a model is sent", () => {
  it("is strict for OpenRouter and plain for Gemini", async () => {
    const paid = new MockLanguageModelV4({ doGenerate: async () => ({ ...reply({ label: "ok", note: null }) }) });
    const free = new MockLanguageModelV4({ doGenerate: async () => reply({ label: "ok" }) });
    const db = fakeDb().db;
    // The strict form invites a null for the optional note; it reads as left out.
    expect(await runTask(request(), { db, model: () => paid, chain: [{ provider: "openrouter", model: "a" }], mockMode: false })).toEqual({
      label: "ok",
    });
    await runTask(request(), { db, model: () => free, chain: [{ provider: "google", model: "b" }], mockMode: false });
    const sent = (model: MockLanguageModelV4) => (model.doGenerateCalls[0]!.responseFormat as { schema: JSONSchema7 }).schema;
    expect(sent(paid).required).toEqual(["label", "note"]);
    expect(sent(free).required).toEqual(["label"]);
  });
});

describe("reasoning on OpenRouter", () => {
  it("asks again without reasoning when no provider takes it, and stops sending it to that model", async () => {
    settings.env.OPENROUTER_REASONING = "low";
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        if (options.providerOptions?.openrouter?.reasoning) throw notFound();
        return reply({ label: "ok" });
      },
    });
    const chain: ChainLink[] = [{ provider: "openrouter", model: "vendor/no-reasoning" }];
    const { db, rows } = fakeDb();
    expect(await runTask(request(), { db, model: () => model, chain, mockMode: false })).toEqual({ label: "ok" });
    expect(model.doGenerateCalls.map((call) => call.providerOptions?.openrouter?.reasoning ?? null)).toEqual([{ effort: "low" }, null]);
    expect(rows.map((row) => row.status)).toEqual(["error", "ok"]);
    expect(String(rows[0]!.error)).toContain("No OpenRouter provider takes this model");

    await runTask(request(), { db, model: () => model, chain, mockMode: false });
    expect(model.doGenerateCalls).toHaveLength(3);
    expect(model.doGenerateCalls[2]!.providerOptions?.openrouter).toBeUndefined();
  });

  it("is sent again when the model has no provider even without it", async () => {
    settings.env.OPENROUTER_REASONING = "low";
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw notFound();
      },
    });
    const chain: ChainLink[] = [{ provider: "openrouter", model: "vendor/misspelt" }];
    const { db } = fakeDb();
    await expect(runTask(request(), { db, model: () => model, chain, mockMode: false })).rejects.toThrow();
    await expect(runTask(request(), { db, model: () => model, chain, mockMode: false })).rejects.toThrow();
    // Each task tried once with reasoning and once without.
    expect(model.doGenerateCalls.map((call) => call.providerOptions?.openrouter?.reasoning ?? null)).toEqual([
      { effort: "low" },
      null,
      { effort: "low" },
      null,
    ]);
  });

  it("is sent to a model that takes it", async () => {
    settings.env.OPENROUTER_REASONING = "minimal";
    const model = new MockLanguageModelV4({ doGenerate: async () => reply({ label: "ok" }) });
    await runTask(request(), { db: fakeDb().db, model: () => model, chain: [{ provider: "openrouter", model: "vendor/thinker" }], mockMode: false });
    expect(model.doGenerateCalls[0]!.providerOptions?.openrouter?.reasoning).toEqual({ effort: "minimal" });
  });
});

describe("the time a task may take", () => {
  it("asks no model, and gives the attempt back, when the caller's time has run out", async () => {
    const model = new MockLanguageModelV4({ doGenerate: async () => reply({ label: "ok" }) });
    const deps = { db: fakeDb().db, model: () => model, chain: [{ provider: "google", model: "b" }] as ChainLink[], mockMode: false };
    await expect(runTask(request(), { ...deps, deadline: Date.now() + 1_000 })).rejects.toBeInstanceOf(RetryLaterError);
    expect(model.doGenerateCalls).toHaveLength(0);
  });
});

describe("runImageTask", () => {
  const image: ImageRequest = {
    task: "generate_background",
    workspaceId: WS,
    prompt: "A soft gradient",
    count: 2,
    aspectRatio: "1:1",
    mock: () => [],
  };
  const PIXEL = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
  // Like OpenRouter's image models, it makes every image asked for in one call.
  const images = () =>
    new MockImageModelV4({
      maxImagesPerCall: 10,
      doGenerate: async (options) => ({
        images: Array.from({ length: options.n }, () => PIXEL),
        warnings: [],
        response: { timestamp: new Date(), modelId: "vendor/image", headers: undefined },
      }),
    });

  it("records the cost OpenRouter reports for the images", async () => {
    const { db, rows } = fakeDb();
    const result = await runImageTask(image, {
      db,
      mockMode: false,
      model: (_link, onCost) => {
        onCost(0.031);
        return images();
      },
    });
    expect(result.images).toHaveLength(2);
    expect(rows.map((row) => [row.status, row.cost_usd])).toEqual([["ok", 0.031]]);
  });

  it("prices images by estimate when OpenRouter does not say", async () => {
    const { db, rows } = fakeDb();
    await runImageTask(image, { db, mockMode: false, model: () => images() });
    expect(rows[0]!.cost_usd).toBeCloseTo(0.08);
  });

  it("prices each OpenRouter image model by its own estimate when it does not say", () => {
    expect(imageCostEstimate("google/gemini-3-pro-image-preview")).toBe(0.134);
    expect(imageCostEstimate("qwen/qwen-image-3-pro")).toBe(0.043);
    expect(imageCostEstimate("vendor/image")).toBe(0.04);
  });

  it("gives Azure FLUX the attached images for a finished post, and counts each image's cost", async () => {
    settings.env = { ...settings.env, AZURE_OPENAI_ENDPOINT: "https://res.openai.azure.com", AZURE_OPENAI_API_KEY: "k" };
    const bodies: Record<string, unknown>[] = [];
    const run = (async (_url: string, init: RequestInit) => {
      bodies.push(JSON.parse(String(init.body)));
      return new Response(JSON.stringify({ data: [{ b64_json: PIXEL }] }), { headers: { "content-type": "application/json" } });
    }) as unknown as typeof fetch;
    const banner = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 9]);
    const { db, rows } = fakeDb();
    const result = await runImageTask(
      { task: "clean_post", workspaceId: WS, prompt: "Remove the words", images: [banner], count: 2, aspectRatio: "1:1", mock: () => [] },
      { db, mockMode: false, chain: [{ provider: "azure", model: "FLUX.2-pro" }], fetch: run },
    );
    expect(result.images).toHaveLength(2);
    expect(bodies[0]).toMatchObject({ input_image: Buffer.from(banner).toString("base64") });
    expect(rows[0]).toMatchObject({ task: "clean_post", provider: "azure", status: "ok" });
    expect(rows[0]!.cost_usd).toBeCloseTo(2 * azureImageCost("FLUX.2-pro"));
  });

  it("keeps Azure FLUX for a finished post, but no link that cannot work from the attached images", () => {
    settings.env = {
      ...settings.env,
      AZURE_OPENAI_ENDPOINT: "https://res.openai.azure.com",
      AZURE_OPENAI_API_KEY: "k",
      CLOUDFLARE_ACCOUNT_ID: "a",
      CLOUDFLARE_API_TOKEN: "t",
      AI_CHAIN_IMAGE: "azure:FLUX.2-pro,azure:gpt-image-1,cloudflare:@cf/x,openrouter:vendor/image",
    };
    const models = (task: Parameters<typeof configuredChain>[0]) => configuredChain(task, "none").map((link) => link.model);
    expect(models("generate_post")).toEqual(["FLUX.2-pro", "vendor/image"]);
    expect(models("clean_post")).toEqual(["FLUX.2-pro", "vendor/image"]);
    expect(models("generate_background")).toEqual(["FLUX.2-pro", "gpt-image-1", "@cf/x", "vendor/image"]);
  });

  it("makes nothing when the caller's time has run out", async () => {
    const model = images();
    const result = await runImageTask(image, { db: fakeDb().db, mockMode: false, model: () => model, deadline: Date.now() });
    expect(result.images).toEqual([]);
  });

  it("sends the product photo, the logo or the image to edit along with the prompt", async () => {
    const seen: { prompt?: string; files?: unknown[] } = {};
    const model = new MockImageModelV4({
      maxImagesPerCall: 10,
      doGenerate: async (options) => {
        seen.prompt = options.prompt;
        seen.files = options.files;
        return { images: [PIXEL], warnings: [], response: { timestamp: new Date(), modelId: "vendor/image", headers: undefined } };
      },
    });
    const product = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);
    const logo = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 2]);
    const { db, rows } = fakeDb();
    const result = await runImageTask(
      { task: "generate_post", workspaceId: WS, prompt: "A finished ad", images: [product, logo], count: 1, aspectRatio: "4:5", mock: () => [] },
      { db, mockMode: false, model: () => model },
    );
    expect(result.images).toHaveLength(1);
    expect(seen.prompt).toBe("A finished ad");
    expect(seen.files).toHaveLength(2);
    expect(rows[0]).toMatchObject({ task: "generate_post", status: "ok" });
  });

  it("never sends attached images to a model that cannot see them: with none left, nothing is made", async () => {
    expect(seesImages({ provider: "cloudflare", model: "@cf/black-forest-labs/flux-1-schnell" })).toBe(false);
    expect(seesImages({ provider: "azure", model: "gpt-image-1" })).toBe(false);
    expect(seesImages({ provider: "azure", model: "FLUX.2-pro" })).toBe(true);
    expect(seesImages({ provider: "openrouter", model: "recraft/recraft-v3" })).toBe(false);
    expect(seesImages({ provider: "openrouter", model: "google/gemini-3-pro-image" })).toBe(true);
    const asked: string[] = [];
    const { db, rows } = fakeDb();
    const blind: ChainLink[] = [
      { provider: "cloudflare", model: "@cf/black-forest-labs/flux-1-schnell" },
      { provider: "azure", model: "gpt-image-1" },
      { provider: "openrouter", model: "recraft/recraft-v3" },
    ];
    const request: ImageRequest = { task: "generate_post", workspaceId: WS, prompt: "Recompose this scene", images: [new Uint8Array([0x89, 0x50, 0x4e, 0x47])], count: 1, aspectRatio: "4:5", mock: () => [] };
    const model = (link: ChainLink) => {
      asked.push(link.model);
      return images();
    };
    expect(await runImageTask(request, { db, mockMode: false, chain: blind, model })).toEqual({ images: [], mediaType: "image/png" });
    expect(asked).toEqual([]);
    expect(rows).toEqual([]);
    // A model that sees them is still asked; without attached images every link is.
    const seeing = await runImageTask(request, { db, mockMode: false, chain: [...blind, { provider: "openrouter", model: "vendor/image" }], model });
    expect(seeing.images).toHaveLength(1);
    expect(asked).toEqual(["vendor/image"]);
    await runImageTask({ ...request, images: [] }, { db, mockMode: false, chain: [{ provider: "openrouter", model: "recraft/recraft-v3" }], model });
    expect(asked).toEqual(["vendor/image", "recraft/recraft-v3"]);
  });
});

describe("the judge's schema", () => {
  it("goes to OpenRouter in strict form", async () => {
    const { forModel } = await import("@/lib/ai/wire");
    const { JudgeAnswer } = await import("@/lib/ai/post-image");
    const schema = (await forModel(JudgeAnswer, { strict: true }).jsonSchema) as JSONSchema7;
    const option = (schema.properties?.options as JSONSchema7).items as JSONSchema7;
    expect(option.required).toEqual(expect.arrayContaining(["option", "composition", "product", "words", "brand", "polish", "publishable", "overall"]));
    expect(option.additionalProperties).toBe(false);
  });
});
