import { describe, expect, it } from "vitest";
import { parseChain } from "@/lib/ai/models";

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
