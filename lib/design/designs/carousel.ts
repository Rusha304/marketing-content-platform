import type { BrandColors } from "@/lib/brand/defaults";
import { MIN_TEXT_CONTRAST, bestTextOn, contrastRatio, mix, relativeLuminance } from "@/lib/design/color";
import { RATIOS, type GradientStop, type Layer, type Ratio, type ShapeLayer, type TextLayer } from "@/lib/design/scene";
import { FULL, WHITE, area, box, copy, disc, headline, isEmpty, logo, readable, shape, text, textLayer, type Box, type Built, type TemplateContent, type TemplateLook, type TextBox } from "@/lib/design/template-kit";

/**
 * The carousel set: a cover, reading slides and a closing slide. They share
 * one motif (a large thin ring and a small dot grid), the accent rule, the
 * same margins and the same three kit colours, so a swipe through reads as
 * one piece: the cover pulls you in, the content slides are calm to read,
 * and the closing slide turns to the brand colour and asks for the action.
 */

const BLACK = "#000000";

/** A shape with extra style (kind, gradient, rotation...) on top of the kit's plain rectangle. */
function art(id: string, at: Box, fill: string, style: Partial<ShapeLayer["style"]> = {}): ShapeLayer {
  const base = shape(id, at, fill);
  return { ...base, style: { ...base.style, ...style } };
}

/** The darkest stop, which the contrast check reads as the gradient's colour. */
function darkest(stops: GradientStop[]): string {
  return stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), stops[0]?.color ?? BLACK);
}

/**
 * White or the kit's text colour, as the kit helper picks; black only when
 * neither reads, which happens with a light accent in a dark kit.
 */
function inkOn(background: string, colors: BrandColors): string {
  const pick = readable(background, colors);
  return contrastRatio(pick, background) >= MIN_TEXT_CONTRAST ? pick : bestTextOn(background, [WHITE, colors.text, BLACK]);
}

/** A box that is square in pixels at this ratio, for rings. */
function round(ratio: Ratio, x: number, y: number, width: number): Box {
  return box(x, y, width, Math.round(((width * RATIOS[ratio].width) / RATIOS[ratio].height) * 1e4) / 1e4);
}

// Font sizes are fractions of the width and heights of the height, so a line
// takes size × lineHeight × width/height of the canvas; each text box below
// holds its lines at the starting size.

// Cover.

interface CoverLayout {
  photo: Box;
  /** Where the art without a photo puts its soft shape and its dot grid. */
  artBlob: Box;
  artDots: Box;
  ring: Box;
  logo: Box;
  /** The starburst sticker; its text keeps to the middle. */
  badge: TextBox;
  headline: TextBox;
  headlineLines: number;
  subhead: TextBox;
  subheadLines: number;
}

const COVER: Record<Ratio, CoverLayout> = {
  "1:1": {
    photo: box(0, 0, 1, 0.6),
    artBlob: box(0.42, 0.14, 0.52, 0.46),
    artDots: box(0.06, 0.2, 0.3, 0.3),
    ring: round("1:1", 0.07, 0.27, 0.28),
    logo: box(0.07, 0.07, 0.2, 0.08),
    badge: disc("1:1", 0.68, 0.07, 0.25, 0.03, 0.024),
    headline: text(0.07, 0.64, 0.86, 0.2, 0.07, 0.045),
    headlineLines: 3,
    subhead: text(0.07, 0.86, 0.86, 0.08, 0.03, 0.024),
    subheadLines: 2,
  },
  "4:5": {
    photo: box(0, 0, 1, 0.6),
    artBlob: box(0.4, 0.16, 0.56, 0.44),
    artDots: box(0.06, 0.18, 0.3, 0.26),
    ring: round("4:5", 0.07, 0.31, 0.3),
    logo: box(0.07, 0.055, 0.22, 0.065),
    badge: disc("4:5", 0.68, 0.055, 0.25, 0.032, 0.024),
    headline: text(0.07, 0.64, 0.86, 0.2, 0.075, 0.045),
    headlineLines: 3,
    subhead: text(0.07, 0.855, 0.86, 0.08, 0.032, 0.024),
    subheadLines: 2,
  },
  "1.91:1": {
    // The picture fills the left half and the words the right, so the
    // headline keeps a column tall enough for three or four lines.
    photo: box(0, 0, 0.5, 1),
    artBlob: box(0.14, 0.34, 0.34, 0.6),
    artDots: box(0.05, 0.08, 0.18, 0.34),
    ring: round("1.91:1", 0.06, 0.55, 0.2),
    logo: box(0.55, 0.08, 0.14, 0.12),
    badge: disc("1.91:1", 0.29, 0.07, 0.18, 0.02, 0.02),
    headline: text(0.55, 0.27, 0.4, 0.42, 0.048, 0.034),
    headlineLines: 4,
    subhead: text(0.55, 0.72, 0.4, 0.2, 0.022, 0.02),
    subheadLines: 3,
  },
  "9:16": {
    photo: box(0, 0, 1, 0.56),
    artBlob: box(0.36, 0.2, 0.6, 0.34),
    artDots: box(0.08, 0.26, 0.32, 0.16),
    ring: round("9:16", 0.08, 0.3, 0.4),
    logo: box(0.08, 0.1, 0.28, 0.045),
    badge: disc("9:16", 0.62, 0.1, 0.3, 0.04, 0.026),
    headline: text(0.08, 0.6, 0.84, 0.2, 0.09, 0.055),
    headlineLines: 3,
    subhead: text(0.08, 0.81, 0.84, 0.08, 0.042, 0.028),
    subheadLines: 2,
  },
};

/** The photo, or without one a composed piece of art in its place, keeping the photo's id and slot. */
function coverPicture(at: Box, assetId: string | null, colors: BrandColors): Layer {
  if (isEmpty(assetId)) {
    const stops: GradientStop[] = [
      { at: 0, color: colors.primary },
      { at: 1, color: mix(colors.primary, colors.accent, 0.45) },
    ];
    return { ...art("photo", at, darkest(stops), { gradient: { type: "linear", angle: 125, stops } }), slot: "photo" };
  }
  return { id: "photo", type: "image", slot: "photo", ...at, assetId, style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } };
}

/** The offer as a tilted starburst sticker, set in short spaced capitals. */
function sticker(spec: TextBox, value: string | null, look: TemplateLook): Layer[] {
  if (isEmpty(value)) return [];
  const fill = look.colors.accent;
  const tilt = -8;
  // A burst's points take the outer fifth or so, so the words keep to the
  // square that fits inside its inner circle.
  const insetX = spec.width * 0.22;
  const insetY = spec.height * 0.22;
  const inner = { ...spec, x: spec.x + insetX, y: spec.y + insetY, width: spec.width - 2 * insetX, height: spec.height - 2 * insetY };
  const label = textLayer("badge", "badge", inner, value, {
    font: look.fonts.heading,
    weight: 700,
    color: inkOn(fill, look.colors),
    lineHeight: 1.05,
    align: "center",
    verticalAlign: "middle",
    maxLines: 2,
  });
  return [
    art("badge-shape", area(spec), fill, { kind: "burst", points: 18, depth: 0.84, rotation: tilt }),
    { ...label, style: { ...label.style, uppercase: true, letterSpacing: 0.1, rotation: tilt } } satisfies TextLayer,
  ];
}

export function carouselCover(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = COVER[ratio];
  const { colors } = look;
  const ink = inkOn(colors.background, colors);
  const noPhoto = isEmpty(content.photo);
  return {
    background: colors.background,
    layers: [
      shape("panel", FULL, colors.background),
      coverPicture(l.photo, content.photo, colors),
      // Without a photo the art panel gets a soft accent shape and a dot
      // grid, so it reads as a made picture rather than an empty block.
      noPhoto ? art("art-blob", l.artBlob, colors.accent, { kind: "blob", seed: 11, opacity: 0.85 }) : null,
      noPhoto ? art("art-dots", l.artDots, mix(colors.primary, WHITE, 0.45), { kind: "dots", opacity: 0.6, spacing: ratio === "1.91:1" ? 0.02 : 0.03 }) : null,
      // The set's motif: a thin ring, here light over the picture.
      art("motif-ring", l.ring, WHITE, { kind: "ring", depth: 0.06, opacity: 0.85 }),
      logo(l.logo, "left", look),
      ...sticker(l.badge, content.badge, look),
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.05, maxLines: l.headlineLines }),
      copy("subhead", l.subhead, content.subhead, look, ink, { maxLines: l.subheadLines }),
    ],
  };
}

// Content slides.

interface ContentLayout {
  ring: Box;
  dots: Box;
  rule: Box;
  headline: TextBox;
  headlineLines: number;
  body: TextBox;
}

const CONTENT: Record<Ratio, ContentLayout> = {
  "1:1": {
    ring: round("1:1", 0.5, 0.5, 0.46),
    dots: box(0.78, 0.06, 0.16, 0.12),
    rule: box(0.07, 0.12, 0.08, 0.008),
    headline: text(0.07, 0.15, 0.78, 0.24, 0.062, 0.042),
    headlineLines: 3,
    body: text(0.07, 0.44, 0.72, 0.46, 0.034, 0.024),
  },
  "4:5": {
    ring: round("4:5", 0.48, 0.56, 0.5),
    dots: box(0.76, 0.05, 0.18, 0.1),
    rule: box(0.07, 0.1, 0.08, 0.0065),
    headline: text(0.07, 0.125, 0.78, 0.23, 0.068, 0.042),
    headlineLines: 3,
    body: text(0.07, 0.4, 0.72, 0.5, 0.036, 0.024),
  },
  "1.91:1": {
    // Headline and body side by side: a wide slide has little height.
    ring: round("1.91:1", 0.7, 0.42, 0.28),
    dots: box(0.83, 0.03, 0.12, 0.13),
    rule: box(0.05, 0.14, 0.05, 0.016),
    headline: text(0.05, 0.19, 0.36, 0.66, 0.042, 0.034),
    headlineLines: 6,
    body: text(0.47, 0.19, 0.46, 0.66, 0.022, 0.02),
  },
  "9:16": {
    ring: round("9:16", 0.4, 0.62, 0.58),
    dots: box(0.7, 0.1, 0.22, 0.07),
    rule: box(0.08, 0.2, 0.1, 0.004),
    headline: text(0.08, 0.22, 0.8, 0.18, 0.08, 0.05),
    headlineLines: 3,
    body: text(0.08, 0.43, 0.78, 0.42, 0.044, 0.028),
  },
};

export function carouselContent(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = CONTENT[ratio];
  const { colors } = look;
  const ink = inkOn(colors.background, colors);
  return {
    background: colors.background,
    layers: [
      shape("background", FULL, colors.background),
      // The motif, large and faint, so the slide has depth without competing with the words.
      art("motif-ring", l.ring, mix(colors.background, colors.primary, 0.08), { kind: "ring", depth: 0.16 }),
      art("motif-dots", l.dots, mix(colors.background, colors.accent, 0.4), { kind: "dots", spacing: ratio === "1.91:1" ? 0.02 : 0.03 }),
      isEmpty(content.headline) ? null : shape("rule", l.rule, colors.accent),
      headline(l.headline, content.headline, look, ink, { maxLines: l.headlineLines }),
      copy("body", l.body, content.body, look, ink),
    ],
  };
}

// Closing slide.

interface ClosingLayout {
  ring: Box;
  dots: Box;
  logo: Box;
  rule: Box;
  headline: TextBox;
  body: TextBox;
  /** The button; its label is inset from the round ends. */
  cta: TextBox;
}

const CLOSING: Record<Ratio, ClosingLayout> = {
  "1:1": {
    ring: round("1:1", 0.5, 0.48, 0.48),
    dots: box(0.76, 0.06, 0.18, 0.12),
    logo: box(0.07, 0.07, 0.2, 0.08),
    rule: box(0.07, 0.29, 0.08, 0.008),
    headline: text(0.07, 0.32, 0.8, 0.26, 0.075, 0.045),
    body: text(0.07, 0.6, 0.66, 0.14, 0.032, 0.024),
    cta: text(0.07, 0.8, 0.32, 0.09, 0.03, 0.024),
  },
  "4:5": {
    ring: round("4:5", 0.5, 0.56, 0.48),
    dots: box(0.74, 0.05, 0.2, 0.1),
    logo: box(0.07, 0.055, 0.22, 0.065),
    rule: box(0.07, 0.29, 0.08, 0.0065),
    headline: text(0.07, 0.315, 0.8, 0.25, 0.08, 0.045),
    body: text(0.07, 0.6, 0.68, 0.12, 0.034, 0.024),
    cta: text(0.07, 0.8, 0.34, 0.075, 0.032, 0.024),
  },
  "1.91:1": {
    // The button sits in the middle of the ring on the right, so the ring
    // frames the action while the words keep the left column.
    ring: round("1.91:1", 0.64, 0.12, 0.32),
    dots: box(0.82, 0.78, 0.13, 0.15),
    logo: box(0.05, 0.08, 0.14, 0.12),
    rule: box(0.05, 0.27, 0.05, 0.016),
    headline: text(0.05, 0.31, 0.54, 0.38, 0.05, 0.034),
    body: text(0.05, 0.72, 0.54, 0.2, 0.022, 0.02),
    cta: text(0.68, 0.36, 0.24, 0.14, 0.024, 0.02),
  },
  "9:16": {
    ring: round("9:16", 0.42, 0.6, 0.56),
    dots: box(0.7, 0.08, 0.22, 0.08),
    logo: box(0.08, 0.1, 0.28, 0.045),
    rule: box(0.08, 0.3, 0.1, 0.004),
    headline: text(0.08, 0.32, 0.84, 0.22, 0.09, 0.055),
    body: text(0.08, 0.56, 0.8, 0.1, 0.042, 0.028),
    cta: text(0.08, 0.72, 0.46, 0.055, 0.04, 0.028),
  },
};

/** A compact accent pill with its label centred, the one solid accent on the slide. */
function pill(spec: TextBox, value: string, look: TemplateLook): Layer[] {
  if (isEmpty(value)) return [];
  const fill = look.colors.accent;
  const inset = spec.width * 0.12;
  return [
    shape("cta-button", area(spec), fill, 0.5),
    textLayer("cta", "cta", { ...spec, x: spec.x + inset, width: spec.width - 2 * inset }, value, {
      font: look.fonts.body,
      weight: 700,
      color: inkOn(fill, look.colors),
      lineHeight: 1.1,
      align: "center",
      verticalAlign: "middle",
      maxLines: 1,
    }),
  ];
}

export function carouselClosing(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = CLOSING[ratio];
  const { colors } = look;
  const ink = inkOn(colors.primary, colors);
  // A soft lift in the upper left, so the brand colour field has some light
  // in it. Contrast is judged on the stop the text reads worst on, so the
  // lift is only as strong as the ink allows (a mid-tone primary gets less).
  const lift = [0.12, 0.08, 0.04].find((share) => contrastRatio(ink, mix(colors.primary, WHITE, share)) >= MIN_TEXT_CONTRAST) ?? 0;
  const field: GradientStop[] = [
    { at: 0, color: mix(colors.primary, WHITE, lift) },
    { at: 1, color: colors.primary },
  ];
  return {
    background: colors.primary,
    layers: [
      art("background", FULL, darkest(field), { gradient: { type: "radial", center: { x: 0.1, y: 0.05 }, radius: 1, stops: field } }),
      // The motif again, drawn a shade towards the text colour so it shows on any primary.
      art("motif-ring", l.ring, mix(colors.primary, ink, 0.12), { kind: "ring", depth: 0.12 }),
      art("motif-dots", l.dots, mix(colors.primary, ink, 0.3), { kind: "dots", spacing: ratio === "1.91:1" ? 0.02 : 0.03 }),
      logo(l.logo, "left", look),
      isEmpty(content.headline) ? null : shape("rule", l.rule, colors.accent),
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.08, maxLines: 3 }),
      copy("body", l.body, content.body, look, ink, { lineHeight: 1.35, maxLines: 3 }),
      ...pill(l.cta, content.cta, look),
    ],
  };
}
