import { z } from "zod";
import { COLOR_ROLES } from "@/lib/brand/defaults";
import { TEMPLATE_KEYS, type TemplateKey } from "@/lib/campaigns/model";
import { AiPost } from "@/lib/design/ai-post-schema";
import { ArtDirection } from "@/lib/design/art-schema";
import { Composition } from "@/lib/design/layout/schema";
import { RATIO_KEYS, type Ratio } from "@/lib/design/scene";

/**
 * What is stored for a post's graphic (`designs.scene`). The scene itself is
 * built when it is drawn, from the template, the post's copy, the brand kit
 * and this document, so a supplied detail, a rewrite or a new brand colour
 * reaches the graphic without anyone editing it. Only what a person changed
 * is kept: text typed into the graphic, a chosen photo, and per-frame edits.
 */

/** A colour from the brand palette, stored by role so a kit change carries through. */
export const COLOR_REFS = [...COLOR_ROLES, "white", "black"] as const;
export type ColorRef = (typeof COLOR_REFS)[number];

/** Text slots a person can type into, per slide. */
export const TEXT_SLOTS = ["headline", "subhead", "body", "cta", "badge"] as const;
export type TextSlot = (typeof TEXT_SLOTS)[number];

/** The key for a slide's slot in `DesignDoc.text`: "0:headline". */
export type TextKey = `${number}:${TextSlot}`;
/** The key for one slide at one ratio in `DesignDoc.frames`: "0:1:1". */
export type FrameKey = `${number}:${Ratio}`;

export const textKey = (slide: number, slot: TextSlot): TextKey => `${slide}:${slot}`;
export const frameKey = (slide: number, ratio: Ratio): FrameKey => `${slide}:${ratio}`;

const fraction = z.number().finite().min(-1).max(2);

/** A person's change to one layer in one frame. Unknown layer ids are ignored when drawing. */
export const LayerPatch = z
  .object({
    x: fraction.optional(),
    y: fraction.optional(),
    width: z.number().finite().min(0.01).max(2).optional(),
    height: z.number().finite().min(0.01).max(2).optional(),
    /** Text colour, or a shape's fill. */
    color: z.enum(COLOR_REFS).optional(),
    hidden: z.boolean().optional(),
  })
  .strict();
export type LayerPatch = z.infer<typeof LayerPatch>;

const LAYER_ID = z.string().regex(/^[a-z0-9-]{1,40}$/);

export const FrameEdits = z
  .object({
    layers: z.record(LAYER_ID, LayerPatch).default({}),
    /** Layer ids in drawing order (bottom first); ids not listed keep their template order above. */
    order: z.array(LAYER_ID).max(40).optional(),
  })
  .strict();
export type FrameEdits = z.infer<typeof FrameEdits>;

export const DESIGN_VERSION = 1;

export const DesignDoc = z
  .object({
    version: z.literal(DESIGN_VERSION),
    template: z.enum(TEMPLATE_KEYS),
    /**
     * The photo: absent follows the post's own (chosen when it was written),
     * an asset id replaces it, and null shows none.
     */
    photo: z.uuid().nullable().optional(),
    /** Text typed into the graphic, replacing the post's words for that slot. */
    text: z
      .record(z.string().regex(/^\d{1,2}:(headline|subhead|body|cta|badge)$/), z.string().max(500))
      .default({}),
    frames: z
      .record(z.string().regex(new RegExp(`^\\d{1,2}:(${RATIO_KEYS.map((r) => r.replace(".", "\\.")).join("|")})$`)), FrameEdits)
      .default({}),
    /**
     * The art director's choices for this post (colour mode, fonts, decoration,
     * logo spot...), applied on top of the template when the scene is built.
     * Absent on older documents, which draw exactly as the template does.
     */
    art: ArtDirection.optional(),
    /**
     * The layout the AI art director composed for this post. When set it is
     * drawn instead of the template, which stays as the fallback a person can
     * switch to in the editor.
     */
    layout: Composition.optional(),
    /**
     * How much larger than its standard size the logo is drawn (a person
     * asked for a bigger logo). Absent: the standard size, which is never
     * smaller than a readable minimum (lib/design/layout/rules.ts).
     */
    logoScale: z.number().finite().min(1).max(2).optional(),
    /**
     * A finished post an image model made (lib/design/ai-post-schema.ts):
     * per size, its picture without words and where the words, logo, button
     * and badge go. When set, a single image is drawn from it; the layout and
     * template stay as the fallback a person can switch to.
     */
    aiPost: AiPost.optional(),
  })
  .strict();
export type DesignDoc = z.infer<typeof DesignDoc>;

/** The most a stored document may hold; the database refuses larger ones too. */
export const MAX_DESIGN_BYTES = 64_000;

export function defaultDesign(template: TemplateKey): DesignDoc {
  return { version: DESIGN_VERSION, template, text: {}, frames: {} };
}

/** Reads a stored document, falling back to the default when it is missing or not understood. */
export function readDesign(stored: unknown, fallback: TemplateKey): DesignDoc {
  const parsed = DesignDoc.safeParse(stored);
  return parsed.success ? parsed.data : defaultDesign(fallback);
}
