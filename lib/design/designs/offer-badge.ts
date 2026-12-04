import { mix, relativeLuminance } from "@/lib/design/color";
import { RATIOS, type GradientStop, type Ratio, type ShapeLayer, type TextLayer, type TextStyle } from "@/lib/design/scene";
import {
  FULL,
  WHITE,
  area,
  box,
  button,
  copy,
  disc,
  headline,
  isEmpty,
  logo,
  readable,
  text,
  textLayer,
  type Align,
  type Box,
  type Built,
  type TemplateContent,
  type TemplateLook,
  type TextBox,
} from "@/lib/design/template-kit";

/**
 * Offer badge: the offer first. The badge text ("20% off") is set huge in the
 * heading font inside a tilted accent starburst with a drop shadow and a fine
 * stamp ring, over a tone-on-tone dot pattern and a soft glow; the headline
 * backs it up underneath and the subhead carries the detail ("until March
 * 31"). With no offer the sticker becomes a tilted accent tag and the
 * headline is the hero inside it, so the post still has its centrepiece.
 * The action is a small pill and the logo sits small in a corner.
 */

const BLACK = "#000000";

/** The sticker leans this far, and its text with it. */
const TILT = -8;
const TAG_TILT = -3;
/** How far the burst's text keeps in from the sticker's box, as a share of its width. */
const BURST_INSET = 0.18;

interface WithOffer {
  /** Square in pixels. */
  sticker: Box;
  /** The offer's starting and smallest size. */
  badgeSize: [number, number];
  headline: TextBox;
  subhead: TextBox;
  cta: TextBox;
  blob: Box;
}

interface WithoutOffer {
  tag: Box;
  /** Inside the tag. */
  headline: TextBox;
  headlineLines: number;
  subhead: TextBox;
  cta: TextBox;
  blob: Box;
}

interface Layout {
  logo: Box;
  logoAlign: Align;
  /** The drop shadow's offset, as fractions of the canvas (equal in pixels). */
  shadow: { x: number; y: number };
  headlineLines: number;
  offer: WithOffer;
  plain: WithoutOffer;
}

const LAYOUTS: Record<Ratio, Layout> = {
  // Square: the sticker top-right, the copy bottom-left, the logo bottom-right.
  "1:1": {
    logo: box(0.77, 0.87, 0.16, 0.06),
    logoAlign: "right",
    shadow: { x: 0.014, y: 0.014 },
    headlineLines: 4,
    offer: {
      sticker: disc("1:1", 0.51, 0.07, 0.42, 0, 0),
      badgeSize: [0.11, 0.04],
      headline: text(0.07, 0.53, 0.86, 0.2, 0.07, 0.042),
      subhead: text(0.07, 0.745, 0.62, 0.1, 0.03, 0.024),
      cta: text(0.07, 0.86, 0.26, 0.07, 0.028, 0.024),
      blob: box(0.22, 0.14, 0.4, 0.34),
    },
    plain: {
      tag: box(0.07, 0.13, 0.86, 0.48),
      headline: text(0.13, 0.18, 0.74, 0.38, 0.085, 0.042),
      headlineLines: 5,
      subhead: text(0.07, 0.68, 0.62, 0.1, 0.032, 0.024),
      cta: text(0.07, 0.86, 0.26, 0.07, 0.028, 0.024),
      blob: box(0.58, 0.05, 0.37, 0.3),
    },
  },
  "4:5": {
    logo: box(0.77, 0.862, 0.16, 0.05),
    logoAlign: "right",
    shadow: { x: 0.014, y: 0.0112 },
    headlineLines: 4,
    offer: {
      sticker: disc("4:5", 0.43, 0.056, 0.5, 0, 0),
      badgeSize: [0.12, 0.04],
      headline: text(0.07, 0.5, 0.86, 0.2, 0.075, 0.044),
      subhead: text(0.07, 0.715, 0.62, 0.095, 0.032, 0.024),
      cta: text(0.07, 0.855, 0.28, 0.065, 0.03, 0.024),
      blob: box(0.16, 0.12, 0.4, 0.32),
    },
    plain: {
      tag: box(0.07, 0.12, 0.86, 0.44),
      headline: text(0.13, 0.165, 0.74, 0.35, 0.09, 0.044),
      headlineLines: 5,
      subhead: text(0.07, 0.62, 0.62, 0.11, 0.034, 0.024),
      cta: text(0.07, 0.855, 0.28, 0.065, 0.03, 0.024),
      blob: box(0.58, 0.04, 0.37, 0.26),
    },
  },
  // Landscape: the sticker leads on the left, the copy is a column on the right.
  "1.91:1": {
    logo: box(0.8, 0.8, 0.15, 0.1),
    logoAlign: "right",
    shadow: { x: 0.01, y: 0.0191 },
    headlineLines: 6,
    offer: {
      sticker: disc("1.91:1", 0.06, 0.15, 0.34, 0, 0),
      badgeSize: [0.066, 0.03],
      headline: text(0.46, 0.1, 0.49, 0.42, 0.05, 0.034),
      subhead: text(0.46, 0.54, 0.49, 0.22, 0.022, 0.02),
      cta: text(0.46, 0.8, 0.16, 0.1, 0.02, 0.02),
      blob: box(0.24, 0.48, 0.2, 0.44),
    },
    plain: {
      tag: box(0.05, 0.12, 0.52, 0.76),
      headline: text(0.09, 0.2, 0.44, 0.6, 0.052, 0.034),
      headlineLines: 6,
      subhead: text(0.64, 0.3, 0.31, 0.3, 0.022, 0.02),
      cta: text(0.64, 0.66, 0.17, 0.1, 0.02, 0.02),
      blob: box(0.42, 0.04, 0.2, 0.3),
    },
  },
  // Story: a big sticker in the upper half, the copy below, clear of the
  // bands stories draw their controls in.
  "9:16": {
    logo: box(0.7, 0.84, 0.22, 0.04),
    logoAlign: "right",
    shadow: { x: 0.014, y: 0.0079 },
    headlineLines: 5,
    offer: {
      sticker: disc("9:16", 0.16, 0.12, 0.76, 0, 0),
      badgeSize: [0.17, 0.05],
      headline: text(0.08, 0.575, 0.84, 0.16, 0.085, 0.05),
      subhead: text(0.08, 0.75, 0.76, 0.07, 0.04, 0.028),
      cta: text(0.08, 0.835, 0.4, 0.05, 0.038, 0.028),
      blob: box(0.08, 0.2, 0.5, 0.26),
    },
    plain: {
      tag: box(0.08, 0.15, 0.84, 0.38),
      headline: text(0.14, 0.19, 0.72, 0.3, 0.1, 0.05),
      headlineLines: 6,
      subhead: text(0.08, 0.6, 0.76, 0.1, 0.042, 0.028),
      cta: text(0.08, 0.835, 0.4, 0.05, 0.038, 0.028),
      blob: box(0.5, 0.08, 0.42, 0.16),
    },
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

function deco(id: string, at: Box, style: Omit<ShapeLayer["style"], "radius" | "opacity"> & { radius?: number; opacity?: number }): ShapeLayer {
  return { id, type: "shape", ...area(at), style: { radius: 0, opacity: 1, ...style } };
}

function restyle(layer: TextLayer | null, extra: Partial<TextStyle>): TextLayer | null {
  return layer ? { ...layer, style: { ...layer.style, ...extra } } : null;
}

const shift = (at: Box, by: { x: number; y: number }): Box => ({ ...at, x: at.x + by.x, y: at.y + by.y });

/**
 * `at` grown evenly in pixels on every side, by up to `by` of its width but
 * never past the canvas, so a square stays square and centred.
 */
function grow(at: Box, by: number, ratio: Ratio): Box {
  const aspect = RATIOS[ratio].width / RATIOS[ratio].height;
  const room = Math.min(at.width * by, at.x, 1 - at.x - at.width, at.y / aspect, (1 - at.y - at.height) / aspect);
  const pad = Math.max(0, Math.floor(room * 1e4) / 1e4);
  return { x: at.x - pad, y: at.y - pad * aspect, width: at.width + 2 * pad, height: at.height + 2 * pad * aspect };
}

export function offerBadge(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = LAYOUTS[ratio];
  const { colors } = look;
  const ink = readable(colors.primary, colors);
  const onAccent = readable(colors.accent, colors);
  // Shade away from the ink, so everything behind the copy reads at least as well as the primary.
  const shade = ink === WHITE ? BLACK : WHITE;
  const deep = mix(colors.primary, shade, 0.3);
  const backdrop: GradientStop[] = [
    { at: 0, color: colors.primary },
    { at: 1, color: deep },
  ];
  const offer = content.badge;
  const hasHero = !isEmpty(offer) || !isEmpty(content.headline);
  const glow = mix(colors.primary, colors.accent, 0.5);

  const background = deco("background", FULL, { fill: darkest(backdrop), gradient: { type: "linear", angle: 160, stops: backdrop } });
  // Tone on tone: darker dots on a dark ground, lighter on a light one.
  const pattern = deco("pattern", FULL, { kind: "dots", fill: mix(colors.primary, shade, 0.5), opacity: 0.6, spacing: ratio === "1.91:1" ? 0.018 : 0.032 });
  const shadowFill = mix(colors.primary, BLACK, 0.45);

  if (!isEmpty(offer)) {
    const o = l.offer;
    const inset = o.sticker.width * BURST_INSET;
    const insetY = o.sticker.height * BURST_INSET;
    const inner: TextBox = {
      x: o.sticker.x + inset,
      y: o.sticker.y + insetY,
      width: o.sticker.width - 2 * inset,
      height: o.sticker.height - 2 * insetY,
      size: o.badgeSize[0],
      minSize: o.badgeSize[1],
    };
    const burst = { kind: "burst" as const, points: 22, depth: 0.86, rotation: TILT };
    const ringInset = o.sticker.width * 0.075;
    const ringInsetY = o.sticker.height * 0.075;
    return {
      background: colors.primary,
      layers: [
        background,
        pattern,
        deco("blob", o.blob, { kind: "blob", fill: mix(colors.primary, ink, 0.1), seed: 7 }),
        // A soft halo behind the sticker. The sticker is square, so the halo
        // fades out before the box's edge and never shows a cut.
        deco("glow", grow(o.sticker, 0.2, ratio), {
          fill: glow,
          gradient: { type: "radial", center: { x: 0.5, y: 0.5 }, radius: 0.5, stops: [{ at: 0.6, color: glow, opacity: 0.7 }, { at: 1, color: glow, opacity: 0 }] },
        }),
        deco("sticker-shadow", shift(o.sticker, l.shadow), { ...burst, fill: shadowFill, opacity: 0.45 }),
        deco("sticker", o.sticker, { ...burst, fill: colors.accent }),
        restyle(
          textLayer("badge", "badge", inner, offer, {
            font: look.fonts.heading,
            weight: 700,
            color: onAccent,
            lineHeight: 1.02,
            align: "center",
            verticalAlign: "middle",
            maxLines: 3,
          }),
          { uppercase: true, letterSpacing: 0.01, rotation: TILT },
        ),
        // A fine stamp ring just inside the points, drawn over the sticker but clear of its text.
        deco("sticker-ring", { x: o.sticker.x + ringInset, y: o.sticker.y + ringInsetY, width: o.sticker.width - 2 * ringInset, height: o.sticker.height - 2 * ringInsetY }, {
          kind: "ring",
          fill: onAccent,
          opacity: 0.45,
          depth: 0.025,
        }),
        headline(o.headline, content.headline, look, ink, { lineHeight: 1.08, maxLines: l.headlineLines }),
        copy("subhead", o.subhead, content.subhead, look, ink, { lineHeight: SUBHEAD_LEADING, maxLines: linesIn(o.subhead, SUBHEAD_LEADING, ratio) }),
        ...button(o.cta, content.cta, look),
        logo(l.logo, l.logoAlign, look),
      ],
    };
  }

  const p = l.plain;
  const tag = { radius: 0.12, rotation: TAG_TILT };
  return {
    background: colors.primary,
    layers: [
      background,
      pattern,
      deco("blob", p.blob, { kind: "blob", fill: mix(colors.primary, ink, 0.1), seed: 7 }),
      // No halo here: a round glow behind a wide tag would be cut flat by its box.
      hasHero ? deco("sticker-shadow", shift(p.tag, l.shadow), { ...tag, fill: shadowFill, opacity: 0.45 }) : null,
      hasHero ? deco("sticker", p.tag, { ...tag, fill: colors.accent }) : null,
      restyle(headline(p.headline, content.headline, look, onAccent, { lineHeight: 1.08, maxLines: p.headlineLines }), { rotation: TAG_TILT }),
      copy("subhead", p.subhead, content.subhead, look, ink, { lineHeight: SUBHEAD_LEADING, maxLines: linesIn(p.subhead, SUBHEAD_LEADING, ratio) }),
      ...button(p.cta, content.cta, look),
      logo(l.logo, l.logoAlign, look),
    ],
  };
}
