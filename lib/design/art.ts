import type { BrandColors } from "@/lib/brand/defaults";
import { FONT_PAIRINGS, type AccentRole, type ArtColor, type ArtDirection, type ColorMode, type CreativeLayer, type LogoSpot, type PhotoTreatment } from "@/lib/design/art-schema";
import { bestTextOn, contrastRatio, MIN_TEXT_CONTRAST, mix } from "@/lib/design/color";
import { backdropColor } from "@/lib/design/contrast";
import { cutoutOf } from "@/lib/design/cutout-key";
import { labelEms } from "@/lib/design/designs/label-width";
import { RATIOS, type Clip, type ImageLayer, type Layer, type LogoLayer, type Ratio, type Scene, type ShapeKind, type ShapeLayer, type TextLayer } from "@/lib/design/scene";
import type { TemplateLook } from "@/lib/design/template-kit";

/**
 * Art direction on top of a template: the AI art director's per-post choices
 * (lib/design/art-schema.ts) turned into what is drawn. `artLook` changes the
 * colours and fonts a template is built with; `applyArt` then reworks the
 * built scene (mirroring, decoration, logo spot, photo wash, a generated
 * background, extra shapes) while keeping text, the button, the badge, the
 * photo's subject and the logo's clear space untouched. Pure, so the server
 * and the browser build the same scene.
 *
 * Words used here:
 * - Structural layers are what the design needs: text, images, the logo, any
 *   shape with a slot, scrims, the button and badge with their parts (`cta-*`,
 *   `badge-*`), the polaroid's frame and shadow, typographic rules, washes,
 *   full-bleed page shapes, any solid shape that a later text sits on (the
 *   backdrop rule of lib/design/contrast.ts), and the shadow of any of these.
 * - Decorative layers are every other shape: blobs, rings, patterns, glows,
 *   stickers that carry no text, and the art director's extras.
 * - Protected areas are what decoration must keep off: every text box, the
 *   button and badge (and whatever shape carries their text), the logo's box
 *   plus clear space, and the middle 60% of each photo (its subject).
 *   Template decoration may overlap text by design (a glow behind a headline);
 *   only extras and decoration that has to move are kept off all of them.
 * - Anchored decoration is decoration whose look depends on where its box is
 *   (it fills the canvas, sits flush with an edge, or bleeds off one). It is
 *   never moved, shrunk or cut; a moved logo keeps off it instead, as it
 *   keeps off the whole photo.
 */

const WHITE = "#ffffff";
const BLACK = "#000000";
const EPSILON = 1e-9;

// Colours and fonts.

/** `color` stepped towards `toward` (a tenth at a time, all the way at most) until `good` holds. */
function stepped(color: string, toward: string, good: (tone: string) => boolean): string {
  for (let step = 0; step <= 10; step += 1) {
    const tone = mix(color, toward, step / 10);
    if (good(tone)) return tone;
  }
  return toward;
}

/** The first candidate that reads on `background` at 4.5:1, or else black or white, whichever reads best. */
function inkOn(background: string, candidates: string[]): string {
  return candidates.find((candidate) => contrastRatio(candidate, background) >= MIN_TEXT_CONTRAST) ?? bestTextOn(background, [WHITE, BLACK]);
}

/** The kit with another colour playing the accent: the two swap roles, so the palette keeps all its colours. */
function swapAccent(colors: BrandColors, role: AccentRole): BrandColors {
  if (role === "accent") return colors;
  return { ...colors, accent: colors[role], [role]: colors.accent };
}

/** The kit for a colour mode. Text always reads on the background at 4.5:1 or better. */
function moded(colors: BrandColors, mode: ColorMode): BrandColors {
  switch (mode) {
    case "light":
      return colors;
    case "dark": {
      // The primary carries white text (so designs whose page is the primary go dark too), and the page is a deep shade of it.
      const primary = stepped(colors.primary, BLACK, (tone) => contrastRatio(WHITE, tone) >= MIN_TEXT_CONTRAST);
      const background = stepped(mix(colors.primary, BLACK, 0.6), BLACK, (tone) => contrastRatio(WHITE, tone) >= 13);
      return { ...colors, primary, background, text: inkOn(background, [colors.background, WHITE]) };
    }
    case "brand":
      // The primary is the page.
      return { ...colors, background: colors.primary, text: inkOn(colors.primary, [colors.text, WHITE, colors.background]) };
    case "tint": {
      const background = mix(colors.primary, WHITE, 0.88);
      return { ...colors, background, text: inkOn(background, [colors.text, BLACK]) };
    }
  }
}

/** How the brand's logo is drawn, as the AI read it (`EffectiveLook.logoTone` in lib/brand/look.ts). */
export type LogoTone = "dark" | "light" | "colorful";

/**
 * A template's look with what art direction also weighs: the logo's tone,
 * when it is known. Every view of a design must pass the same tone (or none),
 * or they would draw it in different colours.
 */
export interface ArtLook extends TemplateLook {
  logoTone?: LogoTone | null;
  /**
   * The design is a composed layout (lib/design/layout/engine.ts): its logo
   * sits in a corner of its own, where plateLogo sets a dark or light logo on
   * a chip whenever the page would hide it, so every colour mode shows it and
   * the brand's own colour or a dark page can be used with any logo. A fixed
   * template's logo may share a field with other things, so it keeps the
   * mode fallback.
   */
  logoChip?: boolean;
}

// On a fixed template the logo is drawn as it is, so the page has to show it
// (a composed layout plates it instead: ArtLook.logoChip). Only the page is judged: it is the same in every size and frame,
// so the whole post keeps one colour mode. A template that sets its logo on a
// field of brand colour (announcement on the primary, sticker on the accent)
// shows it there in every mode, and no mode can change that. A dark logo is
// taken to be about this dark, a light one this light.
const LOGO_INK = { dark: "#222222", light: "#eeeeee" } as const;
/** 3:1, the contrast any graphic that has to be made out needs. */
const LOGO_CONTRAST = 3;
/**
 * Where a mode whose page would hide the logo goes instead, in order. The
 * first always shows it: a tint is always pale and the dark page always deep.
 */
const LOGO_FALLBACK = { dark: ["tint", "light"], light: ["dark", "brand"] } as const satisfies Record<"dark" | "light", readonly ColorMode[]>;

function pageShowsLogo(colors: BrandColors, mode: ColorMode, tone: LogoTone | null | undefined): boolean {
  if (tone !== "dark" && tone !== "light") return true;
  return contrastRatio(LOGO_INK[tone], moded(colors, mode).background) >= LOGO_CONTRAST;
}

/** The mode, or the first fallback whose page shows a logo of this tone. A colourful or unknown logo keeps the mode. */
function modeForLogo(colors: BrandColors, mode: ColorMode, tone: LogoTone | null | undefined): ColorMode {
  if (tone !== "dark" && tone !== "light") return mode;
  if (pageShowsLogo(colors, mode, tone)) return mode;
  return LOGO_FALLBACK[tone].find((fallback) => pageShowsLogo(colors, fallback, tone)) ?? mode;
}

/**
 * Whether a colour mode (with `accent` playing the accent) gives a page the
 * look's logo shows on (true without a logo, or when its tone is colourful or
 * unknown). The art director's choices should keep to modes where it does:
 * `artLook` draws any other in a fallback mode, so the stored mode (and the
 * design's fingerprint) would not be the one drawn.
 */
export function logoShows(look: ArtLook, mode: ColorMode, accent: AccentRole = "accent"): boolean {
  return !look.hasLogo || look.logoChip === true || pageShowsLogo(swapAccent(look.colors, accent), mode, look.logoTone);
}

/**
 * The colours and fonts a template is built with under this art direction.
 * Without one (an older design) the kit is used as it is. A swapped accent
 * that would vanish into the page keeps the kit's own accent instead, and a
 * mode whose page would hide the logo (a dark logo on a dark page) gives way
 * to one whose page shows it.
 */
export function artLook(look: ArtLook, art?: ArtDirection): TemplateLook {
  if (!art) return look;
  // A composed layout chips the logo where the page would hide it: the mode is drawn as chosen.
  const tone = look.hasLogo && !look.logoChip ? look.logoTone : null;
  const swapped = swapAccent(look.colors, art.accent);
  let colors = moded(swapped, modeForLogo(swapped, art.mode, tone));
  if (art.accent !== "accent" && contrastRatio(colors.accent, colors.background) < 1.5) colors = moded(look.colors, modeForLogo(look.colors, art.mode, tone));
  const pair = FONT_PAIRINGS[art.fonts];
  const fonts = pair ? { heading: pair.heading, body: pair.body } : look.fonts;
  return { ...look, colors, fonts };
}

/** A creative layer's colour, by role. */
export function artColor(role: ArtColor, colors: BrandColors): string {
  if (role === "white") return WHITE;
  if (role === "black") return BLACK;
  return colors[role];
}

// Geometry.

type Box = { x: number; y: number; width: number; height: number };

const aspectOf = (ratio: Ratio) => RATIOS[ratio].width / RATIOS[ratio].height;
const clamp = (value: number, min: number, max: number) => Math.min(Math.max(value, min), max);

function overlaps(a: Box, b: Box): boolean {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > EPSILON && height > EPSILON;
}

function onCanvas(box: Box): boolean {
  return box.x >= -EPSILON && box.y >= -EPSILON && box.x + box.width <= 1 + EPSILON && box.y + box.height <= 1 + EPSILON;
}

/** The upright box `box` covers once turned `rotation` degrees about its centre (turned in pixels, where turning is round). */
function turnedBox(box: Box, rotation: number, ratio: Ratio): Box {
  if (!rotation) return box;
  const a = aspectOf(ratio);
  const radians = (rotation * Math.PI) / 180;
  const halfW = (box.width * a) / 2;
  const halfH = box.height / 2;
  const reachX = Math.abs(halfW * Math.cos(radians)) + Math.abs(halfH * Math.sin(radians));
  const reachY = Math.abs(halfW * Math.sin(radians)) + Math.abs(halfH * Math.cos(radians));
  const cx = (box.x + box.width / 2) * a;
  const cy = box.y + box.height / 2;
  return { x: (cx - reachX) / a, y: cy - reachY, width: (2 * reachX) / a, height: 2 * reachY };
}

function rotationOf(layer: Layer): number {
  return layer.type === "logo" ? 0 : (layer.style.rotation ?? 0);
}

/** The upright box a layer covers on the canvas, turned if it is turned. */
export function layerBounds(layer: Layer, ratio: Ratio): Box {
  return turnedBox(layer, rotationOf(layer), ratio);
}

/** How much clear space a logo keeps on every side, as a share of its height. */
export const LOGO_CLEAR = 0.25;

/** The logo's box with its clear space: a quarter of its height on every side, the same in pixels across and down. */
export function logoClearZone(logo: Box, ratio: Ratio): Box {
  const padY = logo.height * LOGO_CLEAR;
  const padX = padY / aspectOf(ratio);
  return { x: logo.x - padX, y: logo.y - padY, width: logo.width + 2 * padX, height: logo.height + 2 * padY };
}

/** The middle 60% of a photo, where its subject is taken to be. */
export function photoSubject(photo: Box): Box {
  return { x: photo.x + photo.width * 0.2, y: photo.y + photo.height * 0.2, width: photo.width * 0.6, height: photo.height * 0.6 };
}

// What a scene's layers are.

const PATTERNS = new Set<ShapeKind>(["dots", "lines", "grid"]);
/** Kinds that are never a text's backdrop (as in lib/design/contrast.ts). */
const DECORATION = new Set<ShapeKind>(["dots", "lines", "grid", "ring", "blob"]);
/** Parts of the button and the badge. */
const COMPANION = /^(cta|badge)-/;
const PHOTO_PARTS = new Set(["photo-frame", "photo-shadow"]);
const RULE = /(^|-)rule$/;
/**
 * Parts of a composed layout (lib/design/layout/engine.ts) that are its
 * structure, not decoration: the page's fields, shade and veil, the panel
 * behind the words and the shapes that dress the headline.
 */
const LAYOUT_PARTS = /^(page|panel)(-|$)|^headline-/;
const SHADOW = "-shadow";
const WASH = "-wash";

const kindOf = (layer: ShapeLayer): ShapeKind => layer.style.kind ?? "rect";
const isPattern = (layer: Layer) => layer.type === "shape" && PATTERNS.has(kindOf(layer));
const hasText = (layer: Layer): layer is TextLayer => layer.type === "text" && layer.text.trim() !== "";
const fullBleed = (box: Box) => box.x <= 0.01 && box.y <= 0.01 && box.x + box.width >= 0.99 && box.y + box.height >= 0.99;

function middleOf(box: Box): Box {
  return { x: box.x + box.width * 0.1, y: box.y + box.height * 0.1, width: box.width * 0.8, height: box.height * 0.8 };
}

function covers(outer: Box, inner: Box): boolean {
  return inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.width <= outer.x + outer.width && inner.y + inner.height <= outer.y + outer.height;
}

/** The photo or a part of it: the picture, the block of colour standing in for a missing one, the polaroid's frame and shadow. */
const isPhoto = (layer: Layer) => layer.slot === "photo" || PHOTO_PARTS.has(layer.id);

const EDGE = 0.01;

/**
 * Decoration whose look depends on where its box is, so moving, shrinking or
 * cutting it would spoil it: whatever fills the canvas (a dot texture), sits
 * flush with a canvas edge (a corner blob, tape across a corner), or is a
 * radial gradient centred on its box's edge (a disc or glow that bleeds off
 * the canvas there).
 */
function anchored(layer: ShapeLayer, ratio: Ratio): boolean {
  const box = layerBounds(layer, ratio);
  const flush = box.x <= EDGE || box.y <= EDGE || box.x + box.width >= 1 - EDGE || box.y + box.height >= 1 - EDGE;
  const gradient = layer.style.gradient;
  const center = gradient?.type === "radial" ? gradient.center : undefined;
  const bleeds = center !== undefined && (center.x <= 0 || center.x >= 1 || center.y <= 0 || center.y >= 1);
  return flush || bleeds;
}

/** A solid shape that could be a text's backdrop (as lib/design/contrast.ts reads backdrops). */
const solidShape = (layer: Layer | undefined): layer is ShapeLayer =>
  layer?.type === "shape" && !DECORATION.has(kindOf(layer)) && layer.style.opacity > 0;

/** A solid shape that a text drawn later sits on (it covers the text's middle 80%). */
function carriesText(layers: Layer[], index: number): boolean {
  const layer = layers[index];
  if (!solidShape(layer)) return false;
  return layers.slice(index + 1).some((later) => hasText(later) && covers(layer, middleOf(later)));
}

/** The ids of the scene's structural layers (see the top of this file); every other layer is decoration. */
export function structuralIds(scene: Scene): Set<string> {
  const keep = new Set<string>();
  scene.layers.forEach((layer, index) => {
    if (layer.type !== "shape") {
      keep.add(layer.id);
      return;
    }
    const solid = !DECORATION.has(kindOf(layer));
    if (
      layer.slot !== undefined ||
      layer.scrimFor !== undefined ||
      COMPANION.test(layer.id) ||
      PHOTO_PARTS.has(layer.id) ||
      RULE.test(layer.id) ||
      LAYOUT_PARTS.test(layer.id) ||
      layer.id.endsWith(WASH) ||
      (solid && fullBleed(layer)) ||
      carriesText(scene.layers, index)
    ) {
      keep.add(layer.id);
    }
  });
  // A shadow stays with what casts it.
  for (const layer of scene.layers) {
    if (layer.type !== "shape" || !layer.id.endsWith(SHADOW)) continue;
    const base = layer.id.slice(0, -SHADOW.length);
    if (keep.has(base) || keep.has(`${base}-shape`)) keep.add(layer.id);
  }
  return keep;
}

/**
 * The ids of the button and badge shapes: their parts, and the shape right
 * under their label when it is the label's own (a starburst sticker), not
 * the page.
 */
function buttonAndBadge(scene: Scene): Set<string> {
  const ids = new Set<string>();
  scene.layers.forEach((layer, index) => {
    if (layer.type === "shape" && COMPANION.test(layer.id)) ids.add(layer.id);
    if (!hasText(layer) || (layer.slot !== "cta" && layer.slot !== "badge")) return;
    for (let i = index - 1; i >= 0; i -= 1) {
      const below = scene.layers[i];
      if (!solidShape(below) || !covers(below, middleOf(layer))) continue;
      if (!fullBleed(below)) ids.add(below.id);
      break;
    }
  });
  for (const layer of scene.layers) {
    if (layer.type === "shape" && layer.id.endsWith(SHADOW) && ids.has(layer.id.slice(0, -SHADOW.length))) ids.add(layer.id);
  }
  return ids;
}

/**
 * The areas decoration keeps off: text, the button and badge, the logo with
 * its clear space and the middle of each photo. Each is the turned layer's
 * upright box.
 */
export function protectedAreas(scene: Scene, include: { logo?: boolean; photo?: boolean } = {}): Box[] {
  const parts = buttonAndBadge(scene);
  const areas: Box[] = [];
  for (const layer of scene.layers) {
    if (hasText(layer) || (layer.type === "shape" && parts.has(layer.id))) areas.push(layerBounds(layer, scene.ratio));
    if (layer.type === "logo" && include.logo !== false) areas.push(logoClearZone(layer, scene.ratio));
    if (layer.type === "image" && layer.slot === "photo" && layer.assetId && include.photo !== false) {
      areas.push(photoSubject(layerBounds(layer, scene.ratio)));
    }
  }
  return areas;
}

// Small seeded numbers, so the same seed always varies a design the same way.

/** 32-bit FNV-1a of a string's UTF-16 code units. */
function fnv32(text: string, basis = 0x811c9dc5): number {
  let hash = basis >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash >>> 0;
}

/** A number in [0, 1) from a seed and a name. */
function unit(seed: number, name: string): number {
  return fnv32(`${seed}:${name}`) / 4294967296;
}

// The steps of art direction.

/** Rounded to nine places, so mirroring twice lands exactly where it started. */
const exact = (value: number) => Math.round(value * 1e9) / 1e9;

const flipAlign = <T extends "left" | "center" | "right">(align: T): T =>
  (align === "left" ? "right" : align === "right" ? "left" : align) as T;
const turn = (rotation: number | undefined) => (rotation ? { rotation: -rotation } : {});

/** An outline facing left faces right once mirrored, and the other way round. */
function mirrorClip<T extends { clip?: Clip }>(style: T): T {
  const side = style.clip?.side;
  if (!style.clip || (side !== "left" && side !== "right")) return style;
  return { ...style, clip: { ...style.clip, side: side === "left" ? "right" : "left" } };
}

function mirrorShape(style: ShapeLayer["style"]): ShapeLayer["style"] {
  const next: ShapeLayer["style"] = mirrorClip({ ...style, ...turn(style.rotation) });
  const gradient = style.gradient;
  if (gradient?.type === "linear" && gradient.angle !== undefined) next.gradient = { ...gradient, angle: 180 - gradient.angle };
  if (gradient?.type === "radial" && gradient.center) next.gradient = { ...gradient, center: { ...gradient.center, x: exact(1 - gradient.center.x) } };
  return next;
}

/** One layer mirrored left to right: its box, alignment, turn and gradient. A photo's crop is left as it is. */
function mirrorLayer(layer: Layer): Layer {
  const x = exact(1 - layer.x - layer.width);
  switch (layer.type) {
    case "text":
      return { ...layer, x, style: { ...layer.style, align: flipAlign(layer.style.align), ...turn(layer.style.rotation) } };
    case "logo":
      return { ...layer, x, style: { ...layer.style, align: flipAlign(layer.style.align) } };
    case "image":
      return { ...layer, x, style: mirrorClip({ ...layer.style, ...turn(layer.style.rotation) }) };
    case "shape":
      return { ...layer, x, style: mirrorShape(layer.style) };
  }
}

/** The scene mirrored left to right. Mirroring twice gives the scene back. */
export function mirrorScene(scene: Scene): Scene {
  return { ...scene, layers: scene.layers.map(mirrorLayer) };
}

/** Margin text keeps from the canvas edges; the button grows up to it. */
const SAFE = 0.05;
const GAP = 0.02;

/** How close two edges must be to count as one line (a column's shared edge). */
const SAME_EDGE = 0.005;

/**
 * The side a button keeps when it grows: the edge it shares with the copy
 * above it (a left-aligned column keeps its left edge, a right-aligned one its
 * right edge), so it grows into the column's free side rather than out of the
 * column towards the photo. A button that shares no edge is placed by its
 * centre: in the middle it grows both ways, otherwise away from its own side.
 */
function buttonAnchor(scene: Scene, frame: Box): "left" | "right" | "center" {
  const copy = scene.layers.filter(
    (layer): layer is TextLayer => hasText(layer) && (layer.slot === "headline" || layer.slot === "subhead" || layer.slot === "body"),
  );
  const right = frame.x + frame.width;
  if (copy.some((layer) => layer.style.align === "left" && Math.abs(layer.x - frame.x) < SAME_EDGE)) return "left";
  if (copy.some((layer) => layer.style.align === "right" && Math.abs(layer.x + layer.width - right) < SAME_EDGE)) return "right";
  const centre = frame.x + frame.width / 2;
  return Math.abs(centre - 0.5) < 0.02 ? "center" : centre < 0.5 ? "left" : "right";
}

/**
 * The button (and its label) widened so the label fits at its starting size,
 * by an estimate of its width (see label-width.ts). It grows away from the
 * side it is anchored to (see `buttonAnchor`), up to the safe margin and
 * never into other text, the logo, the badge or the photo; the parts at its
 * ends move with it. Whatever is still short, the fitter makes up by
 * shrinking or wrapping.
 */
export function widenButton(scene: Scene): Scene {
  const label = scene.layers.find((layer): layer is TextLayer => hasText(layer) && layer.slot === "cta");
  if (!label) return scene;
  const button = scene.layers.find((layer) => layer.type === "shape" && layer.id === "cta-button");
  const frame = button ?? label;
  const { style } = label;
  const drawn = (style.uppercase ? label.text.toUpperCase() : label.text).trim();
  const spacing = Array.from(drawn).length * (style.letterSpacing ?? 0);
  const wanted = (labelEms(drawn) + spacing + (style.outline ?? 0)) * style.size + 0.002;
  const need = wanted - label.width;
  if (need <= 1e-6) return scene;

  const top = frame.y;
  const bottom = frame.y + frame.height;
  const frameRight = frame.x + frame.width;
  let leftLimit = SAFE;
  let rightLimit = 1 - SAFE;
  for (const layer of scene.layers) {
    if (layer === label || layer === button || layer.id.startsWith("cta-")) continue;
    const obstacle = hasText(layer) || layer.type === "logo" || isPhoto(layer) || (layer.type === "shape" && COMPANION.test(layer.id));
    if (!obstacle) continue;
    const area = layer.type === "logo" ? logoClearZone(layer, scene.ratio) : layerBounds(layer, scene.ratio);
    if (area.y >= bottom - EPSILON || area.y + area.height <= top + EPSILON) continue;
    if (area.x >= frameRight - EPSILON) rightLimit = Math.min(rightLimit, area.x - GAP);
    else if (area.x + area.width <= frame.x + EPSILON) leftLimit = Math.max(leftLimit, area.x + area.width + GAP);
  }

  const centre = frame.x + frame.width / 2;
  const anchor = button ? buttonAnchor(scene, frame) : style.align;
  const roomLeft = Math.max(0, frame.x - leftLimit);
  const roomRight = Math.max(0, rightLimit - frameRight);
  let growLeft = 0;
  let growRight = 0;
  if (anchor === "left") growRight = Math.min(need, roomRight);
  else if (anchor === "right") growLeft = Math.min(need, roomLeft);
  else growLeft = growRight = Math.min(need / 2, roomLeft, roomRight);
  if (growLeft + growRight <= 1e-6) return scene;

  const grown = <T extends Layer>(layer: T): T => ({ ...layer, x: layer.x - growLeft, width: layer.width + growLeft + growRight });
  const layers = scene.layers.map((layer): Layer => {
    if (layer === label || layer === button || (button && layer.id === "cta-shadow")) return grown(layer);
    // A dot, line or rule at one end of the button stays at that end.
    if (layer.id.startsWith("cta-")) return { ...layer, x: layer.x + (layer.x + layer.width / 2 >= centre ? growRight : -growLeft) };
    return layer;
  });
  return { ...scene, layers };
}

/** Pattern spacing and blob shapes varied by the seed, so two posts on one template differ. */
function varied(layer: ShapeLayer, seed: number): ShapeLayer {
  if (!seed) return layer;
  const kind = kindOf(layer);
  if (kind === "blob") return { ...layer, style: { ...layer.style, seed: (((layer.style.seed ?? 1) + seed * 37) % 9973) + 1 } };
  if (PATTERNS.has(kind)) {
    const spacing = (layer.style.spacing ?? 0.03) * (0.85 + 0.3 * unit(seed, layer.id));
    return { ...layer, style: { ...layer.style, spacing: Math.round(spacing * 1e5) / 1e5 } };
  }
  return layer;
}

/** The template's decoration as the art direction asks: none, the quieter part, or all of it (seeded). */
function decorated(scene: Scene, art: ArtDirection): Scene {
  const keep = structuralIds(scene);
  const layers = scene.layers.flatMap((layer): Layer[] => {
    if (layer.type !== "shape" || keep.has(layer.id)) return [layer];
    if (art.decor === "none") return [];
    const kind = kindOf(layer);
    if (art.decor === "minimal" && (PATTERNS.has(kind) || kind === "burst")) return [];
    return [varied(layer, art.seed)];
  });
  return { ...scene, layers };
}

/**
 * The logo moved to the chosen corner (its size kept, 5% in from the edges;
 * 10% from the top and bottom of a story, which the app's controls cover).
 * If its clear space would touch text, the button, the badge, any part of the
 * photo (the logo is never put on a photo), decoration that cannot be moved
 * out of its way (see `anchored`) or a structural layer drawn over it, it
 * stays where the template put it.
 */
function placeLogo(scene: Scene, spot: LogoSpot): Scene {
  if (spot === "auto") return scene;
  const index = scene.layers.findIndex((layer) => layer.type === "logo");
  const logo = scene.layers[index];
  if (!logo || logo.type !== "logo") return scene;
  const left = spot.endsWith("left");
  const top = spot.startsWith("top");
  const marginY = scene.ratio === "9:16" ? 0.1 : SAFE;
  const moved: LogoLayer = {
    ...logo,
    x: left ? SAFE : 1 - SAFE - logo.width,
    y: top ? marginY : 1 - marginY - logo.height,
    style: { ...logo.style, align: left ? "left" : "right" },
  };
  const zone = logoClearZone(moved, scene.ratio);
  const keep = structuralIds(scene);
  const blocked =
    protectedAreas(scene, { logo: false, photo: false }).some((area) => overlaps(area, zone)) ||
    scene.layers.some((layer, i) => {
      if (i === index || !overlaps(layerBounds(layer, scene.ratio), zone)) return false;
      // The photo's whole box, not just its subject: a corner of it is still the picture.
      if (isPhoto(layer)) return true;
      if (layer.type === "shape" && !keep.has(layer.id)) return anchored(layer, scene.ratio);
      return i > index && keep.has(layer.id) && !fullBleed(layer);
    });
  if (blocked) return scene;
  return { ...scene, layers: scene.layers.map((layer, i) => (i === index ? moved : layer)) };
}

const TREATMENTS: Record<Exclude<PhotoTreatment, "natural">, (colors: BrandColors) => Pick<ShapeLayer["style"], "fill" | "opacity" | "blend">> = {
  warm: () => ({ fill: "#ff9a52", opacity: 0.3, blend: "soft-light" }),
  cool: () => ({ fill: "#4f8fe8", opacity: 0.28, blend: "soft-light" }),
  duotone: (colors) => ({ fill: colors.primary, opacity: 0.55, blend: "multiply" }),
  soft: () => ({ fill: WHITE, opacity: 0.35, blend: "soft-light" }),
};

/** A colour wash (`<photo>-wash`) right over each photo, in the photo's box, corners and turn. */
function washPhotos(scene: Scene, treatment: PhotoTreatment, colors: BrandColors): Scene {
  if (treatment === "natural") return scene;
  const paint = TREATMENTS[treatment](colors);
  const layers = scene.layers.flatMap((layer): Layer[] => {
    // A cutout stands free on the page: a wash in its box would paint a tinted rectangle round the product.
    if (layer.type !== "image" || layer.slot !== "photo" || !layer.assetId || cutoutOf(layer.assetId)) return [layer];
    const wash: ShapeLayer = {
      id: `${layer.id}${WASH}`,
      type: "shape",
      x: layer.x,
      y: layer.y,
      width: layer.width,
      height: layer.height,
      // In the photo's own outline, so a round photo gets a round wash.
      style: {
        ...paint,
        radius: layer.style.radius ?? 0,
        ...(layer.style.rotation ? { rotation: layer.style.rotation } : {}),
        ...(layer.style.clip ? { clip: layer.style.clip } : {}),
      },
    };
    return [layer, wash];
  });
  return { ...scene, layers };
}

/** How much of the page colour lies over a generated background, so text keeps its contrast. */
export const BACKGROUND_WASH = 0.62;

/**
 * A generated background under everything (`art-background`), with the page
 * colour washed over it (`art-background-wash`, which like every wash goes
 * with its image when that is hidden or does not load). The template's
 * full-bleed page shapes would hide it, so they give way to the wash; a
 * full-bleed stand-in for a missing photo becomes the wash itself. A
 * full-bleed photo needs no background, so none is added.
 */
function withBackground(scene: Scene, assetId: string | null): Scene {
  if (!assetId) return scene;
  // A composed layout that paints its page with a picture already has one.
  if (scene.layers.some((layer) => layer.id === "page-image")) return scene;
  if (scene.layers.some((layer) => layer.type === "image" && layer.slot === "photo" && layer.assetId && fullBleed(layer))) return scene;
  const firstText = scene.layers.findIndex(hasText);
  const below = firstText < 0 ? scene.layers.length : firstText;
  const page = new Set(
    scene.layers.filter((layer, index) => index < below && layer.type === "shape" && !DECORATION.has(kindOf(layer)) && fullBleed(layer)),
  );
  const image: ImageLayer = { id: "art-background", type: "image", x: 0, y: 0, width: 1, height: 1, assetId, style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } };
  const standIn = [...page].find((layer) => layer.slot === "photo");
  if (standIn?.type === "shape") {
    const layers = scene.layers.flatMap((layer): Layer[] => {
      if (layer === standIn) return [{ ...standIn, style: { ...standIn.style, opacity: standIn.style.opacity * BACKGROUND_WASH } }];
      return page.has(layer) ? [] : [layer];
    });
    return { ...scene, layers: [image, ...layers] };
  }
  const wash: ShapeLayer = {
    id: `${image.id}${WASH}`,
    type: "shape",
    x: 0,
    y: 0,
    width: 1,
    height: 1,
    style: { fill: scene.background, radius: 0, opacity: BACKGROUND_WASH },
  };
  return { ...scene, layers: [image, wash, ...scene.layers.filter((layer) => !page.has(layer))] };
}

const MIN_SIDE = 0.02;
const SHRINKS = [1, 0.75, 0.5];

/**
 * The shape placed where it keeps off every protected area and stays on the
 * canvas: where it is if it can, otherwise the nearest free spot along the
 * canvas edges (corners included), at full size, then three quarters, then
 * half. Null when there is no such spot.
 */
function placeClear(layer: ShapeLayer, areas: Box[], ratio: Ratio): ShapeLayer | null {
  const rotation = layer.style.rotation ?? 0;
  const a = aspectOf(ratio);
  const cx = layer.x + layer.width / 2;
  const cy = layer.y + layer.height / 2;
  const free = (box: Box) => {
    const bounds = turnedBox(box, rotation, ratio);
    return onCanvas(bounds) && areas.every((area) => !overlaps(bounds, area));
  };
  for (const scale of SHRINKS) {
    const width = layer.width * scale;
    const height = layer.height * scale;
    if (width < MIN_SIDE || height < MIN_SIDE) break;
    const reach = turnedBox({ x: 0, y: 0, width, height }, rotation, ratio);
    if (reach.width > 1 || reach.height > 1) continue;
    // Where the box's corner goes for its turned bounds to sit at (bx, by).
    const offsetX = -reach.x;
    const offsetY = -reach.y;
    const at = (bx: number, by: number): Box => ({ x: bx + offsetX, y: by + offsetY, width, height });
    const maxX = 1 - reach.width;
    const maxY = 1 - reach.height;
    const here = at(clamp(cx - width / 2 - offsetX, 0, maxX), clamp(cy - height / 2 - offsetY, 0, maxY));
    const edges: Box[] = [];
    for (let step = 0; step <= 20; step += 1) {
      const f = step / 20;
      edges.push(at(f * maxX, 0), at(f * maxX, maxY), at(0, f * maxY), at(maxX, f * maxY));
    }
    const distance = (box: Box) => Math.hypot((box.x + width / 2 - cx) * a, box.y + height / 2 - cy);
    edges.sort((p, q) => distance(p) - distance(q));
    const spot = [here, ...edges].find(free);
    if (spot) return { ...layer, ...spot };
  }
  return null;
}

/** A creative layer as a shape, coloured by role. */
function extraShape(extra: CreativeLayer, index: number, seed: number, colors: BrandColors): ShapeLayer {
  const kind = extra.kind;
  return {
    id: `art-extra-${index}`,
    type: "shape",
    x: extra.x,
    y: extra.y,
    width: extra.width,
    height: extra.height,
    style: {
      fill: artColor(extra.color, colors),
      radius: kind === "rect" ? 0.12 : 0,
      opacity: extra.opacity,
      kind,
      ...(extra.rotation ? { rotation: extra.rotation } : {}),
      ...(kind === "blob" ? { seed: ((seed * 31 + index * 7) % 9973) + 1 } : {}),
      ...(PATTERNS.has(kind) ? { spacing: 0.028 } : {}),
      ...(kind === "ring" ? { depth: 0.12 } : {}),
      ...(kind === "burst" ? { points: 16, depth: 0.8 } : {}),
    },
  };
}

/**
 * Where extras go in the stack: right under the first layer that must stay
 * on top (text, the logo, the button, the badge, a band or card that text
 * sits on, or their shadows), so they sit over the background and the photo
 * and under everything that is read.
 */
function foregroundIndex(scene: Scene): number {
  const front = buttonAndBadge(scene);
  scene.layers.forEach((layer, index) => {
    if (!fullBleed(layer) && carriesText(scene.layers, index)) front.add(layer.id);
  });
  const index = scene.layers.findIndex(
    (layer) =>
      layer.type === "text" ||
      layer.type === "logo" ||
      front.has(layer.id) ||
      (layer.id.endsWith(SHADOW) && front.has(layer.id.slice(0, -SHADOW.length))),
  );
  return index < 0 ? scene.layers.length : index;
}

/** The art director's extra shapes, each kept clear of the protected areas or left out. */
function withExtras(scene: Scene, art: ArtDirection, colors: BrandColors): Scene {
  if (art.extras.length === 0) return scene;
  const areas = protectedAreas(scene);
  const placed = art.extras.flatMap((extra, index) => placeClear(extraShape(extra, index, art.seed, colors), areas, scene.ratio) ?? []);
  if (placed.length === 0) return scene;
  const at = foregroundIndex(scene);
  return { ...scene, layers: [...scene.layers.slice(0, at), ...placed, ...scene.layers.slice(at)] };
}

/** The biggest part of a pattern's box on one side of `zone` (a pattern can be cut anywhere); null if none is big enough. */
function trimmed(layer: ShapeLayer, zone: Box): ShapeLayer | null {
  const right = layer.x + layer.width;
  const bottom = layer.y + layer.height;
  const parts: Box[] = [
    { x: layer.x, y: layer.y, width: layer.width, height: zone.y - layer.y },
    { x: layer.x, y: zone.y + zone.height, width: layer.width, height: bottom - (zone.y + zone.height) },
    { x: layer.x, y: layer.y, width: zone.x - layer.x, height: layer.height },
    { x: zone.x + zone.width, y: layer.y, width: right - (zone.x + zone.width), height: layer.height },
  ].filter((part) => part.width >= MIN_SIDE && part.height >= MIN_SIDE);
  const best = parts.sort((p, q) => q.width * q.height - p.width * p.height)[0];
  return best ? { ...layer, ...best } : null;
}

/**
 * Keeps the logo's clear space free: decoration that reaches into it is
 * trimmed (a pattern), moved clear of every protected area, or left out. A
 * structural layer drawn over the clear space is left alone and reported.
 *
 * Decoration whose look depends on its box (see `anchored`) is left as the
 * template drew it rather than cut into a band or pulled off its edge, unless
 * it would cover the logo itself. The logo is never moved onto it (see
 * `placeLogo`), so it is only ever there because the template put its own
 * logo beside it.
 */
function clearLogo(scene: Scene, warnings: string[]): Scene {
  const index = scene.layers.findIndex((layer) => layer.type === "logo");
  const logo = scene.layers[index];
  if (!logo) return scene;
  const zone = logoClearZone(logo, scene.ratio);
  const keep = structuralIds(scene);
  const areas = protectedAreas(scene);
  const layers = scene.layers.flatMap((layer, i): Layer[] => {
    if (i === index || !overlaps(layerBounds(layer, scene.ratio), zone)) return [layer];
    if (layer.type === "shape" && !keep.has(layer.id)) {
      if (anchored(layer, scene.ratio) && (i < index || !overlaps(layerBounds(layer, scene.ratio), logo))) return [layer];
      const fixed = isPattern(layer) && !layer.style.rotation ? trimmed(layer, zone) : placeClear(layer, areas, scene.ratio);
      return fixed ? [fixed] : [];
    }
    if (i > index) warnings.push(`${layer.id} is drawn over the logo's clear space`);
    return [layer];
  });
  return { ...scene, layers };
}

/**
 * Text recoloured where art direction left it under 4.5:1 on what is now
 * behind it (a design's tint that reads on one page colour but not another):
 * the kit's text colour or white if either reads, else black or white. Text
 * over a photo or a generated background is left to the renderer's scrims,
 * which judge the picture itself.
 */
function readableText(scene: Scene, colors: BrandColors): Scene {
  let changed = false;
  const layers = scene.layers.map((layer, index): Layer => {
    if (!hasText(layer)) return layer;
    const behind = backdropColor(scene, index);
    if (behind === null || contrastRatio(layer.style.color, behind) >= MIN_TEXT_CONTRAST) return layer;
    changed = true;
    return { ...layer, style: { ...layer.style, color: inkOn(behind, [colors.text, WHITE]) } };
  });
  return changed ? { ...scene, layers } : scene;
}

/** Each image's crop centred on its subject, where the photo's focal point is known. */
export function withPhotoFocus(scene: Scene, focus: Record<string, { x: number; y: number }> | undefined): Scene {
  if (!focus || Object.keys(focus).length === 0) return scene;
  let changed = false;
  const layers = scene.layers.map((layer): Layer => {
    const point = layer.type === "image" && layer.assetId ? focus[layer.assetId] : undefined;
    if (!point || layer.type !== "image" || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return layer;
    changed = true;
    return { ...layer, style: { ...layer.style, focus: { x: clamp(point.x, 0, 1), y: clamp(point.y, 0, 1) } } };
  });
  return changed ? { ...scene, layers } : scene;
}

/**
 * Keeps each wash on its image after a person's edits: it takes the image's
 * box, and goes when the image is hidden.
 */
export function washesFollowPhotos(scene: Scene): Scene {
  if (!scene.layers.some((layer) => layer.type === "shape" && layer.id.endsWith(WASH))) return scene;
  const images = new Map(scene.layers.flatMap((layer) => (layer.type === "image" ? [[layer.id, layer] as const] : [])));
  const layers = scene.layers.flatMap((layer): Layer[] => {
    if (layer.type !== "shape" || !layer.id.endsWith(WASH) || layer.id.length <= WASH.length) return [layer];
    const image = images.get(layer.id.slice(0, -WASH.length));
    if (!image) return [];
    return [{ ...layer, x: image.x, y: image.y, width: image.width, height: image.height }];
  });
  return { ...scene, layers };
}

/** A layer art direction added (`art-*`, and the washes over images). */
const addedByArt = (id: string) => id.startsWith("art-") || id.endsWith(WASH);

/**
 * Layers art direction added that a person's stored layer order does not
 * name (the washes, which cannot be picked, or a background or extra that
 * came after the order was saved) back in their place: right above the layer
 * they followed before the edits, rather than on top of everything.
 */
export function seatArtLayers(edited: Scene, before: Scene, order: string[] | undefined): Scene {
  if (!order) return edited;
  const named = new Set(order);
  const floating = (layer: Layer) => addedByArt(layer.id) && !named.has(layer.id);
  if (!edited.layers.some(floating)) return edited;
  const position = new Map(before.layers.map((layer, index) => [layer.id, index]));
  const loose = edited.layers.filter(floating).sort((a, b) => (position.get(a.id) ?? 0) - (position.get(b.id) ?? 0));
  const layers = edited.layers.filter((layer) => !floating(layer));
  for (const layer of loose) {
    let at = 0;
    for (let i = (position.get(layer.id) ?? 0) - 1; i >= 0; i -= 1) {
      const previous = before.layers[i];
      const found = previous ? layers.findIndex((item) => item.id === previous.id) : -1;
      if (found >= 0) {
        at = found + 1;
        break;
      }
    }
    layers.splice(at, 0, layer);
  }
  return { ...edited, layers };
}

export interface ArtContext {
  /** The colours the template was built with (`artLook(...).colors`). */
  colors: BrandColors;
  hasLogo: boolean;
  /** How the logo is drawn, when the AI read it: a backdrop that would hide it gets a plate behind the logo. */
  logoTone?: LogoTone | null;
  /** Focal points by asset id, from the photo's analysis. */
  photoFocus?: Record<string, { x: number; y: number }>;
}

export interface ArtResult {
  scene: Scene;
  /** What could not be kept clear, such as text over the logo's clear space. */
  warnings: string[];
}

/**
 * The art direction applied to a built template scene, with what could not
 * be kept clear. Without art direction (an older design) the scene is
 * returned as it is, but for the photo's focal point.
 */
export function directArt(scene: Scene, art: ArtDirection | undefined, context: ArtContext): ArtResult {
  if (!art) return { scene: withPhotoFocus(scene, context.photoFocus), warnings: [] };
  const warnings: string[] = [];
  let next = art.mirror ? mirrorScene(scene) : scene;
  next = widenButton(next);
  next = decorated(next, art);
  if (context.hasLogo) next = placeLogo(next, art.logo);
  next = washPhotos(next, art.photo, context.colors);
  next = withBackground(next, art.background);
  if (art.decor !== "none") next = withExtras(next, art, context.colors);
  next = clearLogo(next, warnings);
  if (context.hasLogo) next = plateLogo(next, context.logoTone);
  next = readableText(next, context.colors);
  return { scene: withPhotoFocus(next, context.photoFocus), warnings };
}

/** How far a logo's plate reaches past the logo's box, as a share of the box's height. */
const PLATE_PAD = 0.2;

/**
 * A soft plate behind the logo where what is under it would hide it: a dark
 * logo on a dark field, or a light one on a pale one. Some templates set the
 * logo on a field of colour in every mode (spotlight's deep page, a sticker's
 * band), so choosing the page's mode alone cannot always keep it visible.
 * The logo is never recoloured; the plate is the page's own light or dark,
 * nearly opaque, rounded like the template's buttons.
 */
export function plateLogo(scene: Scene, tone: LogoTone | null | undefined): Scene {
  if (tone !== "dark" && tone !== "light") return scene;
  const index = scene.layers.findIndex((layer) => layer.type === "logo");
  if (index < 0) return scene;
  const logo = scene.layers[index]!;
  const backdrop = backdropColor(scene, index);
  // An unknown backdrop (a photo whose tone is not known) gets a plate too: the logo must show.
  if (backdrop !== null && contrastRatio(LOGO_INK[tone], backdrop) >= LOGO_CONTRAST) return scene;
  const { width: ratioWidth, height: ratioHeight } = RATIOS[scene.ratio];
  const padY = logo.height * PLATE_PAD;
  const padX = (padY * ratioHeight) / ratioWidth;
  // Kept on the canvas, inside a hair of margin.
  const left = Math.max(0.01, logo.x - padX);
  const top = Math.max(0.01, logo.y - padY);
  const right = Math.min(0.99, logo.x + logo.width + padX);
  const bottom = Math.min(0.99, logo.y + logo.height + padY);
  const plate: ShapeLayer = {
    id: "logo-plate",
    type: "shape",
    x: left,
    y: top,
    width: right - left,
    height: bottom - top,
    style: { fill: tone === "dark" ? "#ffffff" : "#141414", radius: 0.35, opacity: 0.94 },
  };
  return { ...scene, layers: [...scene.layers.slice(0, index), plate, ...scene.layers.slice(index)] };
}

/** `directArt` without the warnings: the scene the editor shows and the export draws. */
export function applyArt(scene: Scene, art: ArtDirection | undefined, context: ArtContext): Scene {
  return directArt(scene, art, context).scene;
}

/** 64 bits of FNV-1a as 16 hex characters, from two 32-bit runs with different starts. */
function hash64(text: string): string {
  const high = fnv32(text);
  const low = fnv32(text, high ^ 0x9e3779b9);
  return high.toString(16).padStart(8, "0") + low.toString(16).padStart(8, "0");
}

const tenth = (value: number) => Math.round(value * 10) / 10;

/**
 * A stable fingerprint of the choices that make a design look different:
 * template, colour mode, accent, fonts, decoration, mirroring, photo wash,
 * logo spot, whether there is a generated background, and each extra's kind
 * and rough place (to a tenth of the canvas, in any order). The seed and the
 * extras' colours are left out: they vary a design without making it another
 * one. Runs the same in the browser and on the server.
 */
export function designFingerprint(template: string, art: ArtDirection): string {
  const extras = art.extras
    .map((extra) => `${extra.kind}@${tenth(extra.x)},${tenth(extra.y)},${tenth(extra.width)},${tenth(extra.height)}`)
    .sort();
  const parts = [template, art.mode, art.accent, art.fonts, art.decor, art.mirror ? "mirror" : "-", art.photo, art.logo, art.background ? "background" : "-", ...extras];
  return hash64(parts.join("|"));
}
