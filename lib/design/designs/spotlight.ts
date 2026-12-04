import { contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import { blendOver } from "@/lib/design/contrast";
import { RATIOS, type GradientStop, type Layer, type Ratio, type ShapeLayer } from "@/lib/design/scene";
import { labelWidth } from "@/lib/design/designs/label-width";
import { WHITE, area, box, copy, FULL, headline, isEmpty, logo, text, textLayer, type Box, type Built, type TemplateContent, type TemplateLook, type TextBox } from "@/lib/design/template-kit";

/**
 * Spotlight: a dark product-launch look. A deep shade of the primary carries
 * soft radial glows in the accent and secondary, a faint grid and a thin
 * orbit ring with a small satellite. The copy sits on a frosted glass card
 * (white at low opacity with a hairline edge) that overlaps the photo's
 * corner, so the two read as layered. The offer is a small glass pill with an
 * accent dot above the headline; the action is a small white pill.
 *
 * With a photo it sits as a rounded inset with the accent glow behind it.
 * Without one, the same frame holds a glossy orb lit from the top left.
 */

const BLACK = "#000000";

interface Glow {
  at: Box;
  /** Fractions of `at`; the accent glow is centred on the photo instead. */
  center: { x: number; y: number };
  radius: number;
}

interface Layout {
  logo: Box;
  /** Square in pixels. */
  photo: Box;
  /** Square in pixels and centred on the photo. */
  orbit: Box;
  glowAccent: Omit<Glow, "center">;
  glowSecondary: Glow;
  glowTint: Glow;
  grid: Box;
  gridSpacing: number;
  card: Box;
  /** The glass pill; size and minSize are its label's. */
  badge: TextBox;
  headline: TextBox;
  subhead: TextBox;
  /** The button at its narrowest; it grows with its label up to `ctaMax`. */
  cta: TextBox;
  ctaMax: number;
  /** How far the card's top edge drops when there is no badge, so its padding stays even. */
  lift: number;
}

const round = (value: number) => Math.round(value * 1e5) / 1e5;
const aspect = (ratio: Ratio) => RATIOS[ratio].width / RATIOS[ratio].height;

/** A box that is square in pixels at this ratio. */
function square(ratio: Ratio, x: number, y: number, width: number): Box {
  return box(x, y, width, round(width * aspect(ratio)));
}

// Square and portrait put the photo top right with the card overlapping its
// lower-left corner; the banner sets the card on the left and the photo on
// the right; the story stacks photo over card, with text inside 10%..90%.
const LAYOUTS: Record<Ratio, Layout> = {
  "1:1": {
    logo: box(0.07, 0.07, 0.15, 0.05),
    photo: square("1:1", 0.5, 0.07, 0.43),
    orbit: square("1:1", 0.445, 0.015, 0.54),
    glowAccent: { at: box(0.28, 0, 0.72, 0.66), radius: 0.62 },
    glowSecondary: { at: box(0, 0.4, 0.72, 0.6), center: { x: 0.18, y: 0.82 }, radius: 0.75 },
    glowTint: { at: box(0.6, 0.62, 0.4, 0.38), center: { x: 0.75, y: 0.7 }, radius: 0.65 },
    grid: box(0.05, 0.16, 0.34, 0.19),
    gridSpacing: 0.03,
    card: box(0.07, 0.4, 0.66, 0.53),
    badge: text(0.11, 0.44, 0.36, 0.055, 0.024, 0.024),
    headline: text(0.11, 0.52, 0.56, 0.21, 0.064, 0.04),
    subhead: text(0.11, 0.745, 0.52, 0.072, 0.026, 0.024),
    cta: text(0.11, 0.835, 0.2, 0.06, 0.024, 0.024),
    ctaMax: 0.42,
    lift: 0.08,
  },
  "4:5": {
    logo: box(0.07, 0.056, 0.16, 0.045),
    photo: square("4:5", 0.47, 0.06, 0.46),
    orbit: square("4:5", 0.42, 0.02, 0.56),
    glowAccent: { at: box(0.25, 0, 0.75, 0.56), radius: 0.6 },
    glowSecondary: { at: box(0, 0.45, 0.72, 0.55), center: { x: 0.18, y: 0.82 }, radius: 0.75 },
    glowTint: { at: box(0.6, 0.66, 0.4, 0.34), center: { x: 0.75, y: 0.7 }, radius: 0.65 },
    grid: box(0.05, 0.135, 0.34, 0.17),
    gridSpacing: 0.03,
    card: box(0.07, 0.36, 0.7, 0.525),
    badge: text(0.11, 0.395, 0.36, 0.048, 0.026, 0.024),
    headline: text(0.11, 0.465, 0.6, 0.2, 0.074, 0.04),
    subhead: text(0.11, 0.685, 0.56, 0.075, 0.03, 0.024),
    cta: text(0.11, 0.785, 0.24, 0.06, 0.028, 0.024),
    ctaMax: 0.42,
    lift: 0.07,
  },
  "1.91:1": {
    logo: box(0.05, 0.07, 0.09, 0.08),
    photo: square("1.91:1", 0.55, 0.175, 0.34),
    orbit: square("1.91:1", 0.51, 0.0988, 0.42),
    glowAccent: { at: box(0.38, 0, 0.62, 1), radius: 0.55 },
    glowSecondary: { at: box(0, 0.3, 0.5, 0.7), center: { x: 0.2, y: 0.85 }, radius: 0.8 },
    glowTint: { at: box(0.78, 0, 0.22, 0.45), center: { x: 0.7, y: 0.25 }, radius: 0.7 },
    grid: box(0.8, 0.55, 0.16, 0.38),
    gridSpacing: 0.02,
    card: box(0.05, 0.2, 0.54, 0.74),
    badge: text(0.08, 0.26, 0.3, 0.09, 0.02, 0.02),
    headline: text(0.08, 0.38, 0.46, 0.27, 0.042, 0.034),
    subhead: text(0.08, 0.67, 0.42, 0.105, 0.02, 0.02),
    cta: text(0.08, 0.8, 0.14, 0.085, 0.02, 0.02),
    ctaMax: 0.34,
    lift: 0.12,
  },
  "9:16": {
    logo: box(0.08, 0.1, 0.2, 0.032),
    photo: square("9:16", 0.24, 0.12, 0.68),
    orbit: square("9:16", 0.18, 0.08625, 0.8),
    glowAccent: { at: box(0.1, 0, 0.9, 0.62), radius: 0.6 },
    glowSecondary: { at: box(0, 0.55, 0.8, 0.45), center: { x: 0.2, y: 0.8 }, radius: 0.75 },
    glowTint: { at: box(0.55, 0.8, 0.45, 0.2), center: { x: 0.75, y: 0.6 }, radius: 0.7 },
    grid: box(0.05, 0.15, 0.28, 0.3),
    gridSpacing: 0.035,
    card: box(0.08, 0.47, 0.84, 0.42),
    badge: text(0.13, 0.5, 0.5, 0.038, 0.034, 0.026),
    headline: text(0.13, 0.56, 0.74, 0.16, 0.088, 0.045),
    subhead: text(0.13, 0.735, 0.7, 0.06, 0.038, 0.026),
    cta: text(0.13, 0.815, 0.36, 0.045, 0.034, 0.026),
    ctaMax: 0.6,
    lift: 0.06,
  },
};

/** The glass's white opacity, for the card and the offer pill alike. */
const GLASS = 0.12;
/** Where the satellite sits on the orbit, in degrees clockwise from the right. */
const SATELLITE_ANGLE = 160;

function darkest(stops: GradientStop[]): string {
  return stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), stops[0]?.color ?? BLACK);
}

function deco(id: string, at: Box, style: Omit<ShapeLayer["style"], "radius" | "opacity"> & { radius?: number; opacity?: number }): ShapeLayer {
  return { id, type: "shape", ...area(at), style: { radius: 0, opacity: 1, ...style } };
}

/** `under` seen through the offer pill on the card: the brightest the glass ever gets behind text. */
const throughGlass = (under: string) => blendOver(WHITE, GLASS, blendOver(WHITE, GLASS, under));

/**
 * The night field: a deep shade of the primary, deepened further for a pale
 * primary until white still reads well through both layers of glass.
 */
function fieldFor(primary: string): string {
  for (const t of [0.6, 0.7, 0.8, 0.9]) {
    const field = mix(primary, BLACK, t);
    if (contrastRatio(WHITE, throughGlass(field)) >= 6) return field;
  }
  return mix(primary, BLACK, 0.95);
}

/**
 * How strongly a glow may shine: as bright as it can while white text over
 * its centre, through the glass, still clears 4.5:1 with some room to spare
 * (the screen blend lifts a little more than the plain mix checks model).
 */
function glowStrength(color: string, field: string): number {
  for (let step = 12; step >= 2; step -= 1) {
    const opacity = step * 0.05;
    if (contrastRatio(WHITE, throughGlass(blendOver(color, opacity, field))) >= MIN_TEXT_CONTRAST + 0.5) return round(opacity);
  }
  return 0.1;
}

/**
 * A soft glow inside its box. A radial gradient cut off at an edge of its box
 * leaves a hard seam, so the glow's reach stops short of every box edge that
 * lies inside the canvas (edges on the canvas border are never seen).
 */
function glowLayer(ratio: Ratio, id: string, glow: Glow, color: string, field: string): ShapeLayer {
  const a = aspect(ratio);
  // In pixels with the height as 1 unit, where the gradient is round.
  const { x, y, width, height } = glow.at;
  const longest = Math.max(width * a, height);
  const cx = (x + glow.center.x * width) * a;
  const cy = y + glow.center.y * height;
  const edges = [x > 0 ? cx - x * a : Infinity, x + width < 1 ? (x + width) * a - cx : Infinity, y > 0 ? cy - y : Infinity, y + height < 1 ? y + height - cy : Infinity];
  const reach = Math.min(glow.radius * longest, ...edges);
  return deco(id, glow.at, {
    fill: color,
    opacity: glowStrength(color, field),
    blend: "screen",
    gradient: {
      type: "radial",
      center: glow.center,
      radius: round(reach / longest),
      stops: [
        { at: 0, color, opacity: 1 },
        { at: 0.45, color, opacity: 0.45 },
        { at: 1, color, opacity: 0 },
      ],
    },
  });
}

/** A small disc riding the orbit ring, at `SATELLITE_ANGLE`. */
function satellite(ratio: Ratio, orbit: Box, width: number): Box {
  const a = aspect(ratio);
  const radians = (SATELLITE_ANGLE * Math.PI) / 180;
  // Work in pixels (the width scaled by the aspect), where the ring is round.
  const cx = (orbit.x + orbit.width / 2) * a;
  const cy = orbit.y + orbit.height / 2;
  const r = (orbit.width * a) / 2;
  const d = width * a;
  return box(round((cx + r * Math.cos(radians) - d / 2) / a), round(cy + r * Math.sin(radians) - d / 2), width, round(d));
}

/** The offer as a glass pill: an accent dot, then the offer in small spaced capitals. */
function offerPill(ratio: Ratio, spec: TextBox, value: string | null, look: TemplateLook, ink: string): Layer[] {
  if (isEmpty(value)) return [];
  const a = aspect(ratio);
  // Padding of half the pill's height on the left, in width fractions.
  const pad = (spec.height * 0.5) / a;
  const dotHeight = spec.height * 0.26;
  const dotWidth = dotHeight / a;
  const dot = box(round(spec.x + pad), round(spec.y + (spec.height - dotHeight) / 2), round(dotWidth), round(dotHeight));
  const labelX = round(dot.x + dotWidth + pad * 0.6);
  const label: TextBox = { ...spec, x: labelX, width: round(spec.x + spec.width - pad * 0.8 - labelX) };
  const tag = textLayer("badge", "badge", label, value, { font: look.fonts.body, weight: 700, color: ink, lineHeight: 1.2, verticalAlign: "middle", maxLines: 1 });
  return [
    deco("badge-shape", spec, { fill: WHITE, opacity: GLASS, radius: 0.5, stroke: { color: WHITE, width: 0.0015 } }),
    deco("badge-dot", dot, { fill: look.colors.accent, kind: "ellipse" }),
    { ...tag, style: { ...tag.style, uppercase: true, letterSpacing: 0.12 } },
  ];
}

/** A small solid white pill, as wide as its label needs: the one bright object on the card. */
function pill(ratio: Ratio, spec: TextBox, max: number, value: string, look: TemplateLook, field: string): Layer[] {
  if (isEmpty(value)) return [];
  const label = contrastRatio(field, WHITE) >= MIN_TEXT_CONTRAST ? field : look.colors.text;
  // Half the pill's height of padding at each end, in width fractions.
  const pad = round((spec.height * 0.5) / aspect(ratio));
  const width = labelWidth(value, spec.size, 2 * pad, spec.width, max);
  return [
    deco("cta-button", { ...spec, width }, { fill: WHITE, radius: 0.5 }),
    textLayer("cta", "cta", { ...spec, x: round(spec.x + pad), width: round(width - 2 * pad) }, value, {
      font: look.fonts.body,
      weight: 700,
      color: label,
      lineHeight: 1.1,
      align: "center",
      verticalAlign: "middle",
      maxLines: 1,
    }),
  ];
}

export function spotlight(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = LAYOUTS[ratio];
  const { colors } = look;
  const field = fieldFor(colors.primary);
  const ink = WHITE;
  const backdrop: GradientStop[] = [
    { at: 0, color: field },
    { at: 1, color: mix(field, BLACK, 0.45) },
  ];
  const glows = [colors.secondary, mix(colors.primary, WHITE, 0.35), colors.accent];
  // The subhead steps back a little when that still reads on the brightest glow through the glass.
  const quiet = mix(WHITE, field, 0.22);
  const subColor = glows.every((glow) => contrastRatio(quiet, throughGlass(blendOver(glow, glowStrength(glow, field), field))) >= MIN_TEXT_CONTRAST) ? quiet : ink;

  const photoCentre = { x: l.photo.x + l.photo.width / 2, y: l.photo.y + l.photo.height / 2 };
  const glowAccent: Glow = {
    ...l.glowAccent,
    center: { x: round((photoCentre.x - l.glowAccent.at.x) / l.glowAccent.at.width), y: round((photoCentre.y - l.glowAccent.at.y) / l.glowAccent.at.height) },
  };

  const orbStops: GradientStop[] = [
    { at: 0, color: mix(colors.accent, WHITE, 0.55) },
    { at: 0.38, color: colors.accent },
    { at: 1, color: mix(colors.primary, BLACK, 0.35) },
  ];
  const art: Layer = isEmpty(content.photo)
    ? {
        ...deco("photo", l.photo, {
          kind: "ellipse",
          fill: darkest(orbStops),
          gradient: { type: "radial", center: { x: 0.34, y: 0.3 }, radius: 0.85, stops: orbStops },
        }),
        slot: "photo",
      }
    : { id: "photo", type: "image", slot: "photo", ...l.photo, assetId: content.photo, style: { fit: "cover", focus: { x: 0.5, y: 0.5 }, radius: 0.08 } };

  const hasBadge = !isEmpty(content.badge);
  const hasCopy = !isEmpty(content.headline) || !isEmpty(content.subhead) || !isEmpty(content.cta) || hasBadge;
  const card = hasBadge ? l.card : box(l.card.x, round(l.card.y + l.lift), l.card.width, round(l.card.height - l.lift));

  return {
    background: field,
    layers: [
      deco("field", FULL, { fill: darkest(backdrop), gradient: { type: "linear", angle: 120, stops: backdrop } }),
      // Fine and faint, and always clear of the card, so the glass stays clean.
      deco("grid", l.grid, { kind: "grid", fill: WHITE, opacity: 0.05, spacing: l.gridSpacing }),
      glowLayer(ratio, "glow-secondary", l.glowSecondary, glows[0] ?? colors.secondary, field),
      glowLayer(ratio, "glow-tint", l.glowTint, glows[1] ?? colors.primary, field),
      glowLayer(ratio, "glow-accent", glowAccent, glows[2] ?? colors.accent, field),
      deco("orbit", l.orbit, { kind: "ring", fill: WHITE, opacity: 0.22, depth: 0.008 }),
      deco("satellite", satellite(ratio, l.orbit, 0.026), { kind: "ellipse", fill: mix(colors.accent, WHITE, 0.4) }),
      art,
      // Frosted glass: a white sheen at low opacity with a hairline edge, over the photo's corner.
      hasCopy
        ? deco("card", card, {
            fill: WHITE,
            opacity: GLASS,
            radius: 0.08,
            stroke: { color: WHITE, width: 0.0015 },
            gradient: { type: "linear", angle: 135, stops: [{ at: 0, color: WHITE, opacity: 1 }, { at: 1, color: WHITE, opacity: 0.45 }] },
          })
        : null,
      logo(l.logo, "left", look),
      ...offerPill(ratio, l.badge, content.badge, look, ink),
      headline(l.headline, content.headline, look, ink, { lineHeight: 1.08, maxLines: 3 }),
      copy("subhead", l.subhead, content.subhead, look, subColor, { lineHeight: 1.35, maxLines: 2 }),
      ...pill(ratio, l.cta, l.ctaMax, content.cta, look, field),
    ],
  };
}
