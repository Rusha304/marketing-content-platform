import type { TemplateKey } from "@/lib/campaigns/model";
import { announcement } from "@/lib/design/designs/announcement";
import { carouselClosing, carouselContent, carouselCover } from "@/lib/design/designs/carousel";
import { editorial } from "@/lib/design/designs/editorial";
import { offerBadge } from "@/lib/design/designs/offer-badge";
import { offerPoster } from "@/lib/design/designs/offer-poster";
import { photoOverlay } from "@/lib/design/designs/photo-overlay";
import { quote } from "@/lib/design/designs/quote";
import { split } from "@/lib/design/designs/split";
import { spotlight } from "@/lib/design/designs/spotlight";
import { sticker } from "@/lib/design/designs/sticker";
import type { Layer, Ratio, Scene } from "@/lib/design/scene";
import type { Built, FrameKind, TemplateContent, TemplateLook } from "@/lib/design/template-kit";

export type { FrameKind, TemplateContent, TemplateLook } from "@/lib/design/template-kit";

/**
 * The built-in designs. Each lives in its own file under `lib/design/designs/`
 * and is laid out by hand for every ratio, so a wide banner and a tall story
 * are each composed for their shape rather than stretched. Text boxes keep a
 * 5% margin from the edges, never overlap, and can hold at least one line at
 * their starting size; fitting shrinks text towards `minSize` and then
 * truncates.
 */

type Design = (ratio: Ratio, look: TemplateLook, content: TemplateContent) => Built;

const SINGLE: Record<Exclude<TemplateKey, "carousel">, Design> = {
  "photo-overlay": photoOverlay,
  split,
  announcement,
  "offer-badge": offerBadge,
  quote,
  "offer-poster": offerPoster,
  editorial,
  spotlight,
  sticker,
};

const SLIDES: Record<Exclude<FrameKind, "single">, Design> = { cover: carouselCover, content: carouselContent, closing: carouselClosing };

/**
 * One frame of a design. A carousel's slides always use the carousel set,
 * the only design with more than one slide; a single image chosen as
 * "carousel" is drawn as an announcement.
 */
export function buildScene(template: TemplateKey, kind: FrameKind, ratio: Ratio, look: TemplateLook, content: TemplateContent): Scene {
  const design = kind === "single" ? SINGLE[template === "carousel" ? "announcement" : template] : SLIDES[kind];
  const built = design(ratio, look, content);
  return { ratio, background: built.background, layers: built.layers.filter((layer): layer is Layer => layer !== null) };
}
