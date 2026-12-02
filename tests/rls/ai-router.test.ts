import { randomUUID } from "node:crypto";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ChainLink } from "@/lib/ai/models";
import { runTask, type TaskRequest } from "@/lib/ai/router";
import { WaitForModelError } from "@/lib/jobs/errors";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient } from "./clients";

const Answer = z.object({ price: z.number(), currency: z.string() });

const ok = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: {
    inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 },
    outputTokens: { total: 4, text: 4, reasoning: 0 },
  },
  warnings: [],
});

const httpError = (statusCode: number) =>
  new APICallError({
    message: `HTTP ${statusCode}`,
    url: "https://provider.example.test",
    requestBodyValues: {},
    statusCode,
  });

let ws: string;
const db = serviceClient();

beforeAll(async () => {
  ws = await createWorkspace(await createUser("ai"), "AI router");
});
afterAll(deleteCreatedUsers);

function request(cacheInput: unknown = randomUUID()): TaskRequest<typeof Answer> {
  return {
    task: "extract_facts",
    workspaceId: ws,
    schema: Answer,
    instructions: "Extract the price.",
    messages: [{ role: "user", content: "It costs 10 dollars." }],
    media: "none",
    cacheInput,
    mock: () => ({ price: 1, currency: "KRW" }),
  };
}

function chainOf(models: Record<string, MockLanguageModelV4>) {
  const chain: ChainLink[] = Object.keys(models).map((model) => ({ provider: "google", model }));
  return { chain, model: (link: ChainLink) => models[link.model]!, db, mockMode: false };
}

async function logged(cacheInput?: string) {
  const { data } = await db
    .from("ai_calls")
    .select("model, status")
    .eq("workspace_id", ws)
    .order("created_at", { ascending: true });
  return cacheInput ? data : data;
}

describe("runTask", () => {
  it("falls through to the next provider when the first is rate-limited", async () => {
    const first = new MockLanguageModelV4({ doGenerate: async () => { throw httpError(429); } });
    const second = new MockLanguageModelV4({ doGenerate: ok({ price: 10, currency: "USD" }) });
    const result = await runTask(request(), chainOf({ first, second }));
    expect(result).toEqual({ price: 10, currency: "USD" });
    expect(first.doGenerateCalls).toHaveLength(1);
    expect(second.doGenerateCalls).toHaveLength(1);
  });

  it.each([500, 503])("falls through on a %i", async (status) => {
    const first = new MockLanguageModelV4({ doGenerate: async () => { throw httpError(status); } });
    const second = new MockLanguageModelV4({ doGenerate: ok({ price: 3, currency: "EUR" }) });
    expect(await runTask(request(), chainOf({ first, second }))).toEqual({ price: 3, currency: "EUR" });
  });

  it("falls through when the connection fails", async () => {
    const first = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({ message: "fetch failed", url: "x", requestBodyValues: {} });
      },
    });
    const second = new MockLanguageModelV4({ doGenerate: ok({ price: 4, currency: "EUR" }) });
    expect(await runTask(request(), chainOf({ first, second }))).toEqual({ price: 4, currency: "EUR" });
  });

  it("retries once on the same model when the answer does not match the schema", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: [ok({ price: "ten" }), ok({ price: 10, currency: "USD" })],
    });
    const result = await runTask(request(), chainOf({ model }));
    expect(result).toEqual({ price: 10, currency: "USD" });
    expect(model.doGenerateCalls).toHaveLength(2);
    // The retry tells the model what was wrong.
    const retryPrompt = JSON.stringify(model.doGenerateCalls[1]?.prompt);
    expect(retryPrompt).toContain("did not match the required JSON schema");
  });

  it("moves on after a second invalid answer", async () => {
    const bad = new MockLanguageModelV4({ doGenerate: [ok({ nope: 1 }), ok({ nope: 2 })] });
    const good = new MockLanguageModelV4({ doGenerate: ok({ price: 5, currency: "KRW" }) });
    expect(await runTask(request(), chainOf({ bad, good }))).toEqual({ price: 5, currency: "KRW" });
    expect(bad.doGenerateCalls).toHaveLength(2);
  });

  it("waits for quota when every provider is rate-limited", async () => {
    const first = new MockLanguageModelV4({ doGenerate: async () => { throw httpError(429); } });
    const second = new MockLanguageModelV4({ doGenerate: async () => { throw httpError(429); } });
    await expect(runTask(request(), chainOf({ first, second }))).rejects.toBeInstanceOf(WaitForModelError);
  });

  it("fails outright when every provider rejects the request", async () => {
    const first = new MockLanguageModelV4({ doGenerate: async () => { throw httpError(400); } });
    const error = await runTask(request(), chainOf({ first })).catch((e: unknown) => e);
    expect(error).not.toBeInstanceOf(WaitForModelError);
    expect(APICallError.isInstance(error)).toBe(true);
  });

  it("waits when no provider is set up", async () => {
    await expect(runTask(request(), { db, mockMode: false, chain: [] })).rejects.toBeInstanceOf(WaitForModelError);
  });

  it("answers an identical request from the cache", async () => {
    const input = `cache-${randomUUID()}`;
    const model = new MockLanguageModelV4({ doGenerate: ok({ price: 7, currency: "USD" }) });
    const deps = chainOf({ model });
    expect(await runTask(request(input), deps)).toEqual({ price: 7, currency: "USD" });
    expect(await runTask(request(input), deps)).toEqual({ price: 7, currency: "USD" });
    expect(model.doGenerateCalls).toHaveLength(1);
  });

  it("logs every call with its outcome and token counts", async () => {
    const before = (await logged())?.length ?? 0;
    const first = new MockLanguageModelV4({ doGenerate: async () => { throw httpError(429); } });
    const second = new MockLanguageModelV4({ doGenerate: ok({ price: 8, currency: "USD" }) });
    await runTask(request(), chainOf({ limited: first, fine: second }));
    const rows = (await logged())?.slice(before);
    expect(rows).toEqual([
      { model: "limited", status: "rate_limited" },
      { model: "fine", status: "ok" },
    ]);
    const { data } = await db
      .from("ai_calls")
      .select("input_tokens, output_tokens")
      .eq("workspace_id", ws)
      .eq("model", "fine")
      .single();
    expect(data).toEqual({ input_tokens: 12, output_tokens: 4 });
  });

  it("uses the offline answer in mock mode without any model", async () => {
    expect(await runTask(request(), { db, mockMode: true })).toEqual({ price: 1, currency: "KRW" });
  });
});
