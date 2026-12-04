import { contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import { RATIOS, type GradientStop, type Layer, type Ratio, type ShapeLayer, type TextLayer, type TextStyle } from "@/lib/design/scene";
import { labelWidth } from "@/lib/design/designs/label-width";
import { WHITE, area, box, copy, disc, FULL, headline, isEmpty, logo, readable, text, textLayer, type Box, type Built, type TemplateContent, type TemplateLook, type TextBox } from "@/lib/design/template-kit";

/**
 * Sticker: a playful look for fun and interactive posts. A bright accent
 * field with two chunky blobs in opposite corners and a few tilted stickers (a
 * starburst carrying the offer, the button, a strip of tape on the polaroid). The headline sits on a solid band
 * in the primary, tilted a couple of degrees, so it always reads. Stickers
 * share one outline colour and a hard offset shadow, like a sheet of real
 * stickers. The photo is a tilted polaroid: a white card behind a rounded
 * photo. With no photo, the polaroid holds a gradient with a blob and dots.
 *
 * Every tilted shape and the text on it share a centre, so they turn as one
 * (the renderer turns each about its own box's centre).
 */

const BLACK = "#000000";

interface Layout {
  logo: Box;
  blobA: Box;
  blobB: Box;
  dots: Box;
  /** The polaroid's white card, and the photo inside it before tilting. */
  frame: Box;
  photo: Box;
  /** The headline's band; the headline box shares its centre. */
  band: Box;
  bandTilt: number;
  headline: TextBox;
  /** The starburst, square in pixels; its label is the middle 60%. */
  badge: Box;
  badgeSize: number;
  badgeMin: number;
  subhead: TextBox;
  /** The button at its narrowest; it grows with its label up to `ctaMax`. */
  cta: TextBox;
  ctaMax: number;
  /** A strip of tape holding the polaroid's top edge, centred on it. */
  tape: Box;
}

const FRAME_TILT = 5;
const BADGE_TILT = 10;
const CTA_TILT = 2;
const TAPE_TILT = -6;
/** The hard shadow's offset, as a fraction of the canvas width (and the same in pixels down). */
const SHADOW = 0.012;
const OUTLINE = 0.0035;

const round = (value: number) => Math.round(value * 1e5) / 1e5;
const aspect = (ratio: Ratio) => RATIOS[ratio].width / RATIOS[ratio].height;
/** A box that is square in pixels at this ratio. */
const square = (ratio: Ratio, x: number, y: number, width: number): Box => area(disc(ratio, x, y, width, 0, 0));

// The square and portrait pin the polaroid top right, the band across the
// middle and the copy under it; the banner sets the polaroid on the right of
// a text column; the story stacks polaroid, band and copy inside 10%..90%.
const LAYOUTS: Record<Ratio, Layout> = {
  "1:1": {
    logo: box(0.07, 0.07, 0.15, 0.05),
    blobA: box(0, 0, 0.42, 0.36),
    blobB: box(0.66, 0.66, 0.34, 0.34),
    dots: box(0.28, 0.07, 0.18, 0.14),
    frame: box(0.5, 0.06, 0.38, 0.42),
    photo: box(0.522, 0.082, 0.336, 0.31),
    band: box(0.05, 0.45, 0.68, 0.26),
    bandTilt: -2,
    headline: text(0.09, 0.485, 0.6, 0.19, 0.06, 0.04),
    badge: square("1:1", 0.7, 0.37, 0.24),
    badgeSize: 0.034,
    badgeMin: 0.024,
    subhead: text(0.07, 0.75, 0.56, 0.085, 0.03, 0.024),
    cta: text(0.07, 0.855, 0.25, 0.075, 0.028, 0.024),
    ctaMax: 0.42,
    tape: box(0.615, 0.032, 0.15, 0.055),
  },
  "4:5": {
    logo: box(0.07, 0.056, 0.16, 0.045),
    blobA: box(0, 0, 0.46, 0.3),
    blobB: box(0.62, 0.72, 0.38, 0.28),
    dots: box(0.27, 0.07, 0.18, 0.12),
    frame: box(0.5, 0.05, 0.42, 0.37),
    photo: box(0.522, 0.0676, 0.376, 0.29),
    band: box(0.05, 0.42, 0.7, 0.23),
    bandTilt: -2,
    headline: text(0.09, 0.445, 0.62, 0.18, 0.07, 0.04),
    badge: square("4:5", 0.71, 0.33, 0.25),
    badgeSize: 0.036,
    badgeMin: 0.024,
    subhead: text(0.07, 0.685, 0.6, 0.08, 0.032, 0.024),
    cta: text(0.07, 0.8, 0.26, 0.065, 0.03, 0.024),
    ctaMax: 0.42,
    tape: box(0.63, 0.027, 0.16, 0.045),
  },
  "1.91:1": {
    logo: box(0.05, 0.08, 0.09, 0.08),
    blobA: box(0, 0, 0.3, 0.42),
    blobB: box(0.8, 0.55, 0.2, 0.45),
    dots: box(0.2, 0.05, 0.18, 0.15),
    frame: box(0.66, 0.08, 0.25, 0.8),
    photo: box(0.674, 0.1067, 0.222, 0.63),
    band: box(0.04, 0.24, 0.6, 0.38),
    bandTilt: -2,
    headline: text(0.08, 0.28, 0.52, 0.3, 0.045, 0.034),
    badge: square("1.91:1", 0.6, 0.04, 0.14),
    badgeSize: 0.022,
    badgeMin: 0.02,
    subhead: text(0.05, 0.67, 0.45, 0.11, 0.021, 0.02),
    cta: text(0.05, 0.81, 0.15, 0.1, 0.02, 0.02),
    ctaMax: 0.34,
    tape: box(0.74, 0.03, 0.09, 0.1),
  },
  "9:16": {
    logo: box(0.08, 0.1, 0.2, 0.032),
    blobA: box(0, 0.03, 0.52, 0.26),
    blobB: box(0.5, 0.8, 0.5, 0.2),
    dots: box(0.08, 0.85, 0.28, 0.08),
    frame: box(0.3, 0.1, 0.6, 0.38),
    photo: box(0.33, 0.1169, 0.54, 0.3),
    band: box(0.05, 0.47, 0.86, 0.175),
    bandTilt: -3,
    headline: text(0.1, 0.49, 0.76, 0.135, 0.075, 0.045),
    badge: square("9:16", 0.06, 0.3, 0.3),
    badgeSize: 0.045,
    badgeMin: 0.026,
    subhead: text(0.08, 0.675, 0.78, 0.06, 0.036, 0.026),
    cta: text(0.08, 0.765, 0.4, 0.05, 0.036, 0.026),
    ctaMax: 0.6,
    tape: box(0.49, 0.085, 0.22, 0.03),
  },
};

function darkest(stops: GradientStop[]): string {
  return stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), stops[0]?.color ?? BLACK);
}

function deco(id: string, at: Box, style: Omit<ShapeLayer["style"], "radius" | "opacity"> & { radius?: number; opacity?: number }): ShapeLayer {
  return { id, type: "shape", ...area(at), style: { radius: 0, opacity: 1, ...style } };
}

function restyle(layer: TextLayer | null, extra: Partial<TextStyle>): TextLayer | null {
  return layer ? { ...layer, style: { ...layer.style, ...extra } } : null;
}

/** The same box moved down and right by the hard shadow's offset (equal in pixels both ways). */
function offset(ratio: Ratio, at: Box): Box {
  return box(round(at.x + SHADOW), round(at.y + SHADOW * aspect(ratio)), at.width, at.height);
}

/** The box's middle 60%: where a starburst's label keeps clear of its points. */
function middle(at: Box): Box {
  return box(round(at.x + at.width * 0.2), round(at.y + at.height * 0.2), round(at.width * 0.6), round(at.height * 0.6));
}

/**
 * `inner` moved so it stays put inside `pivot` when both are turned by
 * `degrees`: the renderer turns each box about its own centre, so the inner
 * box's centre is swung about the pivot's (in pixels, where turning is round).
 */
function swung(ratio: Ratio, inner: Box, pivot: Box, degrees: number): Box {
  const a = aspect(ratio);
  const radians = (degrees * Math.PI) / 180;
  const px = (pivot.x + pivot.width / 2) * a;
  const py = pivot.y + pivot.height / 2;
  const dx = (inner.x + inner.width / 2) * a - px;
  const dy = inner.y + inner.height / 2 - py;
  const cx = px + dx * Math.cos(radians) - dy * Math.sin(radians);
  const cy = py + dx * Math.sin(radians) + dy * Math.cos(radians);
  return box(round(cx / a - inner.width / 2), round(cy - inner.height / 2), inner.width, inner.height);
}

/** `color`, stepped lighter or darker until white or the kit's text colour reads on it at 4.5:1. */
function legibleTone(color: string, look: TemplateLook): string {
  let tone = color;
  for (let step = 0; step < 10; step += 1) {
    const ink = readable(tone, look.colors);
    if (contrastRatio(ink, tone) >= MIN_TEXT_CONTRAST) return tone;
    tone = mix(tone, ink === WHITE ? BLACK : WHITE, 0.1);
  }
  return tone;
}

/** `preferred` if it reads on `background`, otherwise whichever of white and the text colour reads best. */
function inkOn(preferred: string, background: string, look: TemplateLook): string {
  return contrastRatio(preferred, background) >= MIN_TEXT_CONTRAST ? preferred : readable(background, look.colors);
}

export function sticker(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = LAYOUTS[ratio];
  const { colors } = look;
  const field = legibleTone(colors.accent, look);
  const fieldInk = readable(field, colors);
  // The band is the primary, or the kit's text colour when the primary would melt into the field.
  const bandBase = contrastRatio(colors.primary, field) >= 1.6 ? colors.primary : colors.text;
  const band = legibleTone(bandBase, look);
  const bandInk = readable(band, colors);
  // One outline and one shadow colour for every sticker, as if cut from the same sheet.
  const line = mix(band, BLACK, 0.35);
  const outline = { color: line, width: OUTLINE };
  const stickerInk = inkOn(band, WHITE, look);

  // The wash moves away from the text colour, so it only ever adds contrast behind the copy.
  const washStops: GradientStop[] = [
    { at: 0, color: mix(field, fieldInk === WHITE ? BLACK : WHITE, 0.12) },
    { at: 1, color: field },
  ];

  const hasPhoto = !isEmpty(content.photo);
  const photoBox = swung(ratio, l.photo, l.frame, FRAME_TILT);
  const artStops: GradientStop[] = [
    { at: 0, color: mix(field, WHITE, 0.45) },
    { at: 1, color: mix(field, band, 0.55) },
  ];
  const photoLayers: Layer[] = hasPhoto
    ? [
        {
          id: "photo",
          type: "image",
          slot: "photo",
          ...photoBox,
          assetId: content.photo,
          style: { fit: "cover", focus: { x: 0.5, y: 0.5 }, radius: 0.03, rotation: FRAME_TILT },
        },
      ]
    : [
        {
          ...deco("photo", photoBox, { fill: darkest(artStops), radius: 0.03, rotation: FRAME_TILT, gradient: { type: "linear", angle: 120, stops: artStops } }),
          slot: "photo",
        },
        // A sun-like blob low in the frame and a scatter of dots above it, turned with the polaroid.
        deco("photo-art", swung(ratio, box(l.photo.x + l.photo.width * 0.3, l.photo.y + l.photo.height * 0.38, l.photo.width * 0.5, l.photo.height * 0.5), l.frame, FRAME_TILT), {
          kind: "blob",
          fill: field,
          seed: 21,
          rotation: FRAME_TILT,
        }),
        deco("photo-dots", swung(ratio, box(l.photo.x + l.photo.width * 0.08, l.photo.y + l.photo.height * 0.08, l.photo.width * 0.42, l.photo.height * 0.3), l.frame, FRAME_TILT), {
          kind: "dots",
          fill: WHITE,
          opacity: 0.6,
          spacing: ratio === "1.91:1" ? 0.018 : 0.03,
          rotation: FRAME_TILT,
        }),
      ];

  const hasHeadline = !isEmpty(content.headline);
  const hasBadge = !isEmpty(content.badge);
  const hasCta = !isEmpty(content.cta);
  // Half the button's height of padding at each end, in width fractions; the button grows with its label.
  const ctaPad = round((l.cta.height * 0.5) / aspect(ratio));
  const ctaBox: TextBox = { ...l.cta, width: hasCta ? labelWidth(content.cta, l.cta.size, 2 * ctaPad, l.cta.width, l.ctaMax) : l.cta.width };

  return {
    background: field,
    layers: [
      deco("wash", FULL, { fill: darkest(washStops), gradient: { type: "radial", center: { x: 0.85, y: 0.85 }, radius: 1, stops: washStops } }),
      deco("blob-a", l.blobA, { kind: "blob", fill: mix(field, WHITE, 0.3), seed: 4 }),
      deco("blob-b", l.blobB, { kind: "blob", fill: mix(field, band, 0.35), seed: 9 }),
      deco("dots", l.dots, { kind: "dots", fill: WHITE, opacity: 0.55, spacing: ratio === "1.91:1" ? 0.02 : 0.03 }),
      // The polaroid: a hard shadow, the white card, then the photo or its art.
      deco("photo-shadow", offset(ratio, l.frame), { fill: line, radius: 0.04, rotation: FRAME_TILT }),
      deco("photo-frame", l.frame, { fill: WHITE, radius: 0.04, rotation: FRAME_TILT }),
      ...photoLayers,
      deco("sticker-tab", l.tape, { fill: mix(field, WHITE, 0.6), opacity: 0.92, radius: 0.12, rotation: TAPE_TILT }),
      logo(l.logo, "left", look),
      hasHeadline ? deco("band-shadow", offset(ratio, l.band), { fill: line, radius: 0.06, rotation: l.bandTilt }) : null,
      hasHeadline ? deco("band", l.band, { fill: band, radius: 0.06, rotation: l.bandTilt }) : null,
      restyle(headline(l.headline, content.headline, look, bandInk, { lineHeight: 1.05, maxLines: 3 }), { rotation: l.bandTilt }),
      hasBadge ? deco("badge-shadow", offset(ratio, l.badge), { kind: "burst", fill: line, points: 16, depth: 0.8, rotation: BADGE_TILT }) : null,
      hasBadge ? deco("badge-shape", l.badge, { kind: "burst", fill: WHITE, points: 16, depth: 0.8, rotation: BADGE_TILT, stroke: outline }) : null,
      hasBadge
        ? restyle(
            textLayer("badge", "badge", { ...middle(l.badge), size: l.badgeSize, minSize: l.badgeMin }, content.badge ?? "", {
              font: look.fonts.heading,
              weight: 700,
              color: stickerInk,
              lineHeight: 1.05,
              align: "center",
              verticalAlign: "middle",
              maxLines: 3,
            }),
            { uppercase: true, letterSpacing: 0.06, rotation: BADGE_TILT },
          )
        : null,
      copy("subhead", l.subhead, content.subhead, look, fieldInk, { lineHeight: 1.3, maxLines: 2 }),
      hasCta ? deco("cta-shadow", offset(ratio, ctaBox), { fill: line, radius: 0.5, rotation: CTA_TILT }) : null,
      hasCta ? deco("cta-button", ctaBox, { fill: WHITE, radius: 0.5, rotation: CTA_TILT, stroke: outline }) : null,
      hasCta
        ? restyle(
            textLayer("cta", "cta", { ...ctaBox, x: round(ctaBox.x + ctaPad), width: round(ctaBox.width - 2 * ctaPad) }, content.cta, {
              font: look.fonts.body,
              weight: 700,
              color: stickerInk,
              lineHeight: 1.1,
              align: "center",
              verticalAlign: "middle",
              maxLines: 1,
            }),
            { rotation: CTA_TILT },
          )
        : null,
    ],
  };
}
