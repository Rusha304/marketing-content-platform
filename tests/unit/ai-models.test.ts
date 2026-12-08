import { describe, expect, it, vi } from "vitest";
import { costReadingFetch, openRouterImageRouting, openRouterRouting, parseChain, reportedCost } from "@/lib/ai/models";

describe("parseChain", () => {
  it("splits each entry on its first colon only", () => {
    expect(
      parseChain(" google:gemini-3.6-flash, groq:openai/gpt-oss-20b ,openrouter:nvidia/nemotron-3.5-super-vl:free"),
    ).toEqual([
      { provider: "google", model: "gemini-3.6-flash" },
      { provider: "groq", model: "openai/gpt-oss-20b" },
      { provider: "openrouter", model: "nvidia/nemotron-3.5-super-vl:free" },
    ]);
  });

  it("drops unknown providers and malformed entries", () => {
    expect(parseChain("openai:gpt,google:,:x,google")).toEqual([]);
    expect(parseChain(undefined)).toEqual([]);
  });
});

describe("openRouterRouting", () => {
  it("keeps only providers that take the JSON schema and keep no data", () => {
    expect(openRouterRouting("anthropic/claude-haiku-5.5")).toEqual({ require_parameters: true, data_collection: "deny" });
  });

  it("leaves the data policy to the account for a free variant, which has no provider that denies it", () => {
    expect(openRouterRouting("vendor/model:free")).toEqual({ require_parameters: true });
  });

  it("asks image models only for the data policy, which has no schema to insist on", () => {
    expect(openRouterImageRouting("recraft/recraft-v4.1-flash")).toEqual({ data_collection: "deny" });
    expect(openRouterImageRouting("vendor/image:free")).toBeUndefined();
  });
});

describe("reportedCost", () => {
  it("reads the cost from the answer's metadata or, for a refused answer, its raw usage", () => {
    expect(reportedCost({ openrouter: { usage: { cost: 0.0021 } } })).toBe(0.0021);
    expect(reportedCost(undefined, { raw: { cost: 0.004, prompt_tokens: 10 } })).toBe(0.004);
    expect(reportedCost(undefined, { raw: { prompt_tokens: 10 } })).toBeNull();
    expect(reportedCost({ openrouter: { usage: { cost: -1 } } })).toBeNull();
    expect(reportedCost({ openrouter: { usage: { cost: "0.1" } } })).toBeNull();
  });
});

describe("costReadingFetch", () => {
  it("hears the cost of an image answer and passes the answer on whole", async () => {
    const body = { data: [{ b64_json: "AAAA" }], usage: { prompt_tokens: 3, completion_tokens: 0, total_tokens: 3, cost: 0.039 } };
    const base = vi.fn(async () => new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } }));
    const costs: number[] = [];
    const fetched = await costReadingFetch((usd) => costs.push(usd), base as unknown as typeof fetch)("https://openrouter.ai/api/v1/images");
    expect(costs).toEqual([0.039]);
    expect(await fetched.json()).toEqual(body);
  });

  it("passes on an answer that is not JSON, or says no cost, without a cost", async () => {
    const costs: number[] = [];
    const listen = (usd: number) => costs.push(usd);
    const text = await costReadingFetch(listen, (async () => new Response("Bad gateway", { status: 502 })) as unknown as typeof fetch)("x");
    expect(await text.text()).toBe("Bad gateway");
    const json = await costReadingFetch(listen, (async () => new Response(JSON.stringify({ data: [] }))) as unknown as typeof fetch)("x");
    expect(await json.json()).toEqual({ data: [] });
    expect(costs).toEqual([]);
  });
});
