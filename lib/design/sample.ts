import type { BrandColors, BrandFonts } from "@/lib/brand/defaults";
import { bestTextOn } from "@/lib/design/color";
import type { Layer, Ratio, Scene } from "@/lib/design/scene";

export interface SampleCopy {
  headline: string;
  subhead: string;
  cta: string;
}

type Box = { x: number; y: number; width: number; height: number };

interface SampleLayout {
  logo: Box;
  headline: Box & { size: number };
  subhead: Box & { size: number };
  cta: Box & { size: number };
  band: Box;
}

/** Where each part of the sample sits, per ratio. */
const LAYOUTS: Record<Ratio, SampleLayout> = {
  "1:1": {
    logo: { x: 0.07, y: 0.07, width: 0.24, height: 0.1 },
    headline: { x: 0.07, y: 0.24, width: 0.66, height: 0.3, size: 0.08 },
    subhead: { x: 0.07, y: 0.56, width: 0.64, height: 0.14, size: 0.038 },
    cta: { x: 0.07, y: 0.76, width: 0.34, height: 0.1, size: 0.038 },
    band: { x: 0.78, y: 0, width: 0.22, height: 1 },
  },
  "4:5": {
    logo: { x: 0.07, y: 0.06, width: 0.26, height: 0.08 },
    headline: { x: 0.07, y: 0.22, width: 0.68, height: 0.28, size: 0.085 },
    subhead: { x: 0.07, y: 0.52, width: 0.66, height: 0.14, size: 0.04 },
    cta: { x: 0.07, y: 0.74, width: 0.38, height: 0.08, size: 0.04 },
    band: { x: 0.8, y: 0, width: 0.2, height: 1 },
  },
  "1.91:1": {
    logo: { x: 0.05, y: 0.1, width: 0.16, height: 0.14 },
    headline: { x: 0.05, y: 0.32, width: 0.62, height: 0.3, size: 0.05 },
    subhead: { x: 0.05, y: 0.62, width: 0.56, height: 0.14, size: 0.024 },
    cta: { x: 0.05, y: 0.8, width: 0.2, height: 0.12, size: 0.022 },
    band: { x: 0.74, y: 0, width: 0.26, height: 1 },
  },
  "9:16": {
    logo: { x: 0.08, y: 0.06, width: 0.32, height: 0.06 },
    headline: { x: 0.08, y: 0.24, width: 0.84, height: 0.24, size: 0.11 },
    subhead: { x: 0.08, y: 0.5, width: 0.8, height: 0.12, size: 0.05 },
    cta: { x: 0.08, y: 0.68, width: 0.48, height: 0.065, size: 0.048 },
    band: { x: 0, y: 0.88, width: 1, height: 0.12 },
  },
};

/**
 * A sample post in the brand's colours and fonts, used to preview the kit.
 * The logo layer appears only when the kit has a logo.
 */
export function brandSampleScene(
  look: { colors: BrandColors; fonts: BrandFonts; hasLogo: boolean },
  copy: SampleCopy,
  ratio: Ratio = "1:1",
): Scene {
  const { colors, fonts } = look;
  const layout = LAYOUTS[ratio];
  const layers: Layer[] = [
    { id: "band", type: "shape", ...layout.band, style: { fill: colors.primary, radius: 0, opacity: 1 } },
  ];
  if (look.hasLogo) {
    layers.push({ id: "logo", type: "logo", slot: "logo", ...layout.logo, style: { fit: "contain", align: "left" } });
  }
  layers.push(
    {
      id: "headline",
      type: "text",
      slot: "headline",
      ...layout.headline,
      text: copy.headline,
      style: {
        font: fonts.heading,
        weight: 700,
        size: layout.headline.size,
        minSize: layout.headline.size * 0.6,
        color: colors.text,
        align: "left",
        verticalAlign: "top",
        lineHeight: 1.15,
      },
    },
    {
      id: "subhead",
      type: "text",
      slot: "subhead",
      ...layout.subhead,
      text: copy.subhead,
      style: {
        font: fonts.body,
        weight: 400,
        size: layout.subhead.size,
        minSize: layout.subhead.size * 0.7,
        color: colors.secondary,
        align: "left",
        verticalAlign: "top",
        lineHeight: 1.4,
      },
    },
    { id: "cta-button", type: "shape", ...ctaBox(layout.cta), style: { fill: colors.accent, radius: 0.5, opacity: 1 } },
    {
      id: "cta",
      type: "text",
      slot: "cta",
      ...ctaBox(layout.cta),
      text: copy.cta,
      style: {
        font: fonts.body,
        weight: 700,
        size: layout.cta.size,
        minSize: layout.cta.size * 0.7,
        // The CTA's text takes whichever of white and the brand's text colour
        // reads better on the accent.
        color: bestTextOn(colors.accent, ["#ffffff", colors.text]),
        align: "center",
        verticalAlign: "middle",
        lineHeight: 1,
      },
    },
  );
  return { ratio, background: colors.background, layers };
}

function ctaBox({ x, y, width, height }: Box): Box {
  return { x, y, width, height };
}
