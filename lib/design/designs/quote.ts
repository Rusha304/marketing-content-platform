import { contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import type { GradientStop, Ratio, ShapeLayer } from "@/lib/design/scene";
import { FULL, QUOTE_MARK, box, headline, copy, isEmpty, logo, readable, shape, text, textLayer, type Align, type Box, type Built, type TemplateContent, type TemplateLook, type TextBox } from "@/lib/design/template-kit";

/**
 * The testimonial card: a white card lifted off a soft tint, with a brand
 * coloured card tilted behind it for depth. A large quote mark opens the
 * quote, the attribution sits under a short accent rule, and the call to
 * action is a quiet text link so the words stay the focal point.
 */

interface QuoteLayout {
  dots: Box;
  blob: Box;
  /** The tilted card behind, offset so its corner shows. */
  cardBack: Box;
  card: Box;
  mark: TextBox;
  headline: TextBox;
  headlineLines: number;
  rule: Box;
  subhead: TextBox;
  logo: Box;
  logoAlign: Align;
  cta: TextBox;
  ctaAlign: Align;
  /** A short accent dash under the end of the link, standing in for an underline. */
  ctaLine: Box;
}

// Font sizes are fractions of the width and heights of the height, so a line
// takes size × lineHeight × width/height of the canvas; each text box below
// holds its lines at the starting size.
const QUOTE: Record<Ratio, QuoteLayout> = {
  "1:1": {
    dots: box(0.72, 0.03, 0.22, 0.14),
    blob: box(0.58, 0.56, 0.42, 0.44),
    cardBack: box(0.12, 0.14, 0.82, 0.68),
    card: box(0.06, 0.08, 0.82, 0.68),
    mark: text(0.12, 0.12, 0.2, 0.16, 0.2, 0.12),
    headline: text(0.12, 0.29, 0.7, 0.3, 0.06, 0.04),
    headlineLines: 4,
    rule: box(0.12, 0.615, 0.05, 0.006),
    subhead: text(0.12, 0.635, 0.68, 0.1, 0.03, 0.024),
    logo: box(0.07, 0.85, 0.2, 0.08),
    logoAlign: "left",
    cta: text(0.6, 0.85, 0.33, 0.07, 0.03, 0.024),
    ctaAlign: "right",
    ctaLine: box(0.87, 0.925, 0.06, 0.005),
  },
  "4:5": {
    dots: box(0.7, 0.03, 0.25, 0.13),
    blob: box(0.54, 0.6, 0.46, 0.4),
    cardBack: box(0.12, 0.13, 0.82, 0.68),
    card: box(0.06, 0.08, 0.82, 0.68),
    mark: text(0.12, 0.11, 0.2, 0.13, 0.2, 0.12),
    headline: text(0.12, 0.25, 0.7, 0.31, 0.065, 0.042),
    headlineLines: 4,
    rule: box(0.12, 0.595, 0.05, 0.005),
    subhead: text(0.12, 0.615, 0.68, 0.1, 0.032, 0.024),
    logo: box(0.07, 0.86, 0.22, 0.07),
    logoAlign: "left",
    cta: text(0.58, 0.86, 0.35, 0.06, 0.032, 0.024),
    ctaAlign: "right",
    ctaLine: box(0.87, 0.925, 0.06, 0.004),
  },
  "1.91:1": {
    // The card takes the left two thirds; logo, pattern and link share the
    // right-hand column, so a short banner never stacks everything.
    dots: box(0.75, 0.3, 0.2, 0.3),
    blob: box(0.66, 0.44, 0.34, 0.56),
    cardBack: box(0.07, 0.13, 0.64, 0.8),
    card: box(0.04, 0.07, 0.64, 0.8),
    // The mark stands in its own column, to the left of the quote.
    mark: text(0.07, 0.13, 0.09, 0.2, 0.12, 0.07),
    headline: text(0.18, 0.14, 0.46, 0.48, 0.042, 0.034),
    headlineLines: 4,
    rule: box(0.18, 0.655, 0.04, 0.01),
    subhead: text(0.18, 0.68, 0.46, 0.14, 0.021, 0.02),
    logo: box(0.79, 0.08, 0.16, 0.12),
    logoAlign: "right",
    cta: text(0.72, 0.76, 0.23, 0.1, 0.022, 0.02),
    ctaAlign: "right",
    ctaLine: box(0.91, 0.88, 0.04, 0.008),
  },
  "9:16": {
    dots: box(0.64, 0.07, 0.3, 0.1),
    blob: box(0.42, 0.7, 0.58, 0.3),
    cardBack: box(0.12, 0.23, 0.84, 0.56),
    card: box(0.06, 0.19, 0.84, 0.56),
    mark: text(0.12, 0.22, 0.3, 0.11, 0.24, 0.14),
    headline: text(0.12, 0.34, 0.72, 0.27, 0.075, 0.045),
    headlineLines: 5,
    rule: box(0.12, 0.635, 0.06, 0.003),
    subhead: text(0.12, 0.65, 0.72, 0.075, 0.036, 0.026),
    logo: box(0.08, 0.1, 0.28, 0.045),
    logoAlign: "left",
    cta: text(0.5, 0.82, 0.42, 0.05, 0.038, 0.026),
    ctaAlign: "right",
    ctaLine: box(0.84, 0.875, 0.08, 0.0025),
  },
};

/** A shape with extra style (kind, gradient, rotation...) on top of the kit's plain rectangle. */
function art(id: string, at: Box, fill: string, style: Partial<ShapeLayer["style"]> = {}): ShapeLayer {
  const base = shape(id, at, fill);
  return { ...base, style: { ...base.style, ...style } };
}

/** The darkest stop, which the contrast check reads as the gradient's colour. */
function darkest(stops: GradientStop[]): string {
  return stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), stops[0]?.color ?? "#000000");
}

export function quote(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = QUOTE[ratio];
  const { colors } = look;
  const tint = mix(colors.background, colors.primary, 0.08);
  const blobFill = mix(colors.background, colors.accent, 0.16);
  const card = colors.background;
  const ink = readable(card, colors);
  // The link sits over the blob at the foot of every layout.
  const linkInk = readable(blobFill, colors);
  // A soft glow in the upper left, fading into the tint, so the field is not flat.
  const wash: GradientStop[] = [
    { at: 0, color: mix(colors.background, colors.accent, 0.06) },
    { at: 1, color: tint },
  ];
  // The mark is drawn as text, so it is held to the same 4.5:1 as the quote:
  // a pale accent (yellow on white) would read faintly and earn a scrim, so
  // the mark falls back to the primary, and failing that to the ink.
  const markInk = [colors.accent, colors.primary].find((color) => contrastRatio(color, card) >= MIN_TEXT_CONTRAST) ?? ink;
  const hasQuote = !isEmpty(content.headline);
  const hasAttribution = !isEmpty(content.subhead);
  const hasLink = !isEmpty(content.cta);
  return {
    background: tint,
    layers: [
      art("background", FULL, darkest(wash), { gradient: { type: "radial", center: { x: 0.15, y: 0.1 }, radius: 0.9, stops: wash } }),
      art("dots", l.dots, mix(tint, colors.primary, 0.3), { kind: "dots", spacing: ratio === "1.91:1" ? 0.022 : 0.03 }),
      art("blob", l.blob, blobFill, { kind: "blob", seed: 7 }),
      art("card-back", l.cardBack, colors.primary, { radius: 0.06, rotation: 3 }),
      art("card", l.card, card, { radius: 0.06 }),
      // The mark is its own layer, so typed quote text never has to carry it.
      hasQuote
        ? textLayer("quote-mark", null, l.mark, QUOTE_MARK, {
            font: look.fonts.heading,
            weight: 700,
            color: markInk,
            // Tight, because the glyph sits high in its line and the rest is air.
            lineHeight: 0.8,
            maxLines: 1,
          })
        : null,
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.2, maxLines: l.headlineLines }),
      hasAttribution ? art("attribution-rule", l.rule, colors.accent) : null,
      copy("subhead", l.subhead, content.subhead, look, ink, { weight: 700, maxLines: 2 }),
      logo(l.logo, l.logoAlign, look),
      hasLink
        ? textLayer("cta", "cta", l.cta, content.cta, {
            font: look.fonts.body,
            weight: 700,
            color: linkInk,
            lineHeight: 1.2,
            align: l.ctaAlign,
            verticalAlign: "middle",
            maxLines: 1,
          })
        : null,
      hasLink ? art("cta-line", l.ctaLine, colors.accent) : null,
    ],
  };
}
