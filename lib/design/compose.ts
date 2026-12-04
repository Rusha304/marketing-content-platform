import type { BrandColors } from "@/lib/brand/defaults";
import { frameKey, textKey, type ColorRef, type DesignDoc, type FrameEdits, type LayerPatch, type TextSlot } from "@/lib/design/document";
import type { DesignInputs } from "@/lib/design/inputs";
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

/**
 * Each text slot of one frame as written, placeholders kept: typed text wins
 * over the post's own. Null means the slot shows nothing. This is what the
 * editor offers for editing, so a detail still to supply stays a placeholder
 * (and stays flagged) rather than becoming its label in plain text.
 */
export function frameText(doc: DesignDoc, inputs: DesignInputs, slide: number): Record<TextSlot, string | null> {
  const kinds = frameKinds(doc, inputs);
  const index = frameIndex(kinds, slide);
  const kind = kinds[index] ?? "single";
  const { post } = inputs;
  const fromPost: Record<TextSlot, string | null> =
    kind === "single"
      ? { headline: post.headline, subhead: leadKeepingTokens(post.caption), body: "", cta: post.cta, badge: inputs.badge }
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
  return {
    headline: shown(text.headline) ?? "",
    subhead: shown(text.subhead) ?? "",
    body: shown(text.body) ?? "",
    cta: shown(text.cta) ?? "",
    badge: shown(text.badge),
    photo: doc.photo === undefined ? inputs.post.assetId : doc.photo,
  };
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

/** The scene for one slide at one ratio, as the editor shows it and the export draws it. */
export function composeScene(doc: DesignDoc, inputs: DesignInputs, slide: number, ratio: Ratio): Scene {
  const kinds = frameKinds(doc, inputs);
  const index = frameIndex(kinds, slide);
  const scene = buildScene(doc.template, kinds[index] ?? "single", ratio, inputs.brand, frameContent(doc, inputs, index));
  return { ...applyFrameEdits(scene, doc.frames[frameKey(index, ratio)], inputs.brand.colors), language: inputs.post.language };
}
