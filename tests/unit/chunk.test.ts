import { describe, expect, it } from "vitest";
import { chunkPages, estimateTokens, normalizeText } from "@/lib/ingest/chunk";

const sentence = (n: number) => `Sentence number ${n} talks about the product in some detail. `;

describe("estimateTokens", () => {
  it("counts about four Latin characters per token", () => {
    expect(estimateTokens("abcdefgh")).toBe(2);
  });

  it("counts Korean characters one by one", () => {
    expect(estimateTokens("가격은 만원")).toBe(5 + 1);
  });
});

describe("chunkPages", () => {
  it("keeps each chunk on its own page", () => {
    const chunks = chunkPages([
      { page: 1, text: "First page." },
      { page: 2, text: "Second page." },
    ]);
    expect(chunks.map((c) => [c.ordinal, c.page, c.content])).toEqual([
      [0, 1, "First page."],
      [1, 2, "Second page."],
    ]);
  });

  it("splits long text near the target size with overlap", () => {
    const text = Array.from({ length: 400 }, (_, i) => sentence(i)).join("");
    const chunks = chunkPages([{ page: null, text }], { targetTokens: 200, overlapTokens: 40 });
    expect(chunks.length).toBeGreaterThan(5);
    for (const chunk of chunks) {
      expect(chunk.tokenEstimate).toBeLessThanOrEqual(200);
      expect(chunk.page).toBeNull();
    }
    for (let i = 1; i < chunks.length; i++) {
      const previous = chunks[i - 1]?.content ?? "";
      const firstSentence = chunks[i]?.content.split(". ")[0] ?? "";
      expect(previous).toContain(firstSentence);
    }
  });

  it("covers every sentence of the input", () => {
    const text = Array.from({ length: 120 }, (_, i) => sentence(i)).join("");
    const joined = chunkPages([{ page: 3, text }], { targetTokens: 150, overlapTokens: 20 })
      .map((c) => c.content)
      .join(" ");
    for (let i = 0; i < 120; i++) expect(joined).toContain(`number ${i} `);
  });

  it("breaks a long run with no spaces, such as Korean without spacing", () => {
    const text = "가".repeat(2500);
    const chunks = chunkPages([{ page: 1, text }], { targetTokens: 800, overlapTokens: 100 });
    expect(chunks.length).toBeGreaterThanOrEqual(4);
    for (const chunk of chunks) expect(chunk.tokenEstimate).toBeLessThanOrEqual(800);
    // Nothing is lost, even when the text repeats.
    const unique = chunks.reduce((n, c) => n + c.content.length, 0);
    expect(unique).toBeGreaterThanOrEqual(2500);
  });

  it("does not add a chunk that only repeats the overlap", () => {
    const text = Array.from({ length: 60 }, (_, i) => sentence(i)).join("");
    const chunks = chunkPages([{ page: 1, text }], { targetTokens: 100, overlapTokens: 30 });
    const last = chunks.at(-1)?.content ?? "";
    expect(last).toContain("number 59 ");
    expect(chunks.filter((c) => c.content.includes("number 59 "))).toHaveLength(1);
  });

  it("stops at the chunk cap and keeps ordinals continuous", () => {
    const pages = Array.from({ length: 50 }, (_, i) => ({ page: i + 1, text: sentence(i) }));
    const chunks = chunkPages(pages, { maxChunks: 10 });
    expect(chunks).toHaveLength(10);
    expect(chunks.map((c) => c.ordinal)).toEqual([...Array(10).keys()]);
  });

  it("drops empty pages", () => {
    expect(chunkPages([{ page: 1, text: "  \n\n " }])).toEqual([]);
  });
});

describe("normalizeText", () => {
  it("collapses spacing but keeps paragraphs", () => {
    expect(normalizeText("A  \t b\r\n\r\n\r\n\nC")).toBe("A b\n\nC");
  });
});
