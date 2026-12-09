import { z } from "zod";
import type { TemplateKey } from "@/lib/campaigns/model";
import { frameKey, textKey, type ColorRef, type DesignDoc, type FrameEdits, type LayerPatch, type TextSlot } from "@/lib/design/document";
import { AiPost } from "@/lib/design/ai-post-schema";
import { Composition } from "@/lib/design/layout/schema";
import type { Ratio } from "@/lib/design/scene";

/**
 * Changes the editor makes to a design document. Each returns a new document
 * (the input is never changed, so undo can keep the old one) that still
 * passes `DesignDoc`. A few return the input itself when there is nothing to
 * do: reordering a layer that cannot move or is not listed, switching to the
 * template or layout already drawn, resetting a frame with no edits, clearing
 * text nobody typed, and a move with a non-finite number. Others always copy,
 * so compare contents, not identity, to tell whether anything changed.
 * Patches and frames left empty are removed, to keep stored documents small.
 * Ids and layouts that could not be stored throw a RangeError.
 */

export interface Geometry {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type LayerMove = "forward" | "backward" | "front" | "back";

// The limits `LayerPatch` and `FrameEdits` accept.
const MIN_SIZE = 0.01;
const MAX_SIZE = 2;
const MIN_POSITION = -1;
const MAX_POSITION = 2;
const MAX_ORDER = 40;
const MAX_TEXT = 500;
const LAYER_ID = /^[a-z0-9-]{1,40}$/;
/** A layer dragged off the edge keeps this much of itself on the canvas, so it can be dragged back. */
const MIN_VISIBLE = 0.1;

function checkFrame(slide: number, layerId?: string): void {
  if (!Number.isInteger(slide) || slide < 0 || slide > 99) throw new RangeError(`No slide ${slide}`);
  if (layerId !== undefined && !LAYER_ID.test(layerId)) throw new RangeError(`Not a layer id: ${layerId}`);
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  return Object.fromEntries(Object.entries(record).filter(([name]) => name !== key));
}

const isEmptyFrame = (frame: FrameEdits) => Object.keys(frame.layers).length === 0 && frame.order === undefined;

function updateFrame(doc: DesignDoc, slide: number, ratio: Ratio, change: (frame: FrameEdits) => FrameEdits): DesignDoc {
  const key = frameKey(slide, ratio);
  const next = change(doc.frames[key] ?? { layers: {} });
  const frames = isEmptyFrame(next) ? without(doc.frames, key) : { ...doc.frames, [key]: next };
  return { ...doc, frames };
}

function updatePatch(doc: DesignDoc, slide: number, ratio: Ratio, layerId: string, change: (patch: LayerPatch) => LayerPatch): DesignDoc {
  checkFrame(slide, layerId);
  return updateFrame(doc, slide, ratio, (frame) => {
    const next = change(frame.layers[layerId] ?? {});
    const layers = Object.keys(next).length === 0 ? without(frame.layers, layerId) : { ...frame.layers, [layerId]: next };
    return { ...frame, layers };
  });
}

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);
const round = (value: number) => Math.round(value * 1e4) / 1e4;

/** An edge position, rounded inwards so rounding never breaks the limit. */
function position(value: number, size: number): number {
  const min = Math.ceil(Math.max(MIN_POSITION, -(1 - MIN_VISIBLE) * size) * 1e4) / 1e4;
  const max = Math.floor(Math.min(MAX_POSITION, 1 - MIN_VISIBLE * size) * 1e4) / 1e4;
  return clamp(round(value), min, max);
}

/** Moves or resizes a layer in one frame. Sizes stay within the stored limits and a tenth of the layer stays on the canvas. */
export function moveLayer(doc: DesignDoc, slide: number, ratio: Ratio, layerId: string, geometry: Geometry): DesignDoc {
  if (![geometry.x, geometry.y, geometry.width, geometry.height].every(Number.isFinite)) return doc;
  const width = clamp(round(geometry.width), MIN_SIZE, MAX_SIZE);
  const height = clamp(round(geometry.height), MIN_SIZE, MAX_SIZE);
  const x = position(geometry.x, width);
  const y = position(geometry.y, height);
  return updatePatch(doc, slide, ratio, layerId, (patch) => ({ ...patch, x, y, width, height }));
}

/** Recolours text or a shape with a palette colour, kept by role so a kit change carries through. */
export function setLayerColor(doc: DesignDoc, slide: number, ratio: Ratio, layerId: string, color: ColorRef): DesignDoc {
  return updatePatch(doc, slide, ratio, layerId, (patch) => ({ ...patch, color }));
}

export function setLayerHidden(doc: DesignDoc, slide: number, ratio: Ratio, layerId: string, hidden: boolean): DesignDoc {
  return updatePatch(doc, slide, ratio, layerId, (patch) => {
    if (hidden) return { ...patch, hidden: true };
    const shown = { ...patch };
    delete shown.hidden;
    return shown;
  });
}

/**
 * Moves a layer up or down the stack. `currentOrder` is the frame's layer ids
 * as drawn (bottom first); the whole new order is stored.
 */
export function reorderLayer(
  doc: DesignDoc,
  slide: number,
  ratio: Ratio,
  layerId: string,
  move: LayerMove,
  currentOrder: string[],
): DesignDoc {
  checkFrame(slide, layerId);
  const order = [...new Set(currentOrder)].filter((id) => LAYER_ID.test(id));
  const from = order.indexOf(layerId);
  if (from === -1) return doc;
  const last = order.length - 1;
  const to = { forward: Math.min(from + 1, last), backward: Math.max(from - 1, 0), front: last, back: 0 }[move];
  if (to === from) return doc;
  order.splice(from, 1);
  order.splice(to, 0, layerId);
  return updateFrame(doc, slide, ratio, (frame) => ({ ...frame, order: order.slice(0, MAX_ORDER) }));
}

/** Types over a slot on one slide; null drops the typed text, so the slot follows the post again. */
export function setText(doc: DesignDoc, slide: number, slot: TextSlot, text: string | null): DesignDoc {
  checkFrame(slide);
  const key = textKey(slide, slot);
  if (text === null) return key in doc.text ? { ...doc, text: without(doc.text, key) } : doc;
  // Cut to the stored limit without splitting a surrogate pair.
  const kept = text.length > MAX_TEXT ? text.slice(0, MAX_TEXT).replace(/[\ud800-\udbff]$/u, "") : text;
  return { ...doc, text: { ...doc.text, [key]: kept } };
}

const assetId = z.uuid();

/** Chooses the photo: an asset id, null for none, or undefined to follow the post's own. */
export function setPhoto(doc: DesignDoc, photo: string | null | undefined): DesignDoc {
  if (typeof photo === "string" && !assetId.safeParse(photo).success) throw new RangeError(`Not an asset id: ${photo}`);
  if (photo !== undefined) return { ...doc, photo };
  const next = { ...doc };
  delete next.photo;
  return next;
}

/**
 * Switches to a template, keeping typed text, the photo and the art
 * direction. A layout the AI composed (or a post it made) goes, so the template is what is drawn:
 * the person's choice wins, even when it is the template the layout was
 * standing in front of. Frame edits go too: the new layers differ, and a
 * layer of the same name sits somewhere else.
 */
export function setTemplate(doc: DesignDoc, template: TemplateKey): DesignDoc {
  if (doc.template === template && doc.layout === undefined && doc.aiPost === undefined) return doc;
  const next: DesignDoc = { ...doc, template, frames: {} };
  delete next.layout;
  delete next.aiPost;
  return next;
}

/** Two layouts that draw the same: same choices, same seed. */
function sameLayout(a: Composition | undefined, b: Composition): boolean {
  return a !== undefined && JSON.stringify(Composition.parse(a)) === JSON.stringify(Composition.parse(b));
}

/**
 * Draws a layout the AI composed instead of the template, which stays as the
 * fallback a person can switch back to. Typed text, the photo and the art
 * direction stay; frame edits go, as with a template, because the composed
 * layers sit elsewhere. A layout that could not be stored throws a RangeError.
 */
export function setLayout(doc: DesignDoc, layout: Composition): DesignDoc {
  const parsed = Composition.safeParse(layout);
  if (!parsed.success) throw new RangeError("Not a layout that can be drawn");
  if (sameLayout(doc.layout, parsed.data) && doc.aiPost === undefined) return doc;
  const next: DesignDoc = { ...doc, layout: parsed.data, frames: {} };
  delete next.aiPost;
  return next;
}

/**
 * Draws the finished post an image model made (DesignDoc.aiPost) again, in
 * place of the layout or template a person switched to. Frame edits go, as
 * the parts sit elsewhere. One that could not be stored throws a RangeError.
 */
export function setAiPost(doc: DesignDoc, aiPost: AiPost): DesignDoc {
  const parsed = AiPost.safeParse(aiPost);
  if (!parsed.success) throw new RangeError("Not an AI-made post that can be drawn");
  if (doc.aiPost !== undefined && JSON.stringify(doc.aiPost) === JSON.stringify(parsed.data)) return doc;
  return { ...doc, aiPost: parsed.data, frames: {} };
}

/** Drops every edit to one frame, back to where the template or composed layout puts each layer. */
export function resetFrame(doc: DesignDoc, slide: number, ratio: Ratio): DesignDoc {
  checkFrame(slide);
  const key = frameKey(slide, ratio);
  return key in doc.frames ? { ...doc, frames: without(doc.frames, key) } : doc;
}

/** The stored size in bytes, to compare with `MAX_DESIGN_BYTES`. */
export function designSize(doc: DesignDoc): number {
  return new TextEncoder().encode(JSON.stringify(doc)).length;
}
