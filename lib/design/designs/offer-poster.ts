import { contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import { RATIOS, type GradientStop, type Layer, type Ratio, type ShapeLayer, type TextLayer } from "@/lib/design/scene";
import { area, box, copy, FULL, headline, isEmpty, logo, readable, text, textLayer, WHITE, type Box, type Built, type TemplateContent, type TemplateLook, type TextBox } from "@/lib/design/template-kit";

/**
 * A typographic sale poster. The offer is the picture: set enormous and solid
 * on a strong field over a halo burst, with a panel of diagonal stripes kept
 * up in the corner so nothing busy sits behind the letters. (An outlined
 * echo of the offer used to sit above it; stroked Hangul shows the font's
 * overlapping contours, so it looked broken in Korean and was dropped.) The headline and subhead sit apart in a clean caption
 * column under a hairline, with a small chip for the call to action. With no
 * offer, the headline takes the offer's place as the big type.
 */

interface PosterLayout {
  stripes: Box;
  burst: Box;
  logo: Box;
  /** The offer, centred in the space the hero headline would take. */
  badge: TextBox;
  /** The headline when there is no offer and it becomes the big type. */
  hero: TextBox;
  heroLines: number;
  rule: Box;
  headline: TextBox;
  headlineLines: number;
  subhead: TextBox;
  subheadLines: number;
  /** The subhead when the headline has moved up into the hero's place. */
  subheadAlone: TextBox;
  chip: TextBox;
}

const round = (value: number) => Math.round(value * 1e5) / 1e5;
const aspect = (ratio: Ratio) => RATIOS[ratio].width / RATIOS[ratio].height;

/** A box that is square in pixels at this ratio. */
function square(ratio: Ratio, x: number, y: number, width: number): Box {
  return box(x, y, width, round(width * aspect(ratio)));
}

/** A hairline as thick as this many thousandths of the canvas width, running across. */
function across(ratio: Ratio, x: number, y: number, width: number): Box {
  return box(x, y, width, round(0.0018 * aspect(ratio)));
}

// Square and tall canvases stack the offer over the caption; the wide banner
// puts the offer on the left and the caption in a column on the right, split
// by an upright hairline. Stories keep text between 10% and 90% of the height.
const LAYOUTS: Record<Ratio, PosterLayout> = {
  "1:1": {
    stripes: box(0.6, 0, 0.4, 0.14),
    burst: square("1:1", 0.5, 0.2, 0.46),
    logo: box(0.07, 0.07, 0.16, 0.06),
    badge: text(0.07, 0.16, 0.86, 0.41, 0.2, 0.05),
    hero: text(0.07, 0.16, 0.86, 0.41, 0.11, 0.05),
    heroLines: 3,
    rule: across("1:1", 0.07, 0.62, 0.86),
    headline: text(0.07, 0.66, 0.5, 0.2, 0.052, 0.04),
    headlineLines: 3,
    subhead: text(0.62, 0.66, 0.31, 0.15, 0.024, 0.024),
    subheadLines: 4,
    subheadAlone: text(0.07, 0.66, 0.5, 0.17, 0.03, 0.024),
    chip: text(0.62, 0.845, 0.26, 0.075, 0.024, 0.024),
  },
  "4:5": {
    stripes: box(0.6, 0, 0.4, 0.12),
    burst: square("4:5", 0.48, 0.2, 0.48),
    logo: box(0.07, 0.056, 0.18, 0.048),
    badge: text(0.07, 0.14, 0.86, 0.37, 0.21, 0.05),
    hero: text(0.07, 0.14, 0.86, 0.37, 0.12, 0.05),
    heroLines: 3,
    rule: across("4:5", 0.07, 0.56, 0.86),
    headline: text(0.07, 0.59, 0.72, 0.17, 0.06, 0.04),
    headlineLines: 3,
    subhead: text(0.07, 0.775, 0.58, 0.085, 0.026, 0.024),
    subheadLines: 3,
    subheadAlone: text(0.07, 0.59, 0.72, 0.17, 0.032, 0.024),
    chip: text(0.67, 0.865, 0.26, 0.06, 0.026, 0.024),
  },
  "1.91:1": {
    stripes: box(0.36, 0, 0.27, 0.19),
    burst: square("1.91:1", 0.3, 0.3, 0.3),
    logo: box(0.05, 0.08, 0.11, 0.1),
    badge: text(0.05, 0.22, 0.56, 0.64, 0.15, 0.034),
    hero: text(0.05, 0.22, 0.56, 0.64, 0.07, 0.034),
    heroLines: 4,
    rule: box(0.635, 0.2, 0.0018, 0.72),
    headline: text(0.665, 0.2, 0.285, 0.34, 0.04, 0.034),
    headlineLines: 4,
    subhead: text(0.665, 0.57, 0.285, 0.16, 0.02, 0.02),
    subheadLines: 3,
    subheadAlone: text(0.665, 0.2, 0.285, 0.4, 0.024, 0.02),
    chip: text(0.665, 0.79, 0.17, 0.12, 0.02, 0.02),
  },
  "9:16": {
    stripes: box(0.55, 0, 0.45, 0.17),
    burst: square("9:16", 0.42, 0.2, 0.54),
    logo: box(0.08, 0.1, 0.22, 0.035),
    badge: text(0.08, 0.19, 0.84, 0.31, 0.22, 0.05),
    hero: text(0.08, 0.19, 0.84, 0.31, 0.13, 0.05),
    heroLines: 4,
    rule: across("9:16", 0.08, 0.56, 0.84),
    headline: text(0.08, 0.59, 0.84, 0.14, 0.075, 0.045),
    headlineLines: 3,
    subhead: text(0.08, 0.745, 0.72, 0.075, 0.032, 0.024),
    subheadLines: 3,
    subheadAlone: text(0.08, 0.59, 0.84, 0.14, 0.04, 0.024),
    chip: text(0.08, 0.835, 0.4, 0.055, 0.034, 0.024),
  },
};

/** The darkest stop's colour: what contrast checks read a gradient as. */
function darkest(stops: GradientStop[]): string {
  return stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), stops[0]?.color ?? "#000000");
}

/**
 * The accent makes the loudest field, so it wins when its text reads at
 * 4.5:1; otherwise the primary, and failing both whichever reads better.
 */
function pickField(look: TemplateLook): string {
  const { accent, primary } = look.colors;
  const score = (field: string) => contrastRatio(readable(field, look.colors), field);
  if (score(accent) >= MIN_TEXT_CONTRAST) return accent;
  if (score(primary) >= MIN_TEXT_CONTRAST) return primary;
  return score(accent) >= score(primary) ? accent : primary;
}

function display(spec: TextBox, value: string, look: TemplateLook, color: string): TextLayer {
  const layer = textLayer("badge", "badge", spec, value, { font: look.fonts.heading, weight: 700, color, lineHeight: 0.95, maxLines: 2, verticalAlign: "middle" });
  return { ...layer, style: { ...layer.style, uppercase: true } };
}

/** A small pill in the ink colour with the label in the field colour, like a sticker on the poster. */
function chip(spec: TextBox, value: string | null, look: TemplateLook, ink: string, field: string): Layer[] {
  if (isEmpty(value)) return [];
  const label = contrastRatio(field, ink) >= MIN_TEXT_CONTRAST ? field : readable(ink, look.colors);
  const inset = spec.width * 0.14;
  return [
    { id: "cta-button", type: "shape", ...area(spec), style: { fill: ink, radius: 0.5, opacity: 1 } },
    textLayer("cta", "cta", { ...spec, x: spec.x + inset, width: spec.width - 2 * inset }, value, {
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

export function offerPoster(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const layout = LAYOUTS[ratio];
  const field = pickField(look);
  const ink = readable(field, look.colors);
  // Every tint moves away from the ink (darker under white text, lighter
  // under dark text), so decoration only ever adds contrast behind the type.
  const away = ink === WHITE ? "#000000" : WHITE;
  const offer = isEmpty(content.badge) ? null : content.badge;

  const washStops: GradientStop[] = [
    { at: 0, color: field },
    { at: 1, color: mix(field, away, 0.24) },
  ];
  const wash: ShapeLayer = {
    id: "wash",
    type: "shape",
    ...area(FULL),
    style: { fill: darkest(washStops), radius: 0, opacity: 1, gradient: { type: "radial", center: { x: 0.25, y: 0.3 }, radius: 1, stops: washStops } },
  };
  const stripes: ShapeLayer = {
    id: "stripes",
    type: "shape",
    ...area(layout.stripes),
    style: { fill: mix(field, away, 0.3), radius: 0, opacity: 0.55, kind: "lines", rotation: 30, spacing: 0.026 },
  };
  const burst: ShapeLayer = {
    id: "burst",
    type: "shape",
    ...area(layout.burst),
    style: { fill: mix(field, away, 0.12), radius: 0, opacity: 1, kind: "burst", points: 18, depth: 0.82, rotation: 8 },
  };

  return {
    background: field,
    layers: [
      wash,
      stripes,
      burst,
      logo(layout.logo, "left", look),
      offer ? display(layout.badge, offer, look, ink) : null,
      offer
        ? headline(layout.headline, content.headline, look, ink, { lineHeight: 1.05, maxLines: layout.headlineLines })
        : headline(layout.hero, content.headline, look, ink, { lineHeight: 1, maxLines: layout.heroLines }),
      { id: "rule", type: "shape", ...area(layout.rule), style: { fill: ink, radius: 0, opacity: 0.6 } },
      copy("subhead", offer ? layout.subhead : layout.subheadAlone, content.subhead, look, ink, { lineHeight: 1.35, maxLines: layout.subheadLines }),
      ...chip(layout.chip, content.cta, look, ink, field),
    ],
  };
}
