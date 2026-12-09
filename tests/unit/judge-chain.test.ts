import { describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", () => ({ env: () => settings.env }));

const { chainVariableFor, configuredChain } = await import("@/lib/ai/router");

describe("the judge's own chain", () => {
  it("is the review chain when AI_CHAIN_JUDGE is not set", () => {
    settings.env = { AI_CHAIN_REVIEW: "openrouter:google/gemini-3.8-flash", OPENROUTER_API_KEY: "k" };
    expect(chainVariableFor("judge_post")).toBe("AI_CHAIN_REVIEW");
    expect(configuredChain("judge_post", "image").map((link) => link.model)).toEqual(["google/gemini-3.8-flash"]);
  });

  it("is AI_CHAIN_JUDGE when it is set, and only for the judge", () => {
    settings.env = { AI_CHAIN_REVIEW: "openrouter:google/gemini-3.8-flash", AI_CHAIN_JUDGE: "openrouter:anthropic/claude-sonnet-5.5,openrouter:google/gemini-3.8-flash", OPENROUTER_API_KEY: "k" };
    expect(chainVariableFor("judge_post")).toBe("AI_CHAIN_JUDGE");
    expect(configuredChain("judge_post", "image").map((link) => link.model)).toEqual(["anthropic/claude-sonnet-5.5", "google/gemini-3.8-flash"]);
    expect(chainVariableFor("review_post")).toBe("AI_CHAIN_REVIEW");
  });
});

describe("what one AI-made post may cost", () => {
  it("follows the image model first in the chain", async () => {
    const { postCostUsd } = await import("@/lib/jobs/handlers/ai-post");
    settings.env = { AI_CHAIN_IMAGE: "azure:FLUX.2-pro", AZURE_OPENAI_ENDPOINT: "https://r.openai.azure.com", AZURE_OPENAI_API_KEY: "k" };
    expect(postCostUsd()).toBeCloseTo(0.48, 2);
    settings.env = { AI_CHAIN_IMAGE: "openrouter:google/gemini-3-pro-image-preview", OPENROUTER_API_KEY: "k" };
    expect(postCostUsd()).toBeCloseTo(1.42, 2);
  });
});
