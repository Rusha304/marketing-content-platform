import { contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import { RATIOS, type GradientStop, type ImageLayer, type Ratio, type ShapeLayer, type TextLayer } from "@/lib/design/scene";
import { area, box, copy, headline, isEmpty, logo, readable, text, textLayer, type Align, type Box, type Built, type TemplateContent, type TemplateLook, type TextBox } from "@/lib/design/template-kit";

/**
 * A quiet, magazine-like page: a pale field, hairline rules, a tall rounded
 * frame for the photo and a large headline set tight. Without a photo the
 * frame holds a soft gradient arch with a low sun in it, so the page still
 * has its picture. The badge is a small spaced label and the call to action
 * a plain underlined link, so nothing competes with the headline.
 */

interface EditorialLayout {
  frame: Box;
  /** The pale disc inside the arch when there is no photo. */
  sun: Box;
  /** A faint tint behind the frame's lower corner, for depth. */
  blob: Box;
  /** A thin ring overlapping the frame's edge. */
  ring: Box;
  logo: Box;
  logoAlign: Align;
  topRule: Box;
  badge: TextBox;
  headline: TextBox;
  bottomRule: Box;
  subhead: TextBox;
  cta: TextBox;
  ctaRule: Box;
  headlineLines: number;
  subheadLines: number;
  badgeLines: number;
}

/** A box that is square in pixels at this ratio. */
function square(ratio: Ratio, x: number, y: number, width: number): Box {
  return box(x, y, width, round((width * RATIOS[ratio].width) / RATIOS[ratio].height));
}

/** A horizontal rule this many thousandths of the canvas width thick, as a box. */
function rule(ratio: Ratio, x: number, y: number, width: number, weight = 1.6): Box {
  return box(x, y, width, round(((weight / 1000) * RATIOS[ratio].width) / RATIOS[ratio].height));
}

const round = (value: number) => Math.round(value * 1e5) / 1e5;

// The text runs in a column beside the frame where the canvas is square or
// wide, and under it on a story, where the frame takes the upper half.
const LAYOUTS: Record<Ratio, EditorialLayout> = {
  "1:1": {
    frame: box(0.55, 0.07, 0.38, 0.86),
    sun: square("1:1", 0.62, 0.15, 0.24),
    blob: square("1:1", 0.44, 0.6, 0.34),
    ring: square("1:1", 0.47, 0.7, 0.16),
    logo: box(0.07, 0.07, 0.16, 0.055),
    logoAlign: "left",
    topRule: rule("1:1", 0.07, 0.16, 0.41),
    badge: text(0.07, 0.19, 0.41, 0.06, 0.024, 0.024),
    headline: text(0.07, 0.27, 0.43, 0.33, 0.064, 0.04),
    bottomRule: rule("1:1", 0.07, 0.615, 0.41),
    subhead: text(0.07, 0.635, 0.4, 0.15, 0.026, 0.024),
    cta: text(0.07, 0.82, 0.38, 0.05, 0.026, 0.024),
    ctaRule: rule("1:1", 0.07, 0.875, 0.07, 2.4),
    headlineLines: 4,
    subheadLines: 4,
    badgeLines: 2,
  },
  "4:5": {
    frame: box(0.52, 0.056, 0.41, 0.6),
    sun: square("4:5", 0.595, 0.11, 0.26),
    blob: square("4:5", 0.42, 0.44, 0.32),
    ring: square("4:5", 0.45, 0.53, 0.15),
    logo: box(0.07, 0.056, 0.18, 0.045),
    logoAlign: "left",
    topRule: rule("4:5", 0.07, 0.125, 0.39),
    badge: text(0.07, 0.145, 0.4, 0.055, 0.026, 0.024),
    headline: text(0.07, 0.22, 0.41, 0.3, 0.066, 0.04),
    bottomRule: rule("4:5", 0.07, 0.69, 0.86),
    subhead: text(0.07, 0.72, 0.56, 0.095, 0.028, 0.024),
    cta: text(0.07, 0.855, 0.4, 0.04, 0.028, 0.024),
    ctaRule: rule("4:5", 0.07, 0.899, 0.07, 2.4),
    headlineLines: 5,
    subheadLines: 3,
    badgeLines: 2,
  },
  "1.91:1": {
    frame: box(0.72, 0.08, 0.23, 0.84),
    sun: square("1.91:1", 0.76, 0.17, 0.15),
    blob: square("1.91:1", 0.62, 0.55, 0.2),
    ring: square("1.91:1", 0.66, 0.6, 0.1),
    logo: box(0.05, 0.08, 0.12, 0.1),
    logoAlign: "left",
    topRule: rule("1.91:1", 0.05, 0.215, 0.6),
    badge: text(0.05, 0.245, 0.6, 0.06, 0.02, 0.02),
    headline: text(0.05, 0.33, 0.6, 0.31, 0.042, 0.034),
    bottomRule: rule("1.91:1", 0.05, 0.655, 0.6),
    subhead: text(0.05, 0.675, 0.44, 0.165, 0.02, 0.02),
    cta: text(0.5, 0.675, 0.15, 0.06, 0.02, 0.02),
    ctaRule: rule("1.91:1", 0.5, 0.745, 0.04, 2.4),
    headlineLines: 3,
    subheadLines: 3,
    badgeLines: 1,
  },
  "9:16": {
    frame: box(0.46, 0.1, 0.46, 0.4),
    sun: square("9:16", 0.52, 0.16, 0.34),
    blob: square("9:16", 0.2, 0.3, 0.34),
    ring: square("9:16", 0.36, 0.38, 0.2),
    logo: box(0.08, 0.1, 0.22, 0.04),
    logoAlign: "left",
    topRule: rule("9:16", 0.08, 0.525, 0.84),
    badge: text(0.08, 0.535, 0.84, 0.045, 0.032, 0.024),
    headline: text(0.08, 0.59, 0.84, 0.15, 0.085, 0.045),
    bottomRule: rule("9:16", 0.08, 0.752, 0.84),
    subhead: text(0.08, 0.765, 0.72, 0.08, 0.032, 0.024),
    cta: text(0.08, 0.855, 0.5, 0.03, 0.034, 0.024),
    ctaRule: rule("9:16", 0.08, 0.888, 0.08, 2.4),
    headlineLines: 3,
    subheadLines: 3,
    badgeLines: 2,
  },
};

/** The darkest stop's colour: what contrast checks read a gradient as. */
function darkest(stops: GradientStop[]): string {
  return stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), stops[0]?.color ?? "#000000");
}

/** A short label in airy capitals. */
function spaced(layer: TextLayer): TextLayer {
  return { ...layer, style: { ...layer.style, letterSpacing: 0.12, uppercase: true } };
}

function hairline(id: string, at: Box, color: string, opacity: number): ShapeLayer {
  return { id, type: "shape", ...area(at), style: { fill: color, radius: 0, opacity } };
}

export function editorial(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const layout = LAYOUTS[ratio];
  const { colors } = look;
  const field = colors.background;
  const ink = readable(field, colors);
  // The brand colour carries the label when it reads on the field; otherwise the ink does.
  const labelColor = contrastRatio(colors.primary, field) >= MIN_TEXT_CONTRAST ? colors.primary : ink;
  const hasPhoto = !isEmpty(content.photo);

  // The arch runs from a pale wash of the brand colour at the top down to the
  // colour itself, like light falling through a window.
  const archStops: GradientStop[] = [
    { at: 0, color: mix(colors.primary, field, 0.62) },
    { at: 0.55, color: mix(colors.primary, field, 0.28) },
    { at: 1, color: colors.primary },
  ];
  const frame: ImageLayer | ShapeLayer = hasPhoto
    ? { id: "photo", type: "image", slot: "photo", ...area(layout.frame), assetId: content.photo, style: { fit: "cover", focus: { x: 0.5, y: 0.5 }, radius: 0.5 } }
    : {
        id: "photo",
        type: "shape",
        slot: "photo",
        ...area(layout.frame),
        style: { fill: darkest(archStops), radius: 0.5, opacity: 1, kind: "rect", gradient: { type: "linear", angle: 90, stops: archStops } },
      };
  const sunColor = mix(field, colors.primary, 0.08);
  const sun: ShapeLayer | null = hasPhoto
    ? null
    : {
        id: "photo-sun",
        type: "shape",
        ...area(layout.sun),
        style: {
          fill: sunColor,
          radius: 0,
          opacity: 1,
          kind: "ellipse",
          gradient: {
            type: "radial",
            center: { x: 0.5, y: 0.5 },
            radius: 0.5,
            stops: [
              { at: 0, color: sunColor },
              { at: 0.72, color: sunColor, opacity: 0.92 },
              { at: 1, color: sunColor, opacity: 0 },
            ],
          },
        },
      };
  const blobColor = mix(field, colors.primary, 0.07);
  const badgeText = isEmpty(content.badge) ? null : content.badge;
  const ctaText = isEmpty(content.cta) ? null : content.cta;

  return {
    background: field,
    layers: [
      { id: "blob", type: "shape", ...area(layout.blob), style: { fill: blobColor, radius: 0, opacity: 1, kind: "blob", seed: 7 } },
      frame,
      sun,
      { id: "ring", type: "shape", ...area(layout.ring), style: { fill: ink, radius: 0, opacity: 0.35, kind: "ring", depth: 0.025 } },
      logo(layout.logo, layout.logoAlign, look),
      hairline("top-rule", layout.topRule, ink, 0.45),
      badgeText
        ? spaced(
            textLayer("badge", "badge", layout.badge, badgeText, {
              font: look.fonts.body,
              weight: 700,
              color: labelColor,
              lineHeight: 1.2,
              maxLines: layout.badgeLines,
            }),
          )
        : null,
      // Set tight, as a magazine sets its display type.
      headline(layout.headline, content.headline, look, ink, { lineHeight: 1.02, maxLines: layout.headlineLines }),
      hairline("bottom-rule", layout.bottomRule, ink, 0.45),
      copy("subhead", layout.subhead, content.subhead, look, ink, { lineHeight: 1.4, maxLines: layout.subheadLines }),
      // The call to action is a link, not a button: the label and a short rule under it.
      ctaText
        ? textLayer("cta", "cta", layout.cta, ctaText, { font: look.fonts.body, weight: 700, color: ink, lineHeight: 1.2, maxLines: 1, verticalAlign: "bottom" })
        : null,
      ctaText ? hairline("cta-rule", layout.ctaRule, ink, 1) : null,
    ],
  };
}
