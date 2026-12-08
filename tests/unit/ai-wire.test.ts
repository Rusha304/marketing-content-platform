import type { JSONSchema7 } from "ai";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  ArtAnswer,
  BrandReading,
  CampaignDraft,
  CampaignSuggestionAnswer,
  ClaimCheck,
  CrosscheckFacts,
  DocumentReading,
  ExtractedFacts,
  ImageDescription,
  InjectionVerdict,
  onePostPerChannel,
  Polish,
  ReviewVerdict,
  Rewrite,
  SourceLabel,
  StyleProfile,
  Transcreation,
} from "@/lib/ai/schemas";
import { forModel, strictSchema, withoutAddedNulls, withoutLimits } from "@/lib/ai/wire";
import { Phrasing } from "@/lib/analytics/phrase";

const BOUNDS = /"(minLength|maxLength|minItems|maxItems|pattern|format|minimum|maximum|exclusiveMinimum|exclusiveMaximum)"/;
const BOUND_KEYWORDS = ["minLength", "maxLength", "minItems", "maxItems", "pattern", "format", "minimum", "maximum", "exclusiveMinimum", "exclusiveMaximum"];

/** Every schema the router sends to a model. */
const SENT: [string, z.ZodType][] = [
  ["ExtractedFacts", ExtractedFacts],
  ["CrosscheckFacts", CrosscheckFacts],
  ["ImageDescription", ImageDescription],
  ["DocumentReading", DocumentReading],
  ["StyleProfile", StyleProfile],
  ["CampaignDraft", onePostPerChannel(CampaignDraft, ["instagram", "facebook"])],
  ["Transcreation", onePostPerChannel(Transcreation, ["instagram"])],
  ["Rewrite", Rewrite],
  ["ClaimCheck", ClaimCheck],
  ["ArtAnswer", ArtAnswer],
  ["ReviewVerdict", ReviewVerdict],
  ["Polish", Polish],
  ["BrandReading", BrandReading],
  ["CampaignSuggestionAnswer", CampaignSuggestionAnswer],
  ["SourceLabel", SourceLabel],
  ["InjectionVerdict", InjectionVerdict],
  ["Phrasing", Phrasing],
];

/** Every schema node inside `schema`, with the path to it. */
function nodes(schema: unknown, path = "$"): [string, JSONSchema7][] {
  if (!schema || typeof schema !== "object") return [];
  const node = schema as JSONSchema7;
  const inner: [string, JSONSchema7][] = [];
  for (const [name, sub] of Object.entries(node.properties ?? {})) inner.push(...nodes(sub, `${path}.${name}`));
  for (const [i, sub] of [...(node.anyOf ?? []), ...(node.oneOf ?? []), ...(node.allOf ?? [])].entries()) {
    inner.push(...nodes(sub, `${path}|${i}`));
  }
  if (node.items) inner.push(...nodes(node.items, `${path}[]`));
  return [[path, node], ...inner];
}

const POST = {
  channel: "instagram",
  language: "en",
  format: "single",
  headline: "Brighter skin in four weeks",
  caption: "Our vitamin C serum brightens skin in four weeks.",
  cta: "Shop now",
  link: null,
  hashtags: [],
  claims: [],
  templateKey: "split",
  assetId: null,
};
const DRAFT = {
  brief: { audience: "Skincare fans", objective: "launch", mainMessage: "Brighter skin", callToAction: "Shop now", sourcesUsed: [] },
  posts: [POST],
  missing: [],
};

describe("the schema sent to a model", () => {
  it.each([
    ["DocumentReading", DocumentReading],
    ["ExtractedFacts", ExtractedFacts],
    ["ImageDescription", ImageDescription],
    ["StyleProfile", StyleProfile],
  ])("has no bounds for %s, but keeps its shape", async (_name, schema) => {
    const wire = JSON.stringify(await forModel(schema).jsonSchema);
    expect(wire).not.toMatch(BOUNDS);
    expect(wire).toContain('"required"');
  });

  it("keeps enums, nullability and property names that look like keywords", () => {
    const loose = withoutLimits(
      z.toJSONSchema(
        z.object({ format: z.string().max(3), pattern: z.enum(["a", "b"]), when: z.iso.date().nullable() }),
        { target: "draft-7" },
      ) as never,
    );
    const text = JSON.stringify(loose);
    expect(Object.keys((loose as { properties: object }).properties)).toEqual(["format", "pattern", "when"]);
    expect(text).toContain('"enum":["a","b"]');
    expect(text).toContain('"type":"null"');
    expect(text).not.toContain("maxLength");
  });

  it("still checks an answer against every bound", async () => {
    const wire = forModel(ExtractedFacts);
    const fact = {
      subject: "Plan",
      attribute: "price",
      valueText: "$19",
      valueNumber: 19,
      currency: "USD",
      valueDate: null,
      chunkOrdinal: 0,
      confidence: 0.9,
    };
    expect(await wire.validate!({ facts: [fact] })).toMatchObject({ success: true });
    expect(await wire.validate!({ facts: [{ ...fact, currency: "usd" }] })).toMatchObject({ success: false });
    expect(await wire.validate!({ facts: [{ ...fact, confidence: 2 }] })).toMatchObject({ success: false });
    expect(await wire.validate!({ facts: [{ ...fact, valueDate: "31/03/2027" }] })).toMatchObject({ success: false });
  });

  it("asks for an image's role, focus, colours and quality, from every provider", async () => {
    const wire = (await forModel(ImageDescription).jsonSchema) as JSONSchema7;
    expect(wire.required).toEqual(expect.arrayContaining(["role", "focus", "colors", "quality"]));
    expect(JSON.stringify(wire.properties?.role)).toContain("whichever brand it belongs to");
    // An older cached answer has none of them, and still reads.
    expect(ImageDescription.parse({ description: "A bottle", visibleText: "" })).toMatchObject({ role: null, colors: null });
  });
});

describe("the strict schema", () => {
  it.each(SENT)("lists every property as required and closes every object in %s", async (_name, schema) => {
    const wire = await forModel(schema, { strict: true }).jsonSchema;
    expect(JSON.stringify(wire)).not.toContain('"$ref"');
    for (const [path, node] of nodes(wire)) {
      // Keywords only: PostDraft has a property called "format".
      expect(Object.keys(node), path).not.toContain("default");
      expect(Object.keys(node).filter((key) => BOUND_KEYWORDS.includes(key)), path).toEqual([]);
      if (node.properties) {
        expect(node.required, path).toEqual(Object.keys(node.properties));
        expect(node.additionalProperties, path).toBe(false);
      }
    }
  });

  it("lets an optional property be null, and keeps a property named like a keyword", () => {
    const strict = strictSchema(
      withoutLimits(z.toJSONSchema(z.object({ default: z.string().optional(), note: z.string().nullable() }), { target: "draft-7" }) as never),
    ) as JSONSchema7;
    expect(strict.required).toEqual(["default", "note"]);
    expect(strict.properties?.default).toEqual({ anyOf: [{ type: "string" }, { type: "null" }] });
    // Already nullable, so left as Zod wrote it.
    expect(strict.properties?.note).toEqual({ type: ["string", "null"] });
  });

  it("drops the default Zod writes for .catch(null), in both forms", async () => {
    expect(JSON.stringify(await forModel(BrandReading, { strict: true }).jsonSchema)).not.toContain('"default"');
    expect(JSON.stringify(await forModel(BrandReading).jsonSchema)).not.toContain('"default"');
    expect(JSON.stringify(await forModel(ImageDescription).jsonSchema)).not.toContain('"default"');
  });

  it("leaves the plain form's optional properties optional", async () => {
    const wire = (await forModel(Polish).jsonSchema) as JSONSchema7;
    const post = wire.properties?.post as JSONSchema7;
    expect(post.required).not.toContain("slides");
    expect(post.required).not.toContain("imageText");
  });
});

describe("an answer to the strict schema", () => {
  const draft = forModel(CampaignDraft, { strict: true });

  it("reads null in an optional property as left out", async () => {
    const answer = {
      ...DRAFT,
      posts: [{ ...POST, slides: null, concept: null, imageText: null }],
      adaptation: null,
    };
    const result = await draft.validate!(answer);
    expect(result).toMatchObject({ success: true });
    const post = (result as { value: CampaignDraft }).value.posts[0]!;
    expect("slides" in post && post.slides !== undefined).toBe(false);
    expect(post.imageText).toBeUndefined();
    expect(post.link).toBeNull();
  });

  it("reads null in a slide's optional body as left out", async () => {
    const post = { ...POST, format: "carousel", slides: [{ headline: "One", body: null }, { headline: "Two", body: "More" }] };
    const result = await draft.validate!({ ...DRAFT, posts: [post] });
    expect(result).toMatchObject({ success: true });
    expect((result as { value: CampaignDraft }).value.posts[0]!.slides).toEqual([{ headline: "One" }, { headline: "Two", body: "More" }]);
  });

  it("still accepts an answer that leaves optional properties out", async () => {
    expect(await draft.validate!(DRAFT)).toMatchObject({ success: true });
  });

  it("still refuses null where the schema needs a value", async () => {
    expect(await draft.validate!({ ...DRAFT, posts: [{ ...POST, headline: null }] })).toMatchObject({ success: false });
  });

  it("keeps nulls the schema allows", () => {
    const loose = withoutLimits(z.toJSONSchema(CampaignDraft, { target: "draft-7" }) as never);
    const cleaned = withoutAddedNulls({ ...DRAFT, posts: [{ ...POST, assetId: null, imageText: { headline: "a", subline: "b", cta: "c", badge: null } }] }, loose) as typeof DRAFT;
    expect(cleaned.posts[0]).toMatchObject({ link: null, assetId: null, imageText: { badge: null } });
  });
});

describe("the words for the graphic", () => {
  const text = { headline: "Brighter skin", subline: "Vitamin C serum, now in stores", cta: "Shop now", badge: null };

  it("keeps a label over its length rather than refusing every post with it", async () => {
    const long = { ...text, cta: "Book your free consultation" };
    const result = await forModel(CampaignDraft, { strict: true }).validate!({ ...DRAFT, posts: [{ ...POST, imageText: long }] });
    expect(result).toMatchObject({ success: true });
    expect((result as { value: CampaignDraft }).value.posts[0]!.imageText?.cta).toBe("Book your free consultation");
  });

  it("drops words for the graphic that are nonsense, and keeps the post", async () => {
    const essay = { ...text, cta: "Click ".repeat(40) };
    const result = await forModel(CampaignDraft).validate!({ ...DRAFT, posts: [{ ...POST, imageText: essay }] });
    expect(result).toMatchObject({ success: true });
    expect((result as { value: CampaignDraft }).value.posts[0]!.imageText).toBeUndefined();
  });
});
