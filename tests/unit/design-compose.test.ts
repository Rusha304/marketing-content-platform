import { describe, expect, it } from "vitest";
import { DEFAULT_COLORS, DEFAULT_FONTS } from "@/lib/brand/defaults";
import { captionLead, composeScene, frameContent, frameKinds, frameText, resolveColor, shorten } from "@/lib/design/compose";
import { DesignDoc, defaultDesign, MAX_DESIGN_BYTES, type FrameEdits } from "@/lib/design/document";
import {
  designSize,
  moveLayer,
  reorderLayer,
  resetFrame,
  setLayerColor,
  setLayerHidden,
  setPhoto,
  setTemplate,
  setText,
} from "@/lib/design/edits";
import type { DesignInputs, PostCopy } from "@/lib/design/inputs";
import { nodeSpecs, prepareScene } from "@/lib/design/render";
import type { Scene } from "@/lib/design/scene";

const POST_PHOTO = "0b8f1e52-7c4d-4a1b-9e3f-2d6c8a7b5e41";
const OTHER_PHOTO = "c3a9d7e1-5b2f-4e8a-8d6c-1f0e9b7a3c52";

function inputs(post: Partial<PostCopy> = {}, rest: Partial<DesignInputs> = {}): DesignInputs {
  return {
    post: {
      format: "single",
      language: "en",
      headline: "Spring sale on every bike",
      caption: "Every bike is 20% off until {{confirm:promo_end_date}}. Come in and ride one today!\n#bikes #sale",
      cta: "Shop now",
      slides: [],
      assetId: POST_PHOTO,
      ...post,
    },
    badge: "20% off",
    brand: { colors: DEFAULT_COLORS, fonts: DEFAULT_FONTS, hasLogo: true },
    placeholder: (field) => `[${field}]`,
    ...rest,
  };
}

const CAROUSEL = inputs({
  format: "carousel",
  slides: [
    { headline: "Spring is here" },
    { headline: "Fitted for you", body: "We measure you before you ride." },
    { headline: "Free service", body: "Every bike comes with a {{confirm:terms}} check." },
    { headline: "Visit us", body: "Open every day." },
  ],
});

const layer = (scene: Scene, id: string) => scene.layers.find((item) => item.id === id);
const textOf = (scene: Scene, slot: string) => {
  const found = scene.layers.find((item) => item.slot === slot);
  return found?.type === "text" ? found.text : undefined;
};

/** Freezes a document all the way down, so any change to it throws. */
function frozen<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const child of Object.values(value)) frozen(child);
    Object.freeze(value);
  }
  return value;
}

const withFrame = (doc: DesignDoc, key: string, edits: FrameEdits): DesignDoc => ({ ...doc, frames: { ...doc.frames, [key]: edits } });

describe("the caption lead", () => {
  it("takes the first sentence, without the hashtags or links", () => {
    expect(captionLead("Big news! We are open late.")).toBe("Big news!");
    expect(captionLead("#new Our shop at https://example.com/shop is open. Come by.")).toBe("Our shop at is open.");
    expect(captionLead("Visit www.example.com today")).toBe("Visit today");
    expect(captionLead("Book at https://example.com. Open daily.")).toBe("Book at.");
    expect(captionLead("Book at www.example.com, then ride. Bye.")).toBe("Book at, then ride.");
    expect(captionLead("Prices from 3.5 dollars")).toBe("Prices from 3.5 dollars");
  });

  it("takes the first line when it has no sentence end, skipping lines that were only tags", () => {
    expect(captionLead("#bikes #sale\n\nNew bikes in store\nSee you soon")).toBe("New bikes in store");
    expect(captionLead("We're #1 in town")).toBe("We're #1 in town");
    expect(captionLead("")).toBe("");
  });

  it("cuts a long lead to 140 characters at a word boundary", () => {
    const long = `${"word ".repeat(40)}end.`;
    const lead = captionLead(long);
    expect(Array.from(lead).length).toBeLessThanOrEqual(140);
    expect(lead.endsWith("word…")).toBe(true);
    expect(shorten("abc defg", 6)).toBe("abc…");
    expect(shorten("abc defg", 5)).toBe("abc…");
    expect(shorten("abc defg", 8)).toBe("abc defg");
  });

  it("cuts text with no spaces where the limit falls", () => {
    const lead = shorten("가".repeat(200), 140);
    expect(Array.from(lead)).toHaveLength(140);
    expect(lead.endsWith("가…")).toBe(true);
  });
});

describe("frame content", () => {
  it("follows the post until someone types over a slot", () => {
    const doc = defaultDesign("announcement");
    expect(frameContent(doc, inputs(), 0)).toEqual({
      headline: "Spring sale on every bike",
      subhead: "Every bike is 20% off until [promo_end_date].",
      body: "",
      cta: "Shop now",
      badge: "20% off",
      photo: POST_PHOTO,
    });
    const typed = setText(doc, 0, "headline", "Ride into spring");
    expect(frameContent(typed, inputs(), 0).headline).toBe("Ride into spring");
    expect(frameContent(typed, inputs({ headline: "A rewrite" }), 0).headline).toBe("Ride into spring");
    expect(frameContent(setText(typed, 0, "headline", null), inputs({ headline: "A rewrite" }), 0).headline).toBe("A rewrite");
  });

  it("hides a slot someone emptied", () => {
    const doc = setText(defaultDesign("announcement"), 0, "subhead", "");
    expect(frameContent(doc, inputs(), 0).subhead).toBe("");
    expect(layer(composeScene(doc, inputs(), 0, "1:1"), "subhead")).toBeUndefined();
  });

  it("carries the post's language, so its text is drawn in that script's face", () => {
    const scene = composeScene(defaultDesign("announcement"), inputs(), 0, "1:1");
    expect(scene.language).toBe(inputs().post.language);
    // Through fitting, scrims and drawing: a Japanese post's kanji-only headline is drawn in Noto Sans JP.
    const japanese = composeScene(defaultDesign("announcement"), inputs({ language: "ja", headline: "期間限定" }), 0, "1:1");
    const prepared = prepareScene(japanese, (text, font) => Array.from(text).length * font.size * 0.5);
    const headline = nodeSpecs(prepared, { photos: {}, logo: null }).find((node) => node.kind === "text" && node.attrs.text?.includes("期間限定"));
    expect(headline?.kind === "text" && headline.attrs.fontFamily).toMatch(/^"Noto Sans JP"/);
  });

  it("shows placeholders in typed text, post text and slides", () => {
    const doc = setText(defaultDesign("announcement"), 0, "cta", "Book by {{confirm:promo_end_date}}");
    expect(frameContent(doc, inputs({ headline: "Sale ends {{confirm:promo_end_date}}" }), 0)).toMatchObject({
      headline: "Sale ends [promo_end_date]",
      cta: "Book by [promo_end_date]",
    });
    expect(frameContent(defaultDesign("carousel"), CAROUSEL, 2).body).toBe("Every bike comes with a [terms] check.");
  });

  it("gives a carousel one frame per slide, and anything else one frame", () => {
    const doc = defaultDesign("carousel");
    expect(frameKinds(doc, CAROUSEL)).toEqual(["cover", "content", "content", "closing"]);
    expect(frameKinds(doc, inputs({ format: "carousel", slides: [{ headline: "A" }, { headline: "B" }] }))).toEqual(["cover", "closing"]);
    expect(frameKinds(doc, inputs({ format: "carousel", slides: [{ headline: "Only one" }] }))).toEqual(["single"]);
    expect(frameKinds(doc, inputs())).toEqual(["single"]);
  });

  it("fills each slide from its own copy, the badge on the cover and the call to action on the closing slide", () => {
    const doc = defaultDesign("carousel");
    expect(frameContent(doc, CAROUSEL, 0)).toMatchObject({ headline: "Spring is here", body: "", subhead: "", cta: "", badge: "20% off" });
    expect(frameContent(doc, CAROUSEL, 1)).toMatchObject({
      headline: "Fitted for you",
      body: "We measure you before you ride.",
      cta: "",
      badge: null,
    });
    expect(frameContent(doc, CAROUSEL, 3)).toMatchObject({ headline: "Visit us", body: "Open every day.", cta: "Shop now", badge: null });
    expect(frameContent(setText(doc, 1, "headline", "Made to measure"), CAROUSEL, 1).headline).toBe("Made to measure");
    expect(textOf(composeScene(doc, CAROUSEL, 3, "4:5"), "cta")).toBe("Shop now");
  });

  it("follows the post's photo unless one is chosen or removed", () => {
    const doc = defaultDesign("photo-overlay");
    expect(frameContent(doc, inputs(), 0).photo).toBe(POST_PHOTO);
    expect(frameContent(setPhoto(doc, OTHER_PHOTO), inputs(), 0).photo).toBe(OTHER_PHOTO);
    const none = setPhoto(doc, null);
    expect(frameContent(none, inputs(), 0).photo).toBeNull();
    expect(layer(composeScene(none, inputs(), 0, "1:1"), "photo")?.type).toBe("shape");
    expect(frameContent(setPhoto(none, undefined), inputs(), 0).photo).toBe(POST_PHOTO);
  });
});

describe("frame edits", () => {
  const base = defaultDesign("announcement");

  it("moves a layer in one ratio only", () => {
    const doc = moveLayer(base, 0, "1:1", "headline", { x: 0.1, y: 0.2, width: 0.5, height: 0.3 });
    expect(layer(composeScene(doc, inputs(), 0, "1:1"), "headline")).toMatchObject({ x: 0.1, y: 0.2, width: 0.5, height: 0.3 });
    expect(layer(composeScene(doc, inputs(), 0, "4:5"), "headline")).toEqual(layer(composeScene(base, inputs(), 0, "4:5"), "headline"));
  });

  it("keeps colours by role, so a kit change carries through", () => {
    const doc = setLayerColor(setLayerColor(base, 0, "1:1", "headline", "accent"), 0, "1:1", "background", "secondary");
    const scene = composeScene(doc, inputs(), 0, "1:1");
    expect(layer(scene, "headline")).toMatchObject({ style: { color: DEFAULT_COLORS.accent } });
    expect(layer(scene, "background")).toMatchObject({ style: { fill: DEFAULT_COLORS.secondary } });
    const kit = { ...DEFAULT_COLORS, accent: "#15803d" };
    const rebranded = composeScene(doc, inputs({}, { brand: { colors: kit, fonts: DEFAULT_FONTS, hasLogo: true } }), 0, "1:1");
    expect(layer(rebranded, "headline")).toMatchObject({ style: { color: "#15803d" } });
    expect(resolveColor("white", kit)).toBe("#ffffff");
    expect(resolveColor("black", kit)).toBe("#000000");
  });

  it("paints a recoloured gradient in the chosen colour, keeping a glow's fade", () => {
    const doc = setLayerColor(setLayerColor(base, 0, "1:1", "background", "secondary"), 0, "1:1", "glow", "accent");
    const scene = composeScene(doc, inputs(), 0, "1:1");
    const background = layer(scene, "background");
    // A gradient would paint over the fill, so a solid one replaces it.
    expect(background?.type === "shape" && background.style.gradient).toBeFalsy();
    expect(background).toMatchObject({ style: { fill: DEFAULT_COLORS.secondary } });
    const glow = layer(scene, "glow");
    expect(glow?.type).toBe("shape");
    if (glow?.type !== "shape") return;
    expect(glow.style.fill).toBe(DEFAULT_COLORS.accent);
    expect(glow.style.gradient?.stops.map((stop) => stop.color)).toEqual([DEFAULT_COLORS.accent, DEFAULT_COLORS.accent]);
    expect(glow.style.gradient?.stops.at(-1)?.opacity).toBe(0);
  });

  it("removes hidden layers until they are shown again", () => {
    const hidden = setLayerHidden(base, 0, "1:1", "subhead", true);
    expect(layer(composeScene(hidden, inputs(), 0, "1:1"), "subhead")).toBeUndefined();
    const shown = setLayerHidden(hidden, 0, "1:1", "subhead", false);
    expect(layer(composeScene(shown, inputs(), 0, "1:1"), "subhead")).toBeDefined();
    // Nothing is left behind once the only edit is undone.
    expect(shown.frames).toEqual({});
  });

  it("draws listed layers in the stored order, the rest above them, and ignores ids it does not have", () => {
    const doc = withFrame(base, "0:1:1", { layers: { ghost: { x: 0.5, hidden: true } }, order: ["headline", "ghost", "background", "headline"] });
    const ids = composeScene(doc, inputs(), 0, "1:1").layers.map((item) => item.id);
    expect(ids.slice(0, 2)).toEqual(["headline", "background"]);
    const template = composeScene(base, inputs(), 0, "1:1").layers.map((item) => item.id);
    expect(ids.slice(2)).toEqual(template.filter((id) => id !== "headline" && id !== "background"));
  });

  it("reorders from the order the editor shows", () => {
    const shown = composeScene(base, inputs(), 0, "1:1").layers.map((item) => item.id);
    const doc = reorderLayer(base, 0, "1:1", "headline", "back", shown);
    const ids = composeScene(doc, inputs(), 0, "1:1").layers.map((item) => item.id);
    expect(ids).toEqual(["headline", ...shown.filter((id) => id !== "headline")]);
  });

  it("applies the right frame of a carousel", () => {
    const doc = moveLayer(defaultDesign("carousel"), 2, "1.91:1", "body", { x: 0.5, y: 0.2, width: 0.4, height: 0.6 });
    expect(layer(composeScene(doc, CAROUSEL, 2, "1.91:1"), "body")).toMatchObject({ x: 0.5, width: 0.4 });
    expect(layer(composeScene(doc, CAROUSEL, 1, "1.91:1"), "body")).not.toMatchObject({ x: 0.5, width: 0.4 });
  });
});

describe("editing a design", () => {
  const typed = frozen(setText(defaultDesign("split"), 0, "headline", "Ride into spring"));
  const edited = frozen(setLayerColor(moveLayer(typed, 0, "4:5", "headline", { x: 0.1, y: 0.1, width: 0.5, height: 0.2 }), 0, "1:1", "rule", "primary"));

  it("never changes the document it was given, and returns one that parses", () => {
    const steps = [
      moveLayer(edited, 0, "1:1", "headline", { x: 0.2, y: 0.3, width: 0.4, height: 0.2 }),
      setLayerColor(edited, 0, "9:16", "subhead", "white"),
      setLayerHidden(edited, 0, "4:5", "logo", true),
      setLayerHidden(edited, 0, "4:5", "logo", false),
      reorderLayer(edited, 0, "1:1", "photo", "front", ["photo", "rule", "headline"]),
      setText(edited, 1, "body", "Typed"),
      setText(edited, 0, "headline", null),
      setPhoto(edited, OTHER_PHOTO),
      setPhoto(edited, null),
      setPhoto(edited, undefined),
      setTemplate(edited, "quote"),
      resetFrame(edited, 0, "4:5"),
    ];
    for (const doc of steps) expect(DesignDoc.parse(doc)).toEqual(doc);
    expect(edited.frames["0:4:5"]?.layers.headline).toEqual({ x: 0.1, y: 0.1, width: 0.5, height: 0.2 });
  });

  it("keeps a moved layer partly on the canvas and within the stored limits", () => {
    const far = moveLayer(edited, 0, "1:1", "headline", { x: 5, y: -5, width: 0.123456, height: 9 });
    const patch = far.frames["0:1:1"]?.layers.headline;
    expect(patch).toEqual({ x: 0.9876, y: -1, width: 0.1235, height: 2 });
    const tiny = moveLayer(edited, 0, "1:1", "headline", { x: -3, y: 0.5, width: 0, height: 0.0001 });
    expect(tiny.frames["0:1:1"]?.layers.headline).toEqual({ x: -0.009, y: 0.5, width: 0.01, height: 0.01 });
    expect(moveLayer(edited, 0, "1:1", "headline", { x: Number.NaN, y: 0, width: 1, height: 1 })).toBe(edited);
    expect(DesignDoc.safeParse(far).success).toBe(true);
  });

  it("moves a layer one step or all the way up or down the stack", () => {
    const order = ["photo", "rule", "headline", "cta"];
    const after = (move: "forward" | "backward" | "front" | "back", id = "rule") =>
      reorderLayer(typed, 0, "1:1", id, move, order).frames["0:1:1"]?.order;
    expect(after("forward")).toEqual(["photo", "headline", "rule", "cta"]);
    expect(after("backward")).toEqual(["rule", "photo", "headline", "cta"]);
    expect(after("front")).toEqual(["photo", "headline", "cta", "rule"]);
    expect(after("back")).toEqual(["rule", "photo", "headline", "cta"]);
    expect(reorderLayer(typed, 0, "1:1", "cta", "forward", order)).toBe(typed);
    expect(reorderLayer(typed, 0, "1:1", "missing", "front", order)).toBe(typed);
  });

  it("keeps typed text and the photo when switching templates, but drops frame edits", () => {
    const withPhoto = setPhoto(edited, OTHER_PHOTO);
    const switched = setTemplate(withPhoto, "quote");
    expect(switched).toMatchObject({ template: "quote", frames: {}, photo: OTHER_PHOTO, text: { "0:headline": "Ride into spring" } });
    expect(setTemplate(edited, "split")).toBe(edited);
  });

  it("resets one frame and leaves the others", () => {
    const reset = resetFrame(edited, 0, "4:5");
    expect(Object.keys(reset.frames)).toEqual(["0:1:1"]);
    expect(resetFrame(reset, 0, "4:5")).toBe(reset);
  });

  it("keeps typed text within the stored limit", () => {
    const long = setText(typed, 0, "body", `${"a".repeat(499)}😀`);
    expect(long.text["0:body"]).toBe("a".repeat(499));
    expect(DesignDoc.safeParse(long).success).toBe(true);
  });

  it("refuses ids that could not be stored", () => {
    expect(() => setPhoto(typed, "not-a-uuid")).toThrow(RangeError);
    expect(() => setText(typed, 100, "headline", "x")).toThrow(RangeError);
    expect(() => setLayerHidden(typed, 0, "1:1", "Not An Id", true)).toThrow(RangeError);
  });

  it("measures the stored size in bytes", () => {
    const korean = setText(typed, 0, "subhead", "봄 세일");
    expect(designSize(korean) - designSize(typed)).toBe(new TextEncoder().encode(',"0:subhead":"봄 세일"').length);
    expect(designSize(defaultDesign("split"))).toBeLessThan(MAX_DESIGN_BYTES);
  });
});

describe("the text a person edits", () => {
  it("keeps placeholders as written, so editing never turns one into its label", () => {
    const doc = defaultDesign("announcement");
    const raw = frameText(doc, inputs({ headline: "Ends {{confirm:promo_end_date}}" }), 0);
    expect(raw.headline).toBe("Ends {{confirm:promo_end_date}}");
    expect(raw.subhead).toBe("Every bike is 20% off until {{confirm:promo_end_date}}.");
    // What is drawn shows the label instead.
    expect(frameContent(doc, inputs({ headline: "Ends {{confirm:promo_end_date}}" }), 0).headline).toBe("Ends [promo_end_date]");
  });

  it("prefers typed text, raw too", () => {
    const doc = setText(defaultDesign("announcement"), 0, "headline", "Now {{confirm:terms}}");
    expect(frameText(doc, inputs(), 0).headline).toBe("Now {{confirm:terms}}");
    expect(frameContent(doc, inputs(), 0).headline).toBe("Now [terms]");
  });

  it("never cuts a long caption's lead inside a placeholder", () => {
    // The 140-character limit falls inside the placeholder.
    const caption = `${"Every bike in the shop is reduced for the season ".repeat(2)}and more bikes arrive soon until {{confirm:promo_end_date}} only.`;
    const lead = frameText(defaultDesign("announcement"), inputs({ caption }), 0).subhead ?? "";
    expect(lead.endsWith("…")).toBe(true);
    expect(lead.includes("{{") && !lead.includes("}}")).toBe(false);
  });
});

