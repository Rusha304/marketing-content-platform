import { mix, relativeLuminance } from "@/lib/design/color";
import { RATIOS, type GradientStop, type Ratio, type ShapeLayer, type TextLayer, type TextStyle } from "@/lib/design/scene";
import {
  FULL,
  WHITE,
  area,
  box,
  button,
  copy,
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
 * Announcement: a type-led poster for news. The headline is the focal point,
 * set very large on a deepening brand gradient, with a short accent bar (and
 * the offer as a spaced-out label beside it, when there is one) leading into
 * it. A tonal disc ringed in accent sits in a corner or on an edge with its
 * centre off the canvas, so it reads as bleeding off; a soft glow and a small
 * dot grid add depth away from the copy. The action is a small pill and the
 * logo sits small in the opposite corner.
 *
 * Every box stays inside the canvas, so the bleed is drawn with a radial
 * gradient centred on the box's outer corner or edge: hard stops (two stops
 * at almost the same place) give the disc and the ring crisp edges.
 */

const BLACK = "#000000";

interface Layout {
  logo: Box;
  /** Square in pixels, flush with the canvas edge the art bleeds off. */
  art: Box;
  /** Where the disc's centre sits, as fractions of `art` (on its outer corner or edge). */
  center: { x: number; y: number };
  /** Radii as shares of the art box's side: the disc, the ring's inner and outer edge, and the glow. */
  orb: number;
  ring: [number, number];
  glow: number;
  rule: Box;
  label: TextBox;
  headline: TextBox;
  headlineLines: number;
  subhead: TextBox;
  cta: TextBox;
  dots: Box;
}

const LAYOUTS: Record<Ratio, Layout> = {
  // Square: the disc bleeds off the top-right corner; copy stacks bottom-left.
  "1:1": {
    logo: box(0.07, 0.07, 0.16, 0.06),
    art: box(0.44, 0, 0.56, 0.56),
    center: { x: 1, y: 0 },
    // Small enough that the ring passes clear of the label and the headline.
    orb: 0.48,
    ring: [0.55, 0.6],
    glow: 1,
    rule: box(0.07, 0.316, 0.05, 0.008),
    label: text(0.14, 0.3, 0.6, 0.04, 0.026, 0.024),
    headline: text(0.07, 0.36, 0.86, 0.34, 0.1, 0.044),
    headlineLines: 4,
    subhead: text(0.07, 0.72, 0.6, 0.1, 0.034, 0.024),
    cta: text(0.07, 0.85, 0.27, 0.08, 0.028, 0.024),
    dots: box(0.73, 0.75, 0.2, 0.18),
  },
  // Portrait: the same corner bleed, with more room for the headline below it.
  "4:5": {
    logo: box(0.07, 0.056, 0.16, 0.05),
    art: box(0.4, 0, 0.6, 0.48),
    center: { x: 1, y: 0 },
    orb: 0.58,
    ring: [0.7, 0.75],
    glow: 1,
    rule: box(0.07, 0.344, 0.05, 0.007),
    label: text(0.14, 0.33, 0.6, 0.035, 0.028, 0.024),
    headline: text(0.07, 0.385, 0.86, 0.29, 0.105, 0.044),
    headlineLines: 4,
    subhead: text(0.07, 0.695, 0.62, 0.09, 0.036, 0.024),
    cta: text(0.07, 0.855, 0.28, 0.065, 0.03, 0.024),
    dots: box(0.72, 0.78, 0.21, 0.16),
  },
  // Landscape: a half disc bleeds off the right edge; the copy is a column on the left.
  "1.91:1": {
    logo: box(0.05, 0.07, 0.1, 0.09),
    art: box(0.4764, 0, 0.5236, 1),
    center: { x: 1, y: 0.5 },
    orb: 0.6,
    ring: [0.72, 0.77],
    glow: 0.95,
    rule: box(0.05, 0.2135, 0.03, 0.013),
    label: text(0.095, 0.19, 0.45, 0.06, 0.02, 0.02),
    headline: text(0.05, 0.27, 0.53, 0.36, 0.052, 0.034),
    headlineLines: 5,
    subhead: text(0.05, 0.645, 0.53, 0.15, 0.022, 0.02),
    cta: text(0.05, 0.82, 0.16, 0.09, 0.02, 0.02),
    dots: box(0.8, 0.68, 0.15, 0.25),
  },
  // Story: the disc fills the top half from the right edge; the copy sits in
  // the lower half, clear of the bands stories draw their controls in.
  "9:16": {
    logo: box(0.08, 0.1, 0.22, 0.04),
    // Ends above the label, so the label's backdrop is the gradient, not the ring.
    art: box(0.2, 0, 0.8, 0.45),
    // Low enough that the disc and ring end inside the box's bottom edge.
    center: { x: 1, y: 0.42 },
    orb: 0.45,
    ring: [0.53, 0.57],
    glow: 0.58,
    rule: box(0.08, 0.465, 0.09, 0.005),
    label: text(0.2, 0.455, 0.6, 0.025, 0.036, 0.026),
    headline: text(0.08, 0.5, 0.84, 0.21, 0.115, 0.05),
    headlineLines: 5,
    subhead: text(0.08, 0.725, 0.76, 0.075, 0.042, 0.028),
    cta: text(0.08, 0.825, 0.38, 0.05, 0.038, 0.028),
    dots: box(0.64, 0.8, 0.28, 0.12),
  },
};

const SUBHEAD_LEADING = 1.3;

/** How many lines fit in `spec` at its smallest size, so long copy shrinks rather than being cut. */
function linesIn(spec: TextBox, lineHeight: number, ratio: Ratio): number {
  const aspect = RATIOS[ratio].width / RATIOS[ratio].height;
  return Math.max(1, Math.floor((spec.height + 1e-9) / (spec.minSize * lineHeight * aspect)));
}

/** The darkest stop, which contrast checks read as the shape's colour. */
function darkest(stops: GradientStop[]): string {
  return stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), stops[0]?.color ?? BLACK);
}

function deco(id: string, at: Box, style: Omit<ShapeLayer["style"], "radius" | "opacity"> & { opacity?: number }): ShapeLayer {
  return { id, type: "shape", ...area(at), style: { radius: 0, opacity: 1, ...style } };
}

/** A disc of `color` from the art box's anchor out to `to`, or a ring from `from` to `to`, with crisp edges. */
function hardStops(color: string, from: number, to: number): GradientStop[] {
  const edge = 0.004;
  return [
    { at: 0, color, opacity: from > 0 ? 0 : 1 },
    ...(from > 0 ? [{ at: from - edge, color, opacity: 0 }, { at: from, color, opacity: 1 }] : []),
    { at: to, color, opacity: 1 },
    { at: Math.min(1, to + edge), color, opacity: 0 },
    { at: 1, color, opacity: 0 },
  ];
}

function restyle(layer: TextLayer | null, extra: Partial<TextStyle>): TextLayer | null {
  return layer ? { ...layer, style: { ...layer.style, ...extra } } : null;
}

export function announcement(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = LAYOUTS[ratio];
  const { colors } = look;
  const ink = readable(colors.primary, colors);
  // Shade away from the ink, so the deeper end of the gradient reads even better.
  const shade = ink === WHITE ? BLACK : WHITE;
  const deep = mix(colors.primary, shade, 0.38);
  const backdrop: GradientStop[] = [
    { at: 0, color: colors.primary },
    { at: 1, color: deep },
  ];
  // The disc is a step towards the ink: present, but quieter than the type.
  const orb = mix(colors.primary, ink, 0.12);
  const glow = mix(colors.primary, colors.accent, 0.45);
  const radial = (radius: number) => ({ type: "radial" as const, center: l.center, radius });

  return {
    background: colors.primary,
    layers: [
      deco("background", FULL, {
        fill: darkest(backdrop),
        gradient: { type: "linear", angle: 115, stops: backdrop },
      }),
      deco("glow", l.art, {
        fill: glow,
        gradient: { ...radial(l.glow), stops: [{ at: 0, color: glow, opacity: 0.55 }, { at: 1, color: glow, opacity: 0 }] },
      }),
      deco("orb", l.art, { fill: orb, gradient: { ...radial(1), stops: hardStops(orb, 0, l.orb) } }),
      deco("ring", l.art, { fill: colors.accent, gradient: { ...radial(1), stops: hardStops(colors.accent, l.ring[0], l.ring[1]) } }),
      deco("dots", l.dots, { kind: "dots", fill: mix(colors.primary, ink, 0.4), opacity: 0.55, spacing: ratio === "1.91:1" ? 0.016 : 0.028 }),
      logo(l.logo, "left", look),
      isEmpty(content.headline) && isEmpty(content.badge) ? null : deco("rule", l.rule, { fill: colors.accent }),
      // The offer, when there is one, is the eyebrow: small, spaced capitals in the ink.
      isEmpty(content.badge)
        ? null
        : restyle(
            textLayer("badge", "badge", l.label, content.badge, {
              font: look.fonts.body,
              weight: 700,
              color: ink,
              lineHeight: 1.2,
              verticalAlign: "middle",
              maxLines: 1,
            }),
            { uppercase: true, letterSpacing: 0.12 },
          ),
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.08, maxLines: l.headlineLines }),
      copy("subhead", l.subhead, content.subhead, look, ink, { lineHeight: SUBHEAD_LEADING, maxLines: linesIn(l.subhead, SUBHEAD_LEADING, ratio) }),
      ...button(l.cta, content.cta, look),
    ],
  };
}
