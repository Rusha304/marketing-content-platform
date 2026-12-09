import type { BrandColors } from "@/lib/brand/defaults";
import { aiFrameFor, aiPlates, buildAiPost } from "@/lib/design/ai-post";
import { applyArt, artLook, plateLogo, seatArtLayers, washesFollowPhotos } from "@/lib/design/art";
import type { ArtDirection } from "@/lib/design/art-schema";
import { frameKey, textKey, type ColorRef, type DesignDoc, type FrameEdits, type LayerPatch, type TextSlot } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
import { buildComposed } from "@/lib/design/layout/engine";
import { keepDesignRules } from "@/lib/design/layout/rules";
import type { Layer, Ratio, Scene, ShapeLayer } from "@/lib/design/scene";
import { buildScene, type FrameKind, type TemplateContent } from "@/lib/design/templates";

/**
 * Builds what is drawn from the stored design document: the template, filled
 * with the post's copy unless someone typed over it, then the frame's own
 * edits. Nothing here is stored, so a rewrite or a kit change shows at once.
 */

/** One frame per slide for a carousel post; a single image otherwise. */
export function frameKinds(_doc: DesignDoc, inputs: DesignInputs): FrameKind[] {
  const { format, slides } = inputs.post;
  if (format !== "carousel" || slides.length < 2) return ["single"];
  return slides.map((_, index): FrameKind => (index === 0 ? "cover" : index === slides.length - 1 ? "closing" : "content"));
}

/** A slide number within the post's frames; a stale one (the post lost slides) shows the nearest. */
function frameIndex(kinds: FrameKind[], slide: number): number {
  return Math.min(Math.max(0, Math.trunc(slide) || 0), kinds.length - 1);
}

const TOKEN = /\{\{confirm:([a-z_]+)\}\}/g;

/** Shows each detail still to be supplied as its placeholder. */
function fillPlaceholders(text: string, placeholder: DesignInputs["placeholder"]): string {
  return text.replace(TOKEN, (_token: string, field: string) => placeholder(field));
}

// A link stops before punctuation that ends its sentence.
const URL = /\b(?:https?:\/\/|www\.)\S*[^\s.,;:!?)\]]/giu;
// A tag needs a letter: "#1" is a rank, not a hashtag.
const HASHTAG = /(^|\s)#[\p{N}_]*\p{L}[\p{L}\p{N}_]*/gu;
const SENTENCE = /^.*?[.!?。！？](?=\s|$)/u;

export const SUBHEAD_MAX = 140;

/** The caption's opening sentence or line, without hashtags or links, short enough for a subhead. */
export function captionLead(caption: string): string {
  const lines = caption.replace(URL, " ").replace(HASHTAG, "$1").split(/\r?\n/u);
  const tidy = (part: string) => part.replace(/\s+/gu, " ").replace(/\s+([.,;:!?])/gu, "$1").trim();
  const line = lines.map(tidy).find((part) => part !== "") ?? "";
  const sentence = SENTENCE.exec(line)?.[0] ?? line;
  return shorten(sentence.trim(), SUBHEAD_MAX);
}

/** Cuts text to at most `max` characters, at a word boundary where there is one, ending with "…". */
export function shorten(text: string, max: number): string {
  const chars = Array.from(text);
  if (chars.length <= max) return text;
  const head = chars.slice(0, max - 1).join("");
  const next = chars[max - 1] ?? "";
  // Cut before the word the limit falls in, unless the limit falls between words.
  const space = /\s/u.test(next) ? head.length : head.search(/\s\S*$/u);
  const cut = space > 0 ? head.slice(0, space) : head;
  return `${cut.replace(/[\s,;:.!?\-–—]+$/u, "")}…`;
}

/** The caption's lead with its placeholders intact: a cut never lands inside a token. */
function leadKeepingTokens(caption: string): string {
  const lead = captionLead(caption);
  const open = lead.lastIndexOf("{{");
  if (open < 0 || lead.indexOf("}}", open) >= 0) return lead;
  return `${lead.slice(0, open).replace(/[\s,;:.!?\-–—]+$/u, "")}…`;
}

/** Words written for the graphic, when there are any. */
const written = (value: string | null | undefined): string | undefined =>
  typeof value === "string" && value.trim() !== "" ? value : undefined;

/**
 * Each text slot of one frame as written, placeholders kept: typed text wins
 * over the graphic's own words (`imageText`), which win over the post's. Null
 * means the slot shows nothing. This is what the editor offers for editing,
 * so a detail still to supply stays a placeholder (and stays flagged) rather
 * than becoming its label in plain text.
 */
export function frameText(doc: DesignDoc, inputs: DesignInputs, slide: number): Record<TextSlot, string | null> {
  const kinds = frameKinds(doc, inputs);
  const index = frameIndex(kinds, slide);
  const kind = kinds[index] ?? "single";
  const { post } = inputs;
  const image = post.imageText;
  const fromPost: Record<TextSlot, string | null> =
    kind === "single"
      ? {
          headline: written(image?.headline) ?? post.headline,
          subhead: written(image?.subline) ?? leadKeepingTokens(post.caption),
          body: "",
          cta: written(image?.cta) ?? post.cta,
          badge: written(image?.badge) ?? inputs.badge,
        }
      : {
          headline: post.slides[index]?.headline ?? "",
          subhead: "",
          body: post.slides[index]?.body ?? "",
          cta: kind === "closing" ? post.cta : "",
          badge: kind === "cover" ? inputs.badge : null,
        };
  const slot = (name: TextSlot): string | null => doc.text[textKey(index, name)] ?? fromPost[name];
  return { headline: slot("headline"), subhead: slot("subhead"), body: slot("body"), cta: slot("cta"), badge: slot("badge") };
}

/** The words and photo for one frame, with each placeholder shown by name. */
export function frameContent(doc: DesignDoc, inputs: DesignInputs, slide: number): TemplateContent {
  const text = frameText(doc, inputs, slide);
  const shown = (value: string | null) => (value === null ? null : fillPlaceholders(value, inputs.placeholder));
  const photo = doc.photo === undefined ? inputs.post.assetId : doc.photo;
  return {
    headline: shown(text.headline) ?? "",
    subhead: shown(text.subhead) ?? "",
    body: shown(text.body) ?? "",
    cta: shown(text.cta) ?? "",
    badge: shown(text.badge),
    photo,
    ...(photo !== null && inputs.photoCutouts?.[photo] ? { photoCutout: true } : {}),
    ...(photo !== null && inputs.photoBackdrops?.[photo] ? { photoBackdrop: inputs.photoBackdrops[photo] } : {}),
  };
}

/**
 * Every image a design draws, by asset id: its photo (the post's own unless
 * the design chose another), a generated background, and the plates of a
 * post an image model made. Pages fetch links for exactly these.
 */
export function drawnImages(doc: Pick<DesignDoc, "photo" | "art" | "aiPost">, postAssetId: string | null): string[] {
  const photo = doc.photo === undefined ? postAssetId : doc.photo;
  return [...new Set([photo, doc.art?.background ?? null, ...aiPlates(doc)].filter((id): id is string => typeof id === "string" && id !== ""))];
}

/** A palette colour by role; white and black are always offered. */
export function resolveColor(ref: ColorRef, colors: BrandColors): string {
  if (ref === "white") return "#ffffff";
  if (ref === "black") return "#000000";
  return colors[ref];
}

function patched(layer: Layer, patch: LayerPatch, colors: BrandColors): Layer {
  const moved: Layer = {
    ...layer,
    x: patch.x ?? layer.x,
    y: patch.y ?? layer.y,
    width: patch.width ?? layer.width,
    height: patch.height ?? layer.height,
  };
  if (!patch.color) return moved;
  const color = resolveColor(patch.color, colors);
  if (moved.type === "text") return { ...moved, style: { ...moved.style, color } };
  if (moved.type === "shape") return { ...moved, style: recoloured(moved.style, color) };
  return moved;
}

/**
 * A shape in one chosen colour. A gradient would otherwise paint over the new
 * fill, so it goes, except where it fades out (a glow): there every stop takes
 * the colour and keeps its see-through edge, rather than the glow turning into
 * a solid block.
 */
function recoloured(style: ShapeLayer["style"], color: string): ShapeLayer["style"] {
  const { gradient, ...rest } = style;
  const fades = gradient?.stops.some((stop) => (stop.opacity ?? 1) < 1);
  if (!gradient || !fades) return { ...rest, fill: color };
  return { ...rest, fill: color, gradient: { ...gradient, stops: gradient.stops.map((stop) => ({ ...stop, color })) } };
}

/** Listed layers first (bottom up), then the rest in template order above them. */
function reordered(layers: Layer[], order: string[] | undefined): Layer[] {
  if (!order) return layers;
  const byId = new Map(layers.map((layer) => [layer.id, layer]));
  const listed = [...new Set(order)].flatMap((id) => byId.get(id) ?? []);
  const placed = new Set(listed.map((layer) => layer.id));
  return [...listed, ...layers.filter((layer) => !placed.has(layer.id))];
}

/** A frame's edits applied to its template scene. Ids the scene lacks are ignored. */
export function applyFrameEdits(scene: Scene, edits: FrameEdits | undefined, colors: BrandColors): Scene {
  if (!edits) return scene;
  const layers = scene.layers.flatMap((layer) => {
    const patch = edits.layers[layer.id];
    if (!patch) return [layer];
    return patch.hidden ? [] : [patched(layer, patch, colors)];
  });
  return { ...scene, layers: reordered(layers, edits.order) };
}

/** A composed frame as a scene: its layers without the gaps a builder may leave. */
function builtScene(ratio: Ratio, built: { background: string; layers: (Layer | null)[] }): Scene {
  return { ratio, background: built.background, layers: built.layers.filter((layer): layer is Layer => layer !== null) };
}

/**
 * The art direction that still applies on top of a composed layout. The
 * layout already decides where everything goes and what decorates it, so the
 * parts of art direction that rearrange a template are set aside: it is not
 * mirrored, the logo stays where the layout put it, the layout's motif is
 * kept whole (decoration "geometric" drops nothing), extra shapes and a
 * generated background are left out (the layout has its own motif and its
 * "generated" page). Colour mode, accent, fonts and the photo's treatment
 * still apply.
 */
export function layoutArt(doc: DesignDoc): ArtDirection | undefined {
  if (!doc.layout || !doc.art) return doc.art;
  return { ...doc.art, mirror: false, logo: "auto", decor: "geometric", extras: [], background: null };
}

/**
 * The scene for one slide at one ratio, as the editor shows it and the export
 * draws it: the template built in the art direction's colours and fonts, the
 * art direction applied on top, then the person's own edits. Colours a person
 * picked stay the brand's own.
 */
export function composeScene(doc: DesignDoc, inputs: DesignInputs, slide: number, ratio: Ratio): Scene {
  const kinds = frameKinds(doc, inputs);
  const index = frameIndex(kinds, slide);
  const art = layoutArt(doc);
  // A composed layout draws the logo on a chip where its page would hide it, so its colour mode is kept as chosen.
  const look = { ...artLook({ ...inputs.brand, logoChip: Boolean(doc.layout) }, art), ...(doc.logoScale ? { logoScale: doc.logoScale } : {}) };
  const kind = kinds[index] ?? "single";
  const content = frameContent(doc, inputs, index);
  const aiFrame = aiFrameFor(doc, kind, ratio);
  if (aiFrame) {
    // A finished post an image model made: its plate, with the post's own words, the real logo, the button and
    // the badge drawn on it where the image model put them. The rules every design keeps still apply (a readable
    // logo with a plate where it would not show, a framed button), then the person's own edits.
    // Drawn in the brand's own fonts: on a photographic scene a pairing picked for a plain layout (a single-weight
    // display face) reads thin and off-brand.
    const rebuilt = keepDesignRules(builtScene(ratio, buildAiPost(aiFrame, ratio, { ...look, fonts: inputs.brand.fonts }, content)), doc.logoScale ?? 1);
    const scene = look.hasLogo ? plateLogo(rebuilt, inputs.brand.logoTone ?? null) : rebuilt;
    const frame = doc.frames[frameKey(index, ratio)];
    return { ...applyFrameEdits(scene, frame, inputs.brand.colors), language: inputs.post.language };
  }
  const built = doc.layout ? builtScene(ratio, buildComposed(doc.layout, kind, ratio, look, content)) : buildScene(doc.template, kind, ratio, look, content);
  // The rules every design keeps (a readable logo, a framed button, no stray dots), whatever was chosen,
  // before the art direction places the logo and plates it; a person's own edits come after.
  // A composed layout already drew the logo at its scale (the engine keeps it clear of everything); only a template is grown here.
  const scene = applyArt(keepDesignRules(built, doc.layout ? 1 : (doc.logoScale ?? 1)), art, {
    colors: look.colors,
    hasLogo: look.hasLogo,
    logoTone: inputs.brand.logoTone ?? null,
    photoFocus: inputs.photoFocus,
  });
  const frame = doc.frames[frameKey(index, ratio)];
  const edited = seatArtLayers(applyFrameEdits(scene, frame, inputs.brand.colors), scene, frame?.order);
  return { ...washesFollowPhotos(edited), language: inputs.post.language };
}
