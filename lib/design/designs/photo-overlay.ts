import { bestTextOn, contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import { RATIOS, type Gradient, type Layer, type Ratio, type ShapeLayer } from "@/lib/design/scene";
import { labelWidth } from "@/lib/design/designs/label-width";
import {
  FULL,
  WHITE,
  area,
  box,
  copy,
  disc,
  headline,
  isEmpty,
  logo,
  readable,
  text,
  textLayer,
  type Box,
  type Built,
  type TemplateContent,
  type TemplateLook,
  type TextBox,
} from "@/lib/design/template-kit";

/**
 * Photo overlay: the photo fills the frame and a deep wash of the primary
 * colour rises from the bottom, so an oversized headline can sit bottom-left
 * with the subhead and a small arrow chip under it. The logo is small in the
 * top-left corner and an offer becomes a tilted starburst sticker top-right.
 *
 * Most posts have no photo, so without one the frame becomes a campaign
 * field of its own: a radial glow from the top-right into deep primary, a
 * large soft blob, a thin ring and a quiet dot grid, all kept clear of the
 * text so the copy still reads on the deep end of the field.
 */

const BLACK = "#000000";

/**
 * The kit's text colour or white, whichever reads; black when neither does
 * (a kit with a pale text colour and a bright accent, say).
 */
function legible(background: string, colors: TemplateLook["colors"]): string {
  const pick = readable(background, colors);
  return contrastRatio(pick, background) >= MIN_TEXT_CONTRAST ? pick : bestTextOn(background, [pick, BLACK]);
}

interface Layout {
  logo: Box;
  /** The sticker; square in pixels (see `disc`). */
  badge: TextBox;
  headline: TextBox;
  subhead: TextBox;
  /** The whole chip at its narrowest; it grows with its label up to `ctaMax`. */
  cta: TextBox;
  ctaMax: number;
  blob: Box;
  ring: Box;
  dots: Box;
  /** The wash over a photo: its direction and [position, opacity] stops. */
  wash: { angle: number; stops: [number, number][] };
}

// Rises from the bottom and is at least 0.65 where the top line of a
// three-line headline sits, clear through the middle, with a light veil at
// the top so the logo holds.
const RISING = (headlineTop: number): Layout["wash"] => ({
  angle: 90,
  stops: [
    [0, 0.4],
    [0.16, 0],
    [headlineTop - 0.14, 0.15],
    [headlineTop, 0.65],
    [headlineTop + 0.22, 0.88],
    [1, 0.95],
  ],
});

// Text is anchored to the bottom-left in every ratio; the art fills the
// upper right, where the eye enters, and leads down to the headline.
const LAYOUTS: Record<Ratio, Layout> = {
  "1:1": {
    logo: box(0.07, 0.07, 0.16, 0.06),
    badge: disc("1:1", 0.7, 0.06, 0.23, 0.03, 0.024),
    headline: text(0.07, 0.46, 0.8, 0.27, 0.085, 0.045),
    subhead: text(0.07, 0.745, 0.7, 0.09, 0.032, 0.024),
    cta: text(0.07, 0.85, 0.3, 0.08, 0.028, 0.024),
    ctaMax: 0.46,
    blob: disc("1:1", 0.42, 0, 0.58, 0, 0),
    ring: disc("1:1", 0.5, 0.09, 0.4, 0, 0),
    dots: box(0.07, 0.2, 0.28, 0.17),
    wash: RISING(0.46),
  },
  "4:5": {
    logo: box(0.07, 0.056, 0.17, 0.05),
    badge: disc("4:5", 0.69, 0.05, 0.24, 0.032, 0.024),
    headline: text(0.07, 0.5, 0.82, 0.24, 0.09, 0.045),
    subhead: text(0.07, 0.755, 0.72, 0.075, 0.034, 0.024),
    cta: text(0.07, 0.85, 0.32, 0.065, 0.03, 0.024),
    ctaMax: 0.46,
    blob: disc("4:5", 0.38, 0, 0.62, 0, 0),
    ring: disc("4:5", 0.47, 0.07, 0.42, 0, 0),
    dots: box(0.07, 0.17, 0.28, 0.15),
    wash: RISING(0.5),
  },
  // Wide: the copy keeps to a left column and the art takes the right side.
  "1.91:1": {
    logo: box(0.05, 0.08, 0.1, 0.1),
    badge: disc("1.91:1", 0.79, 0.07, 0.16, 0.022, 0.02),
    headline: text(0.05, 0.3, 0.6, 0.34, 0.052, 0.034),
    subhead: text(0.05, 0.66, 0.55, 0.12, 0.022, 0.02),
    cta: text(0.05, 0.81, 0.19, 0.11, 0.02, 0.02),
    ctaMax: 0.4,
    blob: disc("1.91:1", 0.56, 0.02, 0.42, 0, 0),
    ring: disc("1.91:1", 0.63, 0.14, 0.3, 0, 0),
    dots: box(0.74, 0.72, 0.21, 0.24),
    // The copy is a left column here, so the wash runs from the left and
    // leaves the right of the photo clear.
    wash: { angle: 0, stops: [[0, 0.94], [0.5, 0.86], [0.68, 0.65], [0.88, 0.12], [1, 0]] },
  },
  // Tall: text stays inside the band stories leave free (10% to 90%).
  "9:16": {
    logo: box(0.08, 0.1, 0.22, 0.04),
    badge: disc("9:16", 0.66, 0.1, 0.27, 0.036, 0.026),
    headline: text(0.08, 0.5, 0.84, 0.2, 0.1, 0.05),
    subhead: text(0.08, 0.715, 0.8, 0.065, 0.042, 0.028),
    cta: text(0.08, 0.805, 0.4, 0.05, 0.036, 0.026),
    ctaMax: 0.6,
    blob: disc("9:16", 0.25, 0.05, 0.75, 0, 0),
    ring: disc("9:16", 0.4, 0.14, 0.52, 0, 0),
    dots: box(0.08, 0.2, 0.36, 0.14),
    wash: RISING(0.5),
  },
};

/** The darkest stop, which the contrast check reads as the shape's colour. */
function darkestStop(gradient: Gradient): string {
  return gradient.stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), gradient.stops[0]?.color ?? BLACK);
}

function art(id: string, at: Box, style: Omit<ShapeLayer["style"], "fill" | "radius"> & { fill?: string; radius?: number }): ShapeLayer {
  const fill = style.fill ?? (style.gradient ? darkestStop(style.gradient) : BLACK);
  return { id, type: "shape", ...area(at), style: { radius: 0, ...style, fill } };
}

/** The tilted starburst sticker; its label tilts with it. */
function sticker(spec: TextBox, value: string | null, look: TemplateLook): Layer[] {
  if (isEmpty(value)) return [];
  const fill = look.colors.accent;
  const tilt = -12;
  // The label keeps to the solid middle of the burst, inside its points.
  const insetX = spec.width * 0.2;
  const insetY = spec.height * 0.2;
  const label = { ...spec, x: spec.x + insetX, y: spec.y + insetY, width: spec.width - 2 * insetX, height: spec.height - 2 * insetY };
  const layer = textLayer("badge", "badge", label, value, {
    font: look.fonts.heading,
    weight: 700,
    color: legible(fill, look.colors),
    lineHeight: 1.05,
    align: "center",
    verticalAlign: "middle",
    maxLines: 3,
  });
  return [
    art("badge-shape", spec, { fill, opacity: 1, kind: "burst", points: 18, depth: 0.84, rotation: tilt }),
    { ...layer, style: { ...layer.style, uppercase: true, letterSpacing: 0.06, rotation: tilt } },
  ];
}

/**
 * A small pill in the text colour with the label and an accent dot at its
 * end, the "go" mark, so the action reads without a big button.
 */
function chip(ratio: Ratio, at: TextBox, max: number, value: string, look: TemplateLook, fill: string): Layer[] {
  if (isEmpty(value)) return [];
  const aspect = RATIOS[ratio].width / RATIOS[ratio].height;
  // The dot is round in pixels: its width is its height scaled by the ratio.
  const dotHeight = at.height * 0.44;
  const dotWidth = dotHeight / aspect;
  const padY = (at.height - dotHeight) / 2;
  const padX = padY / aspect;
  // The chip grows with its label, so the dot stays right after the words.
  const spec = { ...at, width: labelWidth(value, at.size, padX * 3.4 + dotWidth, at.width, max) };
  const dot = box(spec.x + spec.width - padX - dotWidth, spec.y + padY, dotWidth, dotHeight);
  const labelX = spec.x + padX * 1.6;
  const label = { ...spec, x: labelX, width: dot.x - padX * 0.8 - labelX };
  return [
    art("cta-button", spec, { fill, opacity: 1, radius: 0.5 }),
    art("cta-dot", dot, { fill: look.colors.accent, opacity: 1, kind: "ellipse" }),
    textLayer("cta", "cta", label, value, {
      font: look.fonts.body,
      weight: 700,
      color: legible(fill, look.colors),
      lineHeight: 1.1,
      verticalAlign: "middle",
      maxLines: 1,
    }),
  ];
}

export function photoOverlay(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = LAYOUTS[ratio];
  const { colors } = look;
  const hasPhoto = !isEmpty(content.photo);
  // A dark primary deepens towards black; a pale one stays pale and takes dark text.
  const darkPrimary = readable(colors.primary, colors) === WHITE;
  const deep = darkPrimary ? mix(colors.primary, BLACK, 0.45) : mix(colors.primary, colors.text, 0.12);
  const ink = legible(deep, colors);
  // Contrast is judged on the stop the text reads worst on, so a pale accent
  // (yellow on navy) mixes in only as far as the ink still reads on it.
  const accentShare = [0.55, 0.4, 0.25, 0.1].find((share) => contrastRatio(ink, mix(colors.primary, colors.accent, share)) >= MIN_TEXT_CONTRAST) ?? 0;
  const glow = darkPrimary ? mix(colors.primary, colors.accent, accentShare) : mix(colors.primary, WHITE, 0.55);

  const wash: Gradient = {
    type: "linear",
    angle: l.wash.angle,
    stops: l.wash.stops.map(([at, opacity]) => ({ at, color: deep, opacity })),
  };
  // Without a photo: a glow in the top-right corner falling into deep primary
  // at the bottom-left, where the text sits.
  const field: Gradient = {
    type: "radial",
    center: { x: 0.85, y: 0.1 },
    radius: 1.15,
    stops: [
      { at: 0, color: glow },
      { at: 0.45, color: colors.primary },
      { at: 1, color: deep },
    ],
  };

  const backdrop: (Layer | null)[] = hasPhoto
    ? [
        { id: "photo", type: "image", slot: "photo", ...FULL, assetId: content.photo, style: { fit: "cover", focus: { x: 0.5, y: 0.5 } } },
        art("wash", FULL, { opacity: 1, gradient: wash, fill: deep }),
      ]
    : [
        { ...art("photo", FULL, { opacity: 1, gradient: field }), slot: "photo" },
        art("art-blob", l.blob, {
          opacity: 0.5,
          kind: "blob",
          seed: 7,
          gradient: { type: "radial", center: { x: 0.4, y: 0.35 }, radius: 0.7, stops: [{ at: 0, color: colors.accent }, { at: 1, color: mix(colors.accent, colors.primary, 0.6) }] },
        }),
        art("art-ring", l.ring, { fill: ink, opacity: 0.28, kind: "ring", depth: 0.025 }),
        art("art-dots", l.dots, { fill: ink, opacity: 0.22, kind: "dots", spacing: 0.028 }),
      ];

  return {
    background: deep,
    layers: [
      ...backdrop,
      logo(l.logo, "left", look),
      ...sticker(l.badge, content.badge, look),
      // Bottom-aligned, so a short headline still sits on the subhead.
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.05, verticalAlign: "bottom" }),
      copy("subhead", l.subhead, content.subhead, look, ink),
      ...chip(ratio, l.cta, l.ctaMax, content.cta, look, ink),
    ],
  };
}
