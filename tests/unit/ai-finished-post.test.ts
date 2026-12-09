import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JudgeAnswer } from "@/lib/ai/post-image";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import type { ServiceClient } from "@/lib/db/service";

// The lead's finished post, made by the image model behind AI_FINISHED_POSTS:
// a creative brief, three options, the judge's best kept, only the winner made
// at the other sizes. Offline stand-ins throughout; no model is ever called.

const settings = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", () => ({ env: () => settings.env }));

const spy = vi.hoisted(() => ({
  generated: [] as { count: number; references: Uint8Array[]; kinds: string[]; images: Uint8Array[] }[],
  judged: [] as number[],
  judge: null as null | ((count: number) => JudgeAnswer),
  fewer: false,
  dirtyPlate: false,
  dirtyOnce: 0,
}));
vi.mock("@/lib/ai/post-image", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ai/post-image")>();
  return {
    ...original,
    generatePostImage: async (...args: Parameters<typeof original.generatePostImage>) => {
      const [brief, references, deps, count = 1] = args;
      const made = await original.generatePostImage(brief, references, deps, count);
      // A model that gives one option however many are asked for, and none when asked again (other sizes as usual).
      const options = !brief.references.includes("adapting");
      const images = spy.fewer && options ? (spy.generated.length === 0 ? made.images.slice(0, 1) : []) : made.images;
      spy.generated.push({ count, references, kinds: brief.references, images });
      return { ...made, images };
    },
    readPlate: async (...args: Parameters<typeof original.readPlate>) => {
      const reading = await original.readPlate(...args);
      const dirty = spy.dirtyPlate || spy.dirtyOnce > 0;
      if (spy.dirtyOnce > 0) spy.dirtyOnce -= 1;
      return dirty ? { elements: [...original.mockPostReading("1:1", { subline: false, button: false, badge: false, logo: false }).elements] } : reading;
    },
    judgePostImages: async (...args: Parameters<typeof original.judgePostImages>) => {
      spy.judged.push(args[0].images.length);
      return spy.judge ? spy.judge(args[0].images.length) : original.judgePostImages(...args);
    },
  };
});

const { aiPostEnabled, makeAiPost, setAiPostForTests, FIRST_OPTIONS } = await import("@/lib/jobs/handlers/ai-post");
const { mockJudgement, pickBest, postImagePrompt, referenceLines, mockPostBrief, BRIEF_INSTRUCTIONS } = await import("@/lib/ai/post-image");

const WS = "11111111-1111-4111-8111-111111111111";
const PLATE = "22222222-2222-4222-8222-222222222222";

/**
 * Enough of the service client for the flow: every ai_calls row kept, every
 * plate stored under one id, and `styles` pictures among the brand's style
 * references (read with .in("source_id", ...)).
 */
function fakeDb(styles = 0) {
  const calls: string[] = [];
  const chain = (table: string, listed = false): unknown =>
    new Proxy(() => undefined, {
      get(_target, prop) {
        if (prop === "then") {
          const data =
            table === "assets"
              ? listed
                ? Array.from({ length: styles }, (_, i) => ({ bucket: "sources", storage_path: `style-${i}.png`, mime: "image/png" }))
                : { id: PLATE }
              : table === "sources"
                ? Array.from({ length: styles ? 1 : 0 }, () => ({ id: "55555555-5555-4555-8555-555555555555" }))
                : null;
          return (resolve: (value: unknown) => void) => resolve({ data, error: null });
        }
        return (row?: { task?: string }) => {
          if (prop === "insert" && table === "ai_calls" && row?.task) calls.push(row.task);
          return chain(table, listed || prop === "in");
        };
      },
    });
  const db = {
    from: (table: string) => chain(table),
    rpc: async () => ({ data: 0, error: null }),
    storage: {
      from: () => ({
        upload: async () => ({ error: null }),
        download: async (path: string) =>
          path.startsWith("style-") ? { data: new Blob([new Uint8Array([1, 2, 3])]), error: null } : { data: null, error: { message: "not here" } },
      }),
    },
  };
  return { db: db as unknown as ServiceClient, calls };
}

const content = { headline: "Fresh pasta every weekend", subhead: "Handmade, Saturday and Sunday", body: "", cta: "Book a table", badge: "$12", photo: null };

function input(tries = 1) {
  return {
    campaign: { id: "33333333-3333-4333-8333-333333333333", workspace_id: WS, channels: ["instagram" as const] },
    lead: { id: "44444444-4444-4444-8444-444444444444", workspace_id: WS, campaign_id: "33333333-3333-4333-8333-333333333333", channel: "instagram" } as never,
    drawn: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: false },
    look: { mood: ["warm"], imagery: "" },
    photo: null,
    contents: [content],
    idea: "A table set for the weekend",
    caption: "Fresh pasta, made by hand every Saturday and Sunday.",
    concept: { angle: "weekend ritual", visual: "a table set for the weekend" },
    facts: ["Pasta from $12"],
    tries,
    notes: [],
  };
}

beforeEach(() => {
  settings.env = { AI_MOCK: true, AI_FINISHED_POSTS: false };
  spy.generated = [];
  spy.judged = [];
  spy.judge = null;
  spy.fewer = false;
  spy.dirtyPlate = false;
  spy.dirtyOnce = 0;
  setAiPostForTests(null);
});
afterEach(() => setAiPostForTests(null));

describe("the switch", () => {
  it("is off by default: nothing is asked of any model and today's design stays", async () => {
    expect(aiPostEnabled()).toBe(false);
    const { db, calls } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect(made).toEqual({ reason: expect.stringContaining("not switched on") });
    expect(calls).toEqual([]);
    expect(spy.generated).toEqual([]);
  });

  it("is on with AI_FINISHED_POSTS=1 when every model it needs is set up", () => {
    settings.env = { AI_MOCK: true, AI_FINISHED_POSTS: true };
    expect(aiPostEnabled()).toBe(true);
    // Real models: none set up, then the image chain alone is not enough.
    settings.env = { AI_MOCK: false, AI_FINISHED_POSTS: true, OPENROUTER_API_KEY: "key" };
    expect(aiPostEnabled()).toBe(false);
    settings.env = { ...settings.env, AI_CHAIN_IMAGE: "openrouter:qwen/qwen-image-3-pro" };
    expect(aiPostEnabled()).toBe(false);
    settings.env = {
      ...settings.env,
      AI_CHAIN_VISION: "openrouter:google/gemini-3.5-flash-lite",
      AI_CHAIN_DESIGN: "openrouter:anthropic/claude-haiku-5.5",
      AI_CHAIN_REVIEW: "openrouter:google/gemini-3.8-flash",
    };
    expect(aiPostEnabled()).toBe(true);
    // Azure FLUX makes and cleans the banner; a gpt-image deployment cannot (it takes no attached images).
    settings.env = { ...settings.env, AZURE_OPENAI_ENDPOINT: "https://res.openai.azure.com", AZURE_OPENAI_API_KEY: "k", AI_CHAIN_IMAGE: "azure:gpt-image-1" };
    expect(aiPostEnabled()).toBe(false);
    settings.env = { ...settings.env, AI_CHAIN_IMAGE: "azure:FLUX.2-pro" };
    expect(aiPostEnabled()).toBe(true);
  });
});

describe("the finished post", () => {
  beforeEach(() => {
    settings.env = { AI_MOCK: true, AI_FINISHED_POSTS: true };
  });

  it("writes the brief first, makes three options at the first size, keeps the judge's best and makes only it at the other sizes", async () => {
    const { db, calls } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    if (!("aiPost" in made)) throw new Error(made.reason);
    expect(Object.keys(made.aiPost.frames).sort()).toEqual(["1.91:1", "1:1", "4:5"]);

    expect(calls[0]).toBe("post_brief");
    const [options, ...sizes] = spy.generated;
    expect(options).toMatchObject({ count: FIRST_OPTIONS });
    expect(options!.images).toHaveLength(3);
    expect(spy.judged).toEqual([3]);
    // The offline judge scores the second option best: each other size is made from it, and only from it.
    expect(sizes).toHaveLength(2);
    for (const size of sizes) {
      expect(size.count).toBe(1);
      expect(size.kinds[0]).toBe("adapting");
      expect(size.references[0]).toEqual(options!.images[1]);
    }
    // Every call logged: one brief, one request for the options, one judging, two sizes, a reading, a clean copy and
    // the clean copy's check per size.
    const count = (task: string) => calls.filter((call) => call === task).length;
    expect({ brief: count("post_brief"), generate: count("generate_post"), judge: count("judge_post"), read: count("read_post_layout"), clean: count("clean_post") }).toEqual({
      brief: 1,
      generate: 3,
      judge: 1,
      read: 6,
      clean: 3,
    });
  });

  it("falls back to today's design when a clean copy still shows words, a logo or the product", async () => {
    spy.dirtyPlate = true;
    const { db } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect(made).toEqual({ reason: expect.stringContaining("the clean copy still shows the headline") });
  });

  it("tries a size once more when its first clean copy is not clean, and keeps the post", async () => {
    spy.dirtyOnce = 1;
    const { db, calls } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    if (!("aiPost" in made)) throw new Error(made.reason);
    expect(Object.keys(made.aiPost.frames).sort()).toEqual(["1.91:1", "1:1", "4:5"]);
    expect(calls.filter((call) => call === "clean_post")).toHaveLength(4);
  });

  it("falls back to today's design when no option is good enough, and makes nothing more", async () => {
    spy.judge = (count) => ({ options: mockJudgement(count).options.map((option) => ({ ...option, overall: 4 })) });
    const { db, calls } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect(made).toEqual({ reason: "no option was good enough" });
    expect(spy.generated).toHaveLength(1);
    expect(calls.filter((call) => call === "clean_post")).toEqual([]);
  });

  it("uses what there is when the model gives fewer than three", async () => {
    spy.fewer = true;
    const { db } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    // Asked for three, given one, asked for the other two side by side and given none: the one is judged.
    expect(spy.generated[0]!.images).toHaveLength(1);
    expect(spy.generated.slice(1, 3)).toMatchObject([
      { count: 1, images: [] },
      { count: 1, images: [] },
    ]);
    expect(spy.judged).toEqual([1]);
  });

  it("attaches up to three of the brand's style references to the options, and works without any", async () => {
    const { db } = fakeDb(5);
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    const [options, ...sizes] = spy.generated;
    expect(options!.kinds).toEqual(["style", "style", "style"]);
    expect(options!.references).toHaveLength(3);
    // The other sizes match the winner, not the references.
    for (const size of sizes) expect(size.kinds).toEqual(["adapting"]);

    spy.generated = [];
    const without = await makeAiPost(fakeDb(0).db, input(), { mockMode: true }, undefined);
    expect("aiPost" in without).toBe(true);
    expect(spy.generated[0]!.kinds).toEqual([]);
  });

  it("makes one option for a redesign", async () => {
    const { db } = fakeDb();
    const made = await makeAiPost(db, input(2), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    expect(spy.generated[0]!.count).toBe(1);
    expect(spy.judged).toEqual([1]);
  });

  it("gives up before paying for anything when the run has too little time left", async () => {
    const { db, calls } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, Date.now() + 60_000);
    expect(made).toEqual({ reason: "too little time left in this run" });
    expect(calls).toEqual([]);
  });

  it("never throws: a failing judge is a reason", async () => {
    spy.judge = () => {
      throw new Error("the reviewer is down");
    };
    const { db } = fakeDb();
    await expect(makeAiPost(db, input(), { mockMode: true }, undefined)).resolves.toEqual({ reason: "the reviewer is down" });
  });
});

describe("the judge", () => {
  const option = (n: number, overall: number, part = overall) => ({ option: n, composition: part, product: part, words: part, brand: part, polish: part, publishable: part, overall });

  it("keeps the best overall, then the best parts", () => {
    expect(pickBest({ options: [option(1, 7), option(2, 9), option(3, 8)] }, 3)).toBe(1);
    expect(pickBest({ options: [option(1, 8, 6), option(2, 8, 8), option(3, 7)] }, 3)).toBe(1);
  });

  it("keeps none below the minimum, nor one with a poor part, nor an option it was not shown", () => {
    expect(pickBest({ options: [option(1, 5), option(2, 4)] }, 2)).toBeNull();
    expect(pickBest({ options: [{ ...option(1, 9), words: 2 }, option(2, 6)] }, 2)).toBe(1);
    expect(pickBest({ options: [option(4, 10), option(1, 7)] }, 3)).toBe(0);
    expect(pickBest({ options: [] }, 3)).toBeNull();
  });
});

describe("the prompts", () => {
  const brief = mockPostBrief({
    workspaceId: WS,
    words: { headline: "Fresh pasta", subline: "Every weekend", badge: "$12", button: "Book" },
    caption: "Fresh pasta every weekend.",
    concept: { visual: "a table set for the weekend" },
    facts: ["Pasta from $12"],
    colors: DEFAULT_COLORS,
    fonts: { heading: "Inter", body: "Inter" },
    mood: ["warm"],
    imagery: "",
    product: "a bowl of tagliatelle",
    notes: [],
  });

  it("asks the art director for a brief, never for the ad's words", () => {
    expect(BRIEF_INSTRUCTIONS).toMatch(/concept.*mood.*composition.*product.*words.*lighting.*colour.*typography.*avoid/s);
    expect(BRIEF_INSTRUCTIONS).toContain("Never write the ad's words yourself");
    expect(brief.colour).toContain(DEFAULT_COLORS.primary);
  });

  it("builds the image prompt from the brief and the exact words", () => {
    const prompt = postImagePrompt({
      workspaceId: WS,
      ratio: "4:5",
      words: { headline: "Fresh pasta", subline: "Every weekend", badge: "$12", button: "Book" },
      colors: DEFAULT_COLORS,
      fonts: { heading: "Inter", body: "Inter" },
      mood: ["warm"],
      imagery: "",
      idea: "unused when there is a brief",
      creative: brief,
      references: ["cutout", "logo"],
      adapting: null,
      notes: [],
    });
    expect(prompt).toContain(`- Concept: ${brief.concept}`);
    expect(prompt).toContain(`- Lighting: ${brief.lighting}`);
    expect(prompt).toContain('- the headline, large: "Fresh pasta"');
    expect(prompt).toContain('(the offer badge): "$12"');
    expect(prompt).toContain('(a call to action): "Book"');
    expect(prompt).not.toContain("unused when there is a brief");
  });

  it("names each attached image by its place, with or without style references", () => {
    const plain = referenceLines(["cutout", "logo"], null);
    expect(plain[0]).toMatch(/^The first attached image is the product, cut out/);
    expect(plain[1]).toMatch(/^The second attached image is the brand's logo/);
    expect(plain.join(" ")).not.toContain("past work");

    const styled = referenceLines(["photo", "logo", "style", "style", "style"], null);
    expect(styled[0]).toMatch(/^The first attached image is the product photo/);
    expect(styled[1]).toMatch(/^The second attached image is the brand's logo/);
    expect(styled[2]).toBe(
      "The third, fourth, fifth attached images are the brand's own past work: match their style, finish and quality. Never copy their words, logos, people or products.",
    );

    // No logo and no product: the logo's place is the first style reference's.
    const bare = referenceLines(["style"], null);
    expect(bare[0]).toMatch(/^The first attached image is the brand's own past work/);
    expect(bare.join(" ")).toContain("There is no product photo");
    expect(bare.join(" ")).toContain("There is no logo");

    const adapting = referenceLines(["adapting", "cutout", "logo"], "4:5");
    expect(adapting[0]).toMatch(/^The first attached image is this ad at 4:5/);
    expect(adapting[1]).toMatch(/^The second attached image is the product/);
  });
});
