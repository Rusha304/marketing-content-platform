import { lookKey } from "@/lib/design/layout/schema";
import { describe, expect, it } from "vitest";
import type { ContextFact } from "@/lib/campaigns/context";
import type { Database } from "@/lib/db/types";
import { designFingerprint } from "@/lib/design/art";
import type { ArtDirection } from "@/lib/design/art-schema";
import { compositionKey, type Composition } from "@/lib/design/layout/schema";
import { checkedAltText, copyFields, excludedMentions, typedText } from "@/lib/jobs/handlers/copy";
import { fitLayout, layoutKey, layoutVariants, makeLayoutUnique } from "@/lib/jobs/handlers/layouts";
import { describeDesign, fitFinding, lookAsDrawn, makeUnique, reviewRecord } from "@/lib/jobs/handlers/pipeline";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { defaultDesign } from "@/lib/design/document";
import { randomComposition } from "@/lib/design/layout/random";

type PostRow = Database["public"]["Tables"]["post_variants"]["Row"];

const post = (extra: Partial<PostRow> = {}): PostRow =>
  ({
    id: "00000000-0000-4000-8000-000000000001",
    format: "single",
    language: "en",
    headline: "Brighter skin",
    caption: "Our serum, now $39.",
    cta: "Shop now",
    slides: [],
    hashtags: [],
    link: null,
    image_text: { headline: "Glow in 4 weeks", subline: "Now $39", cta: "Shop", badge: "20% off" },
    ...extra,
  }) as PostRow;

const graphic = (fields: { field: string; text: string }[]) => fields.filter((part) => part.field === "graphic").map((part) => part.text);

describe("the words on a post's graphic, as the checks read them", () => {
  it("count while the graphic shows them", () => {
    expect(graphic(copyFields(post()))).toEqual(["Glow in 4 weeks", "Now $39", "Shop", "20% off"]);
  });

  it("give way to text typed over them in the editor, even an empty slot", () => {
    const typed = typedText({ version: 1, template: "announcement", text: { "0:badge": "Spring sale", "0:subhead": "" }, frames: {} });
    // The badge and subline the AI wrote are not drawn, so they are not checked; what was typed is.
    expect(graphic(copyFields(post(), typed))).toEqual(["Glow in 4 weeks", "Shop", "Spring sale"]);
  });

  it("are not read for a carousel, which draws its slides instead", () => {
    expect(graphic(copyFields(post({ format: "carousel" })))).toEqual([]);
  });
});

const fact = (extra: Partial<ContextFact>): ContextFact => ({
  id: "00000000-0000-4000-8000-000000000009",
  sourceId: null,
  subject: "Serum",
  attribute: "price",
  valueText: "$34.99",
  valueNumber: 34.99,
  currency: "USD",
  valueDate: null,
  page: null,
  ...extra,
});

describe("details the owner left out", () => {
  it("are matched in the post's own language, by the fact's value", () => {
    const euro = fact({ valueText: "19,99 €", valueNumber: 19.99, currency: "EUR" });
    expect(excludedMentions([{ field: "caption", text: "Ahora por solo 19,99 €." }], [euro], "es")).toEqual(["19,99 €"]);
  });

  it("are matched by date, however the post writes it", () => {
    const end = fact({ attribute: "promo_end_date", valueText: "31/03/2027", valueNumber: null, currency: null, valueDate: "2027-03-31" });
    expect(excludedMentions([{ field: "caption", text: "Hasta el 31/03/2027." }], [end], "es")).toEqual(["31/03/2027"]);
  });
});

describe("the reviewer's description of a graphic", () => {
  const copy = copyFields(post());

  it("is kept when it states nothing the post does not", () => {
    expect(checkedAltText("A serum bottle with the words Now $39 and 20% off", copy, [], "en")).toBe(
      "A serum bottle with the words Now $39 and 20% off",
    );
  });

  it("is dropped when it states a price the post does not", () => {
    expect(checkedAltText("Poster: 30% off all serums", copy, [], "en")).toBeNull();
  });

  it("is dropped when it mentions a detail the owner left out", () => {
    const leftOut = fact({ valueText: "$39", valueNumber: 39 });
    expect(checkedAltText("A bottle priced at $39", copy, [leftOut], "en")).toBeNull();
  });

  it("is dropped when it carries a placeholder", () => {
    expect(checkedAltText("Open {{confirm:hours}}", copy, [], "en")).toBeNull();
  });
});

const ART: ArtDirection = {
  mode: "light",
  accent: "accent",
  fonts: "brand",
  decor: "minimal",
  seed: 1,
  mirror: false,
  photo: "warm",
  logo: "top-left",
  background: null,
  extras: [],
};

describe("making a design its own", () => {
  it("keeps a design nobody has made", () => {
    expect(makeUnique("split", ART, new Set())).toMatchObject({ art: ART, unique: true });
  });

  it("finds a free variant long after mirroring and colour modes run out", () => {
    const taken = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const next = makeUnique("split", ART, taken);
      expect(next.unique).toBe(true);
      expect(taken.has(next.fingerprint)).toBe(false);
      taken.add(next.fingerprint);
    }
  });

  it("does not count a photo treatment with no photo, or a logo place with no logo, as a difference", () => {
    const drawn = { photo: false, logo: false };
    const taken = new Set([makeUnique("split", ART, new Set(), drawn).fingerprint]);
    const other = { ...ART, photo: "cool" as const, logo: "bottom-right" as const };
    const next = makeUnique("split", other, taken, drawn);
    // Only photo and logo differ, which draw nothing different: it is changed in a way that shows.
    expect(next.art.photo).toBe("cool");
    expect(designFingerprint("split", { ...next.art, photo: "natural", logo: "auto" })).not.toBe(
      designFingerprint("split", { ...ART, photo: "natural", logo: "auto" }),
    );
  });
});

describe("the stored review", () => {
  it("leaves out the least important problems rather than outgrow its column", () => {
    const long = "검토 결과 문제가 있습니다. ".repeat(25).slice(0, 400);
    const issues = Array.from({ length: 30 }, (_, i) => ({
      area: "copy" as const,
      severity: i % 2 ? ("minor" as const) : ("major" as const),
      problem: long,
      fix: "rewrite_copy" as const,
      instruction: long,
    }));
    const record = reviewRecord({ score: 4, issues, altText: "", summary: "Check the copy." }, 1, { review: {} }, 0) as {
      issues: { severity: string }[];
    };
    expect(Buffer.byteLength(JSON.stringify(record))).toBeLessThan(32_000);
    expect(record.issues.length).toBeGreaterThan(0);
    expect(record.issues.length).toBeLessThan(30);
    // Major problems are kept first.
    expect(record.issues.every((issue) => issue.severity === "major")).toBe(true);
  });
});

const LAYOUT: Composition = {
  photo: { placement: "left", shape: "arch", scale: 0.6, tilt: 0 },
  background: "duo",
  text: { anchor: "middle-left", align: "left", panel: "none", headline: "huge", scale: "bold" },
  motif: { kind: "rings", place: "top-right", intensity: 0.5 },
  badge: "burst",
  cta: "pill",
  seed: 12,
};

const withPhoto = { photo: true, background: false };
const noPhoto = { photo: false, background: false };

describe("a composed layout, as it is drawn", () => {
  it("keeps a photo's place only when there is a photo to fill it", () => {
    expect(fitLayout(LAYOUT, withPhoto)).toEqual(LAYOUT);
    const poster = fitLayout(LAYOUT, noPhoto);
    expect(poster.photo.placement).toBe("none");
    // A frame with no photo in it draws nothing, so it is not what makes the layout its own.
    expect(compositionKey(poster).split("/")[1]).toBe("-");
  });

  it("paints the generated page style only when there is a generated background", () => {
    expect(fitLayout({ ...LAYOUT, background: "generated" }, withPhoto).background).toBe("gradient");
    expect(fitLayout({ ...LAYOUT, background: "generated" }, { photo: true, background: true }).background).toBe("generated");
  });

  it("counts two layouts that differ only in the badge or the button as one", () => {
    expect(layoutKey({ ...LAYOUT, badge: "stamp", cta: "arrow" })).toBe(layoutKey(LAYOUT));
    expect(layoutKey({ ...LAYOUT, text: { ...LAYOUT.text, anchor: "bottom" } })).not.toBe(layoutKey(LAYOUT));
  });
});

describe("making a layout its own", () => {
  it("keeps a layout nobody in the campaign or the workspace has", () => {
    expect(makeLayoutUnique(LAYOUT, withPhoto, { campaign: new Set() })).toMatchObject({ layout: LAYOUT, unique: true });
  });

  it("moves the photo first when another post of the campaign has the look, and never just mirrors it", () => {
    const next = makeLayoutUnique(LAYOUT, withPhoto, { campaign: new Set([lookKey(LAYOUT)]) });
    expect(next.unique).toBe(true);
    expect(next.layout.photo.placement).not.toBe("left");
    // Right for left is the same look mirrored.
    expect(next.layout.photo.placement).not.toBe("right");
    expect(lookKey(next.layout)).not.toBe(lookKey(LAYOUT));
    expect(next.key).toBe(lookKey(next.layout));
    expect(next.layout.text).toEqual(LAYOUT.text);
  });

  it("passes over variants the post's words do not fit", () => {
    const left = (layout: { photo: { placement: string } }) => layout.photo.placement !== "top";
    const next = makeLayoutUnique(LAYOUT, withPhoto, { campaign: new Set([lookKey(LAYOUT)]) }, left);
    expect(next.layout.photo.placement).not.toBe("top");
  });

  it("never drops the photo of a post that has one, nor adds one to a post without", () => {
    for (const variant of [...layoutVariants(LAYOUT, withPhoto)].slice(0, 400)) expect(variant.photo.placement).not.toBe("none");
    for (const variant of [...layoutVariants(LAYOUT, noPhoto)].slice(0, 400)) expect(variant.photo.placement).toBe("none");
    for (const variant of [...layoutVariants(LAYOUT, withPhoto)].slice(0, 400)) expect(variant.background).not.toBe("generated");
  });

  it("gives every variant a key of its own, the same way every time", () => {
    const keys = [...layoutVariants(LAYOUT, withPhoto)].slice(0, 300).map(layoutKey);
    expect(new Set(keys).size).toBe(keys.length);
    expect([...layoutVariants(LAYOUT, withPhoto)].slice(0, 300).map(layoutKey)).toEqual(keys);
  });

  it("gives each post of a large campaign a layout no other has, even when the art director repeats itself", () => {
    const campaign = new Set<string>();
    const compositions = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const material = i % 3 === 0 ? noPhoto : withPhoto;
      const next = makeLayoutUnique(LAYOUT, material, { campaign });
      expect(next.unique).toBe(true);
      expect(campaign.has(next.key)).toBe(false);
      campaign.add(next.key);
      compositions.add(compositionKey(next.layout));
    }
    expect(compositions.size).toBe(30);
    expect(campaign.size).toBe(30);
  });

  it("avoids the workspace's recent layouts while one is free, and only the campaign's after that", () => {
    const recent = new Set([...layoutVariants(LAYOUT, withPhoto)].slice(0, 5).map(layoutKey));
    const next = makeLayoutUnique(LAYOUT, withPhoto, { campaign: new Set(), recent });
    expect(recent.has(layoutKey(next.layout))).toBe(false);
    const all = new Set([...layoutVariants(LAYOUT, noPhoto)].map(layoutKey));
    const crowded = makeLayoutUnique(LAYOUT, noPhoto, { campaign: new Set([lookKey(fitLayout(LAYOUT, noPhoto))]), recent: all });
    expect(crowded.unique).toBe(true);
    expect(crowded.key).not.toBe(lookKey(fitLayout(LAYOUT, noPhoto)));
  });

  it("does not count a frame on a full-bleed photo as a difference", () => {
    const full = { ...LAYOUT, photo: { ...LAYOUT.photo, placement: "full" as const, shape: "rect" as const } };
    const keys = [...layoutVariants(full, withPhoto)].slice(0, 200).map(layoutKey);
    expect(keys.filter((key) => key.startsWith("full/") && !key.startsWith("full/rect/"))).toEqual([]);
  });
});

describe("the fingerprint of a composed design", () => {
  it("covers the layout as well as the art, in the stored format", () => {
    const one = makeUnique("split", ART, new Set(), undefined, undefined, LAYOUT);
    const other = makeUnique("split", ART, new Set(), undefined, undefined, { ...LAYOUT, background: "solid" });
    expect(one.fingerprint).toMatch(/^[0-9a-f]{16,64}$/);
    expect(one.fingerprint).not.toBe(other.fingerprint);
    // The template is only the fallback when a layout is drawn: it does not make the design another one.
    expect(makeUnique("quote", ART, new Set(), undefined, undefined, LAYOUT).fingerprint).toBe(one.fingerprint);
  });

  it("is described by its layout for the art director and the reviewer", () => {
    expect(describeDesign("split", ART, LAYOUT)).toMatch(/^layout: photo left in a arch frame/);
    expect(describeDesign("split", ART)).toMatch(/^template split/);
  });
});

describe("fitFinding", () => {
  const look = { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true };
  const doc = defaultDesign("announcement");
  const postWith = (fields: Partial<PostRow>): PostRow =>
    ({
      channel: "facebook",
      language: "en",
      format: "single",
      headline: "Spring tune-up week",
      caption: "Bring your bike in this week.",
      cta: "Book now",
      link: null,
      hashtags: [],
      slides: [],
      claims: [],
      template_key: "announcement",
      asset_id: null,
      concept: {},
      image_text: {},
      ...fields,
    }) as unknown as PostRow;
  const LONG = "A full service with new brake pads, gear tuning, a wheel true and a safety check on every part";
  const imageText = (subline: string, cta = "Book now") => ({ headline: "Spring tune-up week", subline, cta, badge: null });
  /** The findings across many composed layouts; the ones with none are left out. */
  const across = (row: PostRow, badge: string | null = null) =>
    Array.from({ length: 300 }, (_, seed) => fitFinding(row, null, badge, look, randomComposition(seed, { photo: false }), doc)).filter(
      (found): found is NonNullable<typeof found> => found !== null,
    );

  it("names the subline that does not fit, and asks for it shorter", () => {
    const found = across(postWith({ image_text: imageText(LONG) }));
    expect(found.length).toBeGreaterThan(0);
    for (const item of found.filter((each) => each.problem.includes("subline"))) {
      expect(item.area).toBe("text_fit");
      expect(item.fix).toBe("rewrite_image_text");
      const target = Number(/at most (\d+) characters/.exec(item.problem)?.[1]);
      expect(target).toBeLessThan(Array.from(LONG).length);
    }
    expect(found.some((each) => each.problem.includes("subline"))).toBe(true);
  });

  it("names the button label when the button is what does not fit", () => {
    const cta = "Book your complete spring bike service";
    const found = across(postWith({ image_text: imageText("Ready the same day.", cta) }));
    const button = found.filter((item) => item.problem.includes("button label"));
    expect(button.length).toBeGreaterThan(0);
    for (const item of button) expect(Number(/at most (\d+) characters/.exec(item.problem)?.[1])).toBeLessThan(Array.from(cta).length);
  });

  it("finds nothing when the words fit", () => {
    expect(across(postWith({ image_text: imageText("Ready the same day.") }))).toEqual([]);
  });

  it("checks the words with the logo at the size the design keeps", () => {
    const brand = { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, logoTone: null };
    expect(lookAsDrawn(brand, true, undefined, 1.69).logoScale).toBe(1.69);
    expect(lookAsDrawn(brand, true, undefined, undefined)).not.toHaveProperty("logoScale");
    // A bigger logo takes room from the words: somewhere, words that fit beside the usual logo do not beside it.
    const row = postWith({ image_text: imageText("A full service with new brake pads, gear tuning and a wheel true") });
    const findings = (logoScale?: number) =>
      Array.from({ length: 300 }, (_, seed) => fitFinding(row, null, null, lookAsDrawn(brand, true, undefined, logoScale), randomComposition(seed, { photo: false }), doc) !== null);
    const usual = findings();
    const bigger = findings(1.69);
    expect(bigger.some((found, seed) => found && !usual[seed])).toBe(true);
  });

  it("always asks for fewer characters than there are, however short the line", () => {
    const japanese = "ブレーキ調整とギア調整と安全点検をすべて含むフルサービスです";
    const found = across(postWith({ language: "ja", image_text: { headline: "春のメンテナンス週間", subline: japanese, cta: "予約する", badge: null } }));
    for (const item of found) {
      const target = /at most (\d+) characters/.exec(item.problem)?.[1];
      if (!target) continue;
      const part = item.problem.includes("subline") ? japanese : item.problem.includes("headline") ? "春のメンテナンス週間" : "予約する";
      expect(Number(target)).toBeLessThan(Array.from(part).length);
    }
  });

  it("checks a carousel's cover by its first slide, not by words the cover never draws", () => {
    const slides = [
      { headline: "Spring tune-up week", body: "Brakes, gears and a safety check." },
      { headline: "What we check", body: "Every part, top to bottom." },
      { headline: "Book a slot", body: "Same-day service." },
    ];
    // A long subline written for a single image is not on the cover.
    expect(across(postWith({ format: "carousel", slides, image_text: imageText(LONG) }))).toEqual([]);
    // A long first slide is, and its fix goes to the copy, where the slides are.
    const crammed = across(postWith({ format: "carousel", slides: [{ headline: LONG, body: "Brakes and gears." }, ...slides.slice(1)], image_text: imageText("Short.") }));
    expect(crammed.length).toBeGreaterThan(0);
    for (const item of crammed) {
      expect(item.fix).toBe("rewrite_copy");
      expect(item.problem).not.toContain("subline");
    }
    expect(crammed.some((item) => item.problem.includes("first slide's headline"))).toBe(true);
  });
});
