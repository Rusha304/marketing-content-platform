import { bestTextOn, contrastRatio, MIN_TEXT_CONTRAST, mix, relativeLuminance } from "@/lib/design/color";
import type { Gradient, Layer, Ratio, ShapeLayer } from "@/lib/design/scene";
import {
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
  type Align,
  type Box,
  type Built,
  type TemplateContent,
  type TemplateLook,
  type TextBox,
} from "@/lib/design/template-kit";

/**
 * Split: an editorial layout with the photo in a rounded frame on one side
 * (beside the copy when the canvas is wide, above it when tall) and the copy
 * on a soft tint of the brand colour. A thin accent rule leads into the
 * headline, a ring straddles the frame's edge and an offer is a tilted
 * starburst sticker over the frame's corner, so the two halves interlock
 * instead of sitting side by side. The action is a small outlined pill.
 *
 * Without a photo the frame becomes an art panel: a primary-to-accent
 * gradient with a soft blob, a ring and a dot grid kept inside the frame.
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
  photo: Box;
  /** Corner radius of the frame, as a share of its shorter side. */
  radius: number;
  logo: Box;
  logoAlign: Align;
  badge: TextBox;
  ring: Box;
  rule: Box;
  headline: TextBox;
  subhead: TextBox;
  cta: TextBox;
  /** Art inside the frame when there is no photo. */
  blob: Box;
  artRing: Box;
  dots: Box;
}

const LAYOUTS: Record<Ratio, Layout> = {
  // Square: a tall capsule on the left, copy in a column on the right.
  "1:1": {
    photo: box(0.05, 0.05, 0.42, 0.9),
    radius: 0.5,
    logo: box(0.73, 0.07, 0.2, 0.06),
    logoAlign: "right",
    badge: disc("1:1", 0.35, 0.07, 0.24, 0.028, 0.024),
    ring: disc("1:1", 0.39, 0.7, 0.17, 0, 0),
    rule: box(0.57, 0.36, 0.07, 0.006),
    headline: text(0.57, 0.385, 0.36, 0.26, 0.052, 0.04),
    subhead: text(0.57, 0.665, 0.36, 0.11, 0.026, 0.024),
    cta: text(0.57, 0.82, 0.28, 0.075, 0.026, 0.024),
    blob: disc("1:1", 0.1, 0.5, 0.32, 0, 0),
    artRing: disc("1:1", 0.12, 0.2, 0.26, 0, 0),
    dots: box(0.12, 0.13, 0.14, 0.12),
  },
  // Portrait: a wide rounded frame on top, copy below it on the left.
  "4:5": {
    photo: box(0.06, 0.048, 0.88, 0.5),
    radius: 0.14,
    logo: box(0.66, 0.875, 0.27, 0.05),
    logoAlign: "right",
    badge: disc("4:5", 0.68, 0.02, 0.25, 0.03, 0.024),
    ring: disc("4:5", 0.76, 0.49, 0.16, 0, 0),
    rule: box(0.07, 0.585, 0.08, 0.004),
    headline: text(0.07, 0.605, 0.66, 0.172, 0.066, 0.042),
    subhead: text(0.07, 0.785, 0.8, 0.07, 0.032, 0.024),
    cta: text(0.07, 0.87, 0.3, 0.06, 0.028, 0.024),
    blob: disc("4:5", 0.1, 0.22, 0.4, 0, 0),
    artRing: disc("4:5", 0.52, 0.1, 0.3, 0, 0),
    dots: box(0.12, 0.08, 0.22, 0.12),
  },
  // Wide: a capsule on the left third, copy on the right.
  "1.91:1": {
    photo: box(0.04, 0.07, 0.36, 0.86),
    radius: 0.5,
    logo: box(0.78, 0.08, 0.17, 0.1),
    logoAlign: "right",
    badge: disc("1.91:1", 0.3, 0.06, 0.16, 0.022, 0.02),
    ring: disc("1.91:1", 0.33, 0.66, 0.12, 0, 0),
    rule: box(0.5, 0.28, 0.045, 0.012),
    headline: text(0.5, 0.31, 0.45, 0.33, 0.042, 0.034),
    subhead: text(0.5, 0.66, 0.43, 0.11, 0.02, 0.02),
    cta: text(0.5, 0.8, 0.17, 0.12, 0.02, 0.02),
    blob: disc("1.91:1", 0.08, 0.36, 0.24, 0, 0),
    artRing: disc("1.91:1", 0.12, 0.2, 0.16, 0, 0),
    dots: box(0.2, 0.18, 0.1, 0.16),
  },
  // Tall: the frame takes the top half; the copy sits in the story-safe band.
  "9:16": {
    photo: box(0.06, 0.04, 0.88, 0.48),
    radius: 0.14,
    logo: box(0.62, 0.835, 0.3, 0.04),
    logoAlign: "right",
    badge: disc("9:16", 0.66, 0.07, 0.28, 0.034, 0.026),
    ring: disc("9:16", 0.74, 0.465, 0.2, 0, 0),
    rule: box(0.08, 0.56, 0.1, 0.003),
    headline: text(0.08, 0.575, 0.64, 0.16, 0.085, 0.05),
    subhead: text(0.08, 0.75, 0.84, 0.065, 0.04, 0.028),
    cta: text(0.08, 0.83, 0.4, 0.05, 0.036, 0.026),
    blob: disc("9:16", 0.1, 0.22, 0.5, 0, 0),
    artRing: disc("9:16", 0.5, 0.09, 0.36, 0, 0),
    dots: box(0.14, 0.08, 0.26, 0.1),
  },
};

function darkestStop(gradient: Gradient): string {
  return gradient.stops.reduce((dark, stop) => (relativeLuminance(stop.color) < relativeLuminance(dark) ? stop.color : dark), gradient.stops[0]?.color ?? BLACK);
}

function art(id: string, at: Box, style: Omit<ShapeLayer["style"], "fill" | "radius"> & { fill?: string; radius?: number }): ShapeLayer {
  const fill = style.fill ?? (style.gradient ? darkestStop(style.gradient) : BLACK);
  return { id, type: "shape", ...area(at), style: { radius: 0, ...style, fill } };
}

/** `preferred` if it reads on `background`, otherwise the plain text colour. */
function readsOn(preferred: string, background: string, fallback: string): string {
  return contrastRatio(preferred, background) >= MIN_TEXT_CONTRAST ? preferred : fallback;
}

/** The tilted starburst sticker; its label tilts with it. */
function sticker(spec: TextBox, value: string | null, look: TemplateLook): Layer[] {
  if (isEmpty(value)) return [];
  const fill = look.colors.accent;
  const tilt = 10;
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
    art("badge-shape", spec, { fill, opacity: 1, kind: "burst", points: 22, depth: 0.86, rotation: tilt }),
    { ...layer, style: { ...layer.style, uppercase: true, letterSpacing: 0.06, rotation: tilt } },
  ];
}

/**
 * An outlined pill: filled with the panel colour so the label is measured
 * against it, with a hairline in the text colour.
 */
function outlinedPill(spec: TextBox, value: string, look: TemplateLook, panel: string, ink: string): Layer[] {
  if (isEmpty(value)) return [];
  const inset = spec.width * 0.12;
  return [
    art("cta-button", spec, { fill: panel, opacity: 1, radius: 0.5, stroke: { color: ink, width: 0.0025 } }),
    textLayer("cta", "cta", { ...spec, x: spec.x + inset, width: spec.width - 2 * inset }, value, {
      font: look.fonts.body,
      weight: 700,
      color: ink,
      lineHeight: 1.1,
      align: "center",
      verticalAlign: "middle",
      maxLines: 1,
    }),
  ];
}

export function split(ratio: Ratio, look: TemplateLook, content: TemplateContent): Built {
  const l = LAYOUTS[ratio];
  const { colors } = look;
  // The panel is the page itself: a whisper of the primary over the kit's background.
  const panel = mix(colors.background, colors.primary, 0.07);
  const ink = legible(panel, colors);
  // The headline takes the brand colour when it reads, and plain ink when not.
  const heading = readsOn(colors.primary, panel, ink);
  const quiet = readsOn(mix(ink, panel, 0.2), panel, ink);
  const accentInk = readsOn(colors.accent, panel, ink);

  const darkPrimary = readable(colors.primary, colors) === WHITE;
  const deep = darkPrimary ? mix(colors.primary, BLACK, 0.3) : colors.primary;
  // The glow stays closer to primary than to accent, so the accent blob and ring stand off it.
  const glow = darkPrimary ? mix(colors.primary, colors.accent, 0.3) : mix(colors.primary, WHITE, 0.5);
  const onArt = legible(deep, colors);

  const frame = l.photo;
  const backdrop: (Layer | null)[] = isEmpty(content.photo)
    ? [
        {
          ...art("photo", frame, {
            opacity: 1,
            radius: l.radius,
            gradient: { type: "linear", angle: 70, stops: [{ at: 0, color: deep }, { at: 0.55, color: colors.primary }, { at: 1, color: glow }] },
          }),
          slot: "photo",
        },
        art("art-blob", l.blob, {
          opacity: 0.85,
          kind: "blob",
          seed: 11,
          gradient: { type: "radial", center: { x: 0.35, y: 0.3 }, radius: 0.75, stops: [{ at: 0, color: mix(colors.accent, WHITE, 0.25) }, { at: 1, color: colors.accent }] },
        }),
        art("art-ring", l.artRing, { fill: onArt, opacity: 0.4, kind: "ring", depth: 0.03 }),
        art("art-dots", l.dots, { fill: onArt, opacity: 0.3, kind: "dots", spacing: 0.024 }),
      ]
    : [
        {
          id: "photo",
          type: "image",
          slot: "photo",
          ...frame,
          assetId: content.photo,
          style: { fit: "cover", focus: { x: 0.5, y: 0.5 }, radius: l.radius },
        },
      ];

  return {
    background: panel,
    layers: [
      ...backdrop,
      // Crosses the frame's edge, tying the photo to the panel.
      art("seam-ring", l.ring, { fill: colors.accent, opacity: 1, kind: "ring", depth: 0.06 }),
      logo(l.logo, l.logoAlign, look),
      ...sticker(l.badge, content.badge, look),
      isEmpty(content.headline) ? null : art("rule", l.rule, { fill: accentInk, opacity: 1 }),
      headline(l.headline, content.headline, look, heading, { lineHeight: 1.08, maxLines: ratio === "1:1" ? 4 : 3 }),
      copy("subhead", l.subhead, content.subhead, look, quiet, { lineHeight: 1.35, maxLines: ratio === "1:1" ? 3 : 2 }),
      ...outlinedPill(l.cta, content.cta, look, panel, ink),
    ],
  };
}
