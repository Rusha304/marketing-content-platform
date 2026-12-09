import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { JudgeAnswer } from "@/lib/ai/post-image";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import type { ServiceClient } from "@/lib/db/service";
import { composeScene } from "@/lib/design/compose";
import { DesignDoc, defaultDesign } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
import { presetComposition } from "@/lib/design/layout/presets";
import type { Preset } from "@/lib/design/layout/schema";
import type { Ratio, Scene } from "@/lib/design/scene";
import { imageDimensions } from "@/lib/ingest/image";

// The lead's finished post behind AI_FINISHED_POSTS: the art director's layout
// first, three photographic scenes for it, each drawn as the whole post and
// judged, the winner cropped or made again for the other sizes, the product
// blended in, the words inked from the picture. Offline stand-ins throughout;
// no model is ever called.

const settings = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("@/lib/env", () => ({ env: () => settings.env }));

const spy = vi.hoisted(() => ({
  scenes: [] as { count: number; styles: number; prompt: string; images: Uint8Array[] }[],
  recomposed: [] as { ratio: string; winner: Uint8Array }[],
  blends: [] as { ratio: string; image: Uint8Array }[],
  judged: [] as Uint8Array[][],
  judge: null as null | ((count: number) => JudgeAnswer),
  fewer: false,
  blend: "same" as "same" | "wrong-shape" | "changed" | "fail",
}));
vi.mock("@/lib/ai/post-image", async (importOriginal) => {
  const original = await importOriginal<typeof import("@/lib/ai/post-image")>();
  const { encodePng } = await import("@/lib/ai/brand");
  return {
    ...original,
    generateScene: async (...args: Parameters<typeof original.generateScene>) => {
      const [brief, styles, deps, count = 1] = args;
      const made = await original.generateScene(brief, styles, deps, count);
      // A model that gives one option however many are asked for, and none when asked again.
      const images = spy.fewer ? (spy.scenes.length === 0 ? made.images.slice(0, 1) : []) : made.images;
      spy.scenes.push({ count, styles: styles.length, prompt: original.scenePrompt(brief), images });
      return { ...made, images };
    },
    recomposeScene: async (...args: Parameters<typeof original.recomposeScene>) => {
      spy.recomposed.push({ ratio: args[0].ratio, winner: args[1] });
      return original.recomposeScene(...args);
    },
    blendProduct: async (...args: Parameters<typeof original.blendProduct>) => {
      const [request] = args;
      spy.blends.push({ ratio: request.ratio, image: request.image });
      const made = await original.blendProduct(...args);
      if (spy.blend === "fail") return { images: [], mediaType: "image/png" };
      if (spy.blend === "wrong-shape") return { images: [encodePng(160, 90, () => [90, 90, 90])], mediaType: "image/png" };
      if (spy.blend === "changed") {
        const size = imageDimensions(request.image)!;
        return { images: [encodePng(size.width, size.height, (x) => (x % 2 ? [255, 0, 0] : [0, 0, 255]))], mediaType: "image/png" };
      }
      return made;
    },
    judgePostImages: async (...args: Parameters<typeof original.judgePostImages>) => {
      spy.judged.push(args[0].images.map((image) => image.bytes));
      return spy.judge ? spy.judge(args[0].images.length) : original.judgePostImages(...args);
    },
  };
});

const { aiPostEnabled, makeAiPost, setAiPostForTests, FIRST_OPTIONS, inkFor, cropKeeps, CROP_KEEPS } = await import("@/lib/jobs/handlers/ai-post");
const { mockJudgement, pickBest, scenePrompt, describeArea, mockPostBrief, BRIEF_INSTRUCTIONS, BLEND_PROMPT } = await import("@/lib/ai/post-image");
const { encodePng } = await import("@/lib/ai/brand");
const { overlapShare } = await import("@/lib/design/ai-post");

const WS = "11111111-1111-4111-8111-111111111111";
const PLATE = "22222222-2222-4222-8222-222222222222";
const PHOTO = "66666666-6666-4666-8666-666666666666";

/** A product cutout: a tall bottle shape on its own. */
const CUTOUT = encodePng(60, 120, (x, y) => (x > 15 && x < 45 && y > 10 ? [40, 90, 60] : [250, 250, 250]));

/**
 * Enough of the service client for the flow: every ai_calls row kept, every
 * plate stored under one id, `styles` pictures among the brand's style
 * references (read with .in("source_id", ...)), and with `product` a library
 * photo with a cutout.
 */
function fakeDb(styles = 0, product = false) {
  const calls: string[] = [];
  const stored: Uint8Array[] = [];
  const chain = (table: string, listed = false): unknown =>
    new Proxy(() => undefined, {
      get(_target, prop) {
        if (prop === "then") {
          const data =
            table === "assets"
              ? listed
                ? Array.from({ length: styles }, (_, i) => ({ bucket: "sources", storage_path: `style-${i}.png`, mime: "image/png" }))
                : product
                  ? { id: PLATE, kind: "image", mime: "image/png", bucket: "assets", storage_path: "photo.png", cutout_path: "cutout.png", description: "a green bottle", tags: {} }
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
        upload: async (_path: string, bytes: Uint8Array) => {
          stored.push(bytes);
          return { error: null };
        },
        download: async (path: string) =>
          path.startsWith("style-")
            ? { data: new Blob([new Uint8Array([1, 2, 3])]), error: null }
            : path === "cutout.png"
              ? { data: new Blob([new Uint8Array(CUTOUT)]), error: null }
              : { data: null, error: { message: "not here" } },
      }),
    },
  };
  return { db: db as unknown as ServiceClient, calls, stored };
}

const content = { headline: "Fresh pasta every weekend", subhead: "Handmade, Saturday and Sunday", body: "", cta: "Book a table", badge: "$12", photo: null };

function designInputs(photo: string | null, cutout: boolean): DesignInputs {
  return {
    post: {
      format: "single",
      language: "en",
      headline: content.headline,
      caption: "Fresh pasta, made by hand every Saturday and Sunday.",
      cta: content.cta,
      slides: [],
      assetId: photo,
      imageText: { headline: content.headline, subline: content.subhead, cta: content.cta, badge: content.badge },
    },
    badge: null,
    brand: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: false },
    placeholder: (field) => `[${field}]`,
    ...(cutout && photo ? { photoCutouts: { [photo]: true } } : {}),
  };
}

/** The art director's layout at one size, as the pipeline gives it. */
function layoutOf(preset: Preset, photo: string | null) {
  const doc = DesignDoc.parse({ ...defaultDesign("announcement"), layout: presetComposition(preset, { product: photo !== null, offer: true }) });
  return (ratio: Ratio, cutout: boolean): Scene | null => composeScene(doc, designInputs(photo, cutout), 0, ratio);
}

function input(tries = 1, options: { photo?: string | null; preset?: Preset } = {}) {
  const photo = options.photo ?? null;
  return {
    campaign: { id: "33333333-3333-4333-8333-333333333333", workspace_id: WS, channels: ["instagram" as const] },
    lead: { id: "44444444-4444-4444-8444-444444444444", workspace_id: WS, campaign_id: "33333333-3333-4333-8333-333333333333", channel: "instagram" } as never,
    drawn: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: false },
    look: { mood: ["warm"], imagery: "" },
    photo,
    contents: [{ ...content, photo }],
    idea: "A table set for the weekend",
    caption: "Fresh pasta, made by hand every Saturday and Sunday.",
    concept: { angle: "weekend ritual", visual: "a table set for the weekend" },
    facts: ["Pasta from $12"],
    layoutAt: layoutOf(options.preset ?? (photo ? "cutout" : "statement"), photo),
    tries,
    notes: [],
  };
}

beforeEach(() => {
  settings.env = { AI_MOCK: true, AI_FINISHED_POSTS: false };
  spy.scenes = [];
  spy.recomposed = [];
  spy.blends = [];
  spy.judged = [];
  spy.judge = null;
  spy.fewer = false;
  spy.blend = "same";
  setAiPostForTests(null);
});
afterEach(() => setAiPostForTests(null));

const count = (calls: string[], task: string) => calls.filter((call) => call === task).length;

describe("the switch", () => {
  it("is off by default: nothing is asked of any model and today's design stays", async () => {
    expect(aiPostEnabled()).toBe(false);
    const { db, calls } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect(made).toEqual({ reason: expect.stringContaining("not switched on") });
    expect(calls).toEqual([]);
    expect(spy.scenes).toEqual([]);
  });

  it("is on with AI_FINISHED_POSTS=1 when the image, design and review models are set up (no vision reading any more)", () => {
    settings.env = { AI_MOCK: true, AI_FINISHED_POSTS: true };
    expect(aiPostEnabled()).toBe(true);
    settings.env = { AI_MOCK: false, AI_FINISHED_POSTS: true, OPENROUTER_API_KEY: "key" };
    expect(aiPostEnabled()).toBe(false);
    settings.env = { ...settings.env, AI_CHAIN_IMAGE: "openrouter:qwen/qwen-image-3-pro" };
    expect(aiPostEnabled()).toBe(false);
    settings.env = { ...settings.env, AI_CHAIN_DESIGN: "openrouter:anthropic/claude-haiku-5.5", AI_CHAIN_REVIEW: "openrouter:google/gemini-3.8-flash" };
    expect(aiPostEnabled()).toBe(true);
    // Azure FLUX makes and edits the scene; a gpt-image deployment cannot (it takes no attached images).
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

  it("takes every place from the art director's layout at each size, and makes the scene for those places", async () => {
    const { db, calls } = fakeDb(0, true);
    const made = await makeAiPost(db, input(1, { photo: PHOTO }), { mockMode: true }, undefined);
    if (!("aiPost" in made)) throw new Error(made.reason);
    expect(Object.keys(made.aiPost.frames).sort()).toEqual(["1.91:1", "1:1", "4:5"]);
    for (const ratio of ["1:1", "4:5", "1.91:1"] as const) {
      const engine = layoutOf("cutout", PHOTO)(ratio, true)!;
      const at = (id: string) => engine.layers.find((layer) => layer.id === id)!;
      const frame = made.aiPost.frames[ratio]!;
      expect(frame.headline.box.x).toBeCloseTo(at("headline").x, 3);
      expect(frame.headline.box.width).toBeCloseTo(at("headline").width, 3);
      expect(frame.button!.box).toMatchObject({ x: expect.closeTo(at("cta-button").x, 3), y: expect.closeTo(at("cta-button").y, 3), width: expect.closeTo(at("cta-button").width, 3) });
      expect(frame.badge!.box.x).toBeCloseTo(at("badge-shape").x, 3);
      expect(frame.product).toMatchObject({ x: expect.closeTo(at("photo").x, 3), y: expect.closeTo(at("photo").y, 3), width: expect.closeTo(at("photo").width, 3) });
      expect(frame.plate).toBe(PLATE);
    }
    // One brief; one request for the three scenes; one judging; one scene made again (1.91:1); a blend per size.
    expect(calls[0]).toBe("post_brief");
    expect({ brief: count(calls, "post_brief"), images: count(calls, "generate_post"), judge: count(calls, "judge_post") }).toEqual({ brief: 1, images: 1 + 1 + 3, judge: 1 });
    expect(spy.scenes[0]).toMatchObject({ count: FIRST_OPTIONS });
    // The scene is asked for without any words or product, for the layout's places.
    const prompt = spy.scenes[0]!.prompt;
    expect(prompt).toContain("no words, letters, numbers, logos");
    expect(prompt).toContain("Show no product");
    expect(prompt).toMatch(/leave a natural, empty surface/);
    expect(prompt).not.toContain(content.headline);
  });

  it("judges the options as finished posts drawn on the server, never the bare scenes", async () => {
    const { db } = fakeDb(0, true);
    const made = await makeAiPost(db, input(1, { photo: PHOTO }), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    expect(spy.judged).toHaveLength(1);
    const judged = spy.judged[0]!;
    expect(judged).toHaveLength(3);
    for (const [index, image] of judged.entries()) {
      // Drawn at the export's size, not the scene's own, and so not the scene itself.
      expect(imageDimensions(image)).toEqual({ width: 1080, height: 1080 });
      expect(image).not.toEqual(spy.scenes[0]!.images[index]);
    }
  });

  it("crops the winner for a size that keeps most of it and makes it again, from itself, only for one that would not", async () => {
    expect(cropKeeps({ width: 1024, height: 1024 }, "4:5")).toBeGreaterThanOrEqual(CROP_KEEPS);
    expect(cropKeeps({ width: 1024, height: 1024 }, "1.91:1")).toBeLessThan(CROP_KEEPS);
    const { db } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    // The offline judge scores the second option best.
    expect(spy.recomposed).toEqual([{ ratio: "1.91:1", winner: spy.scenes[0]!.images[1] }]);
  });

  it("blends the real product into each size's scene and keeps that as the plate", async () => {
    const { db, stored } = fakeDb(0, true);
    const made = await makeAiPost(db, input(1, { photo: PHOTO }), { mockMode: true }, undefined);
    if (!("aiPost" in made)) throw new Error(made.reason);
    expect(spy.blends.map((blend) => blend.ratio).sort()).toEqual(["1.91:1", "1:1", "4:5"]);
    // The offline blend changes nothing: what was stored is the scene with the product placed on it.
    for (const blend of spy.blends) expect(stored).toContainEqual(blend.image);
    for (const frame of Object.values(made.aiPost.frames)) expect(frame!.shadow).toBeUndefined();
  });

  it.each(["wrong-shape", "changed", "fail"] as const)("draws a soft shadow in code when the blend comes back %s, and keeps the post", async (outcome) => {
    spy.blend = outcome;
    const { db, stored } = fakeDb(0, true);
    const made = await makeAiPost(db, input(1, { photo: PHOTO }), { mockMode: true }, undefined);
    if (!("aiPost" in made)) throw new Error(made.reason);
    for (const frame of Object.values(made.aiPost.frames)) {
      expect(frame!.shadow).toBeDefined();
      // Under the product, at its foot.
      expect(frame!.shadow!.y + frame!.shadow!.height).toBeGreaterThan(frame!.product!.y + frame!.product!.height * 0.5);
    }
    for (const blend of spy.blends) expect(stored).not.toContainEqual(blend.image);
  });

  it("stands the product in the largest place the words leave free when the layout's photo fills the canvas", async () => {
    const { db } = fakeDb(0, true);
    const made = await makeAiPost(db, input(1, { photo: PHOTO, preset: "hero" }), { mockMode: true }, undefined);
    if (!("aiPost" in made)) throw new Error(made.reason);
    for (const [ratio, frame] of Object.entries(made.aiPost.frames)) {
      const words = [frame!.headline.box, frame!.subline?.box, frame!.button?.box, frame!.badge?.box].filter((box) => box !== undefined);
      for (const box of words) expect(overlapShare(box, frame!.product!), ratio).toBe(0);
      expect(frame!.product!.width * frame!.product!.height, ratio).toBeLessThan(0.5);
    }
  });

  it("falls back to today's design when no option is good enough, and makes nothing more", async () => {
    spy.judge = (n) => ({ options: mockJudgement(n).options.map((option) => ({ ...option, overall: 4 })) });
    const { db, stored } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect(made).toEqual({ reason: "no option was good enough" });
    expect(spy.scenes).toHaveLength(1);
    expect(spy.recomposed).toEqual([]);
    expect(stored).toEqual([]);
  });

  it("uses what there is when the model gives fewer than three", async () => {
    spy.fewer = true;
    const { db } = fakeDb();
    const made = await makeAiPost(db, input(), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    expect(spy.scenes[0]!.images).toHaveLength(1);
    expect(spy.scenes.slice(1, 3)).toMatchObject([
      { count: 1, images: [] },
      { count: 1, images: [] },
    ]);
    expect(spy.judged.map((images) => images.length)).toEqual([1]);
  });

  it("attaches up to three of the brand's style references to the scenes, and works without any", async () => {
    const made = await makeAiPost(fakeDb(5).db, input(), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    expect(spy.scenes[0]!.styles).toBe(3);
    spy.scenes = [];
    const without = await makeAiPost(fakeDb(0).db, input(), { mockMode: true }, undefined);
    expect("aiPost" in without).toBe(true);
    expect(spy.scenes[0]!.styles).toBe(0);
  });

  it("makes one option for a redesign", async () => {
    const made = await makeAiPost(fakeDb().db, input(2), { mockMode: true }, undefined);
    expect("aiPost" in made).toBe(true);
    expect(spy.scenes[0]!.count).toBe(1);
    expect(spy.judged.map((images) => images.length)).toEqual([1]);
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
    await expect(makeAiPost(fakeDb().db, input(), { mockMode: true }, undefined)).resolves.toEqual({ reason: "the reviewer is down" });
  });
});

describe("the words' ink", () => {
  const plain = (hex: string) => Array.from({ length: 36 }, () => hex);
  it("keeps the brand's text colour where it reads, else near-black or white, whichever reads best", () => {
    expect(inkFor(plain("#f4f1ea"), "#1f2a44", "#ffffff")).toEqual({ color: "#1f2a44" });
    expect(inkFor(plain("#1c1c1c"), "#1f2a44", "#ffffff")).toEqual({ color: "#ffffff" });
    expect(inkFor(plain("#c8c8c8"), "#8a8a8a", "#ffffff")).toEqual({ color: "#141414" });
  });

  it("puts a soft panel in the page colour behind words over a busy picture", () => {
    const busy = Array.from({ length: 36 }, (_, i) => (i % 2 ? "#000000" : "#ffffff"));
    const ink = inkFor(busy, "#1f2a44", "#fbf7f0");
    expect(ink.scrim).toEqual({ fill: "#fbf7f0", opacity: expect.any(Number) });
    expect(ink.scrim!.opacity).toBeGreaterThan(0.5);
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

  it("asks the art director for a scene's brief, never for the ad's words", () => {
    expect(BRIEF_INSTRUCTIONS).toMatch(/concept.*mood.*composition.*product.*words.*lighting.*colour.*typography.*avoid/s);
    expect(BRIEF_INSTRUCTIONS).toContain("Never write the ad's words yourself");
    expect(BRIEF_INSTRUCTIONS).toContain("no words, letters, numbers, logos, buttons, badges or product");
    expect(brief.colour).toContain(DEFAULT_COLORS.primary);
  });

  it("describes the layout in plain words: calm where the words go, a surface where the product stands", () => {
    const prompt = scenePrompt({
      workspaceId: WS,
      ratio: "4:5",
      colors: DEFAULT_COLORS,
      mood: ["warm"],
      imagery: "",
      idea: "unused when there is a brief",
      creative: brief,
      map: { words: [{ x: 0.06, y: 0.06, width: 0.5, height: 0.2 }], product: { x: 0.55, y: 0.5, width: 0.4, height: 0.4 }, logo: null },
      styles: 2,
      notes: ["warmer light"],
    });
    expect(prompt).toContain(`- Concept: ${brief.concept}`);
    expect(prompt).toContain(`Keep ${describeArea({ x: 0.06, y: 0.06, width: 0.5, height: 0.2 })} calm, uncluttered and evenly lit`);
    expect(describeArea({ x: 0.06, y: 0.06, width: 0.5, height: 0.2 })).toBe("the upper left of the frame (from 6% to 56% across, 6% to 26% down)");
    expect(prompt).toContain("leave a natural, empty surface or space where an object of about that size can stand");
    expect(prompt).toContain("The attached images are the brand's own past work");
    expect(prompt).toContain("Change from the last version: warmer light");
    expect(prompt).not.toContain("unused when there is a brief");
    expect(prompt).not.toContain("- Words:");
    expect(BLEND_PROMPT).toContain("Do not redraw or alter the product");
  });

  it("keeps the layout map and the rules within the 5000 characters the image model reads, however long the brief", () => {
    const long = (n: number) => "a thorough art director writes long lines ".repeat(60).slice(0, n);
    const huge = { concept: long(1200), mood: long(900), composition: long(1500), product: long(1200), words: long(1200), lighting: long(900), colour: long(900), typography: long(900), avoid: Array.from({ length: 16 }, () => long(400)) };
    const map = { words: [{ x: 0.06, y: 0.06, width: 0.5, height: 0.2 }, { x: 0.06, y: 0.8, width: 0.3, height: 0.08 }], product: { x: 0.55, y: 0.5, width: 0.4, height: 0.4 }, logo: { x: 0.8, y: 0.9, width: 0.15, height: 0.06 } };
    const prompt = scenePrompt({ workspaceId: WS, ratio: "1:1", colors: DEFAULT_COLORS, mood: [], imagery: "", idea: "", creative: huge, map, styles: 3, notes: [long(300)] });
    const kept = prompt.slice(0, 5000);
    expect(kept).toContain("leave a natural, empty surface");
    expect(kept).toContain("Show no product");
    expect(kept).toContain("Absolutely no words, letters, numbers");
    expect(kept).toContain(`Keep ${describeArea(map.words[1]!)} calm`);
    expect(prompt.length).toBeLessThan(5000);
  });
});
