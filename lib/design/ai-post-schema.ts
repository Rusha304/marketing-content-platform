import { z } from "zod";
import { RATIO_KEYS } from "@/lib/design/scene";

/**
 * A finished post an image model made, kept editable (DesignDoc.aiPost).
 *
 * The art director's layout decides where each part goes; the image model
 * makes a scene without any words, logo or product for it (the plate), the
 * real product blended into it. What is stored is only that plate and the
 * geometry and colours of each part, per size. Never the
 * words: the scene draws the post's own words in those places when it is
 * built (lib/design/ai-post.ts), so another language, a rewrite or a
 * confirmed price reaches the graphic as it does with any other design.
 */

const fraction = z.number().finite().min(0).max(1);

/** A box in fractions of the canvas, from its top left corner. */
export const AiBox = z
  .object({
    x: fraction,
    y: fraction,
    width: z.number().finite().min(0.01).max(1),
    height: z.number().finite().min(0.01).max(1),
  })
  .strict();
export type AiBox = z.infer<typeof AiBox>;

const HEX = z.string().regex(/^#[0-9a-f]{6}$/);

/** A line of words: where, in what colour, set how. */
export const AiText = z
  .object({
    box: AiBox,
    color: HEX,
    align: z.enum(["left", "center", "right"]),
    bold: z.boolean(),
    uppercase: z.boolean(),
    /** How many lines the image model set it on: the starting size follows from it. */
    lines: z.number().int().min(1).max(6),
    /** A soft panel behind the words, where the picture under them is too busy for any ink to read. */
    scrim: z.object({ fill: HEX, opacity: z.number().finite().min(0).max(1) }).strict().optional(),
  })
  .strict();
export type AiText = z.infer<typeof AiText>;

export const AI_SHAPES = ["pill", "rounded", "rect", "circle", "burst"] as const;
export type AiShapeKind = (typeof AI_SHAPES)[number];

/** A button or a badge: its shape and fill, and its label's colour. */
export const AiShape = z
  .object({
    box: AiBox,
    shape: z.enum(AI_SHAPES),
    fill: HEX,
    color: HEX,
    uppercase: z.boolean(),
  })
  .strict();
export type AiShape = z.infer<typeof AiShape>;

/** One size of the post: its plate (an asset) and where each part goes. */
export const AiFrame = z
  .object({
    plate: z.uuid(),
    headline: AiText,
    subline: AiText.optional(),
    button: AiShape.optional(),
    badge: AiShape.optional(),
    logo: AiBox.optional(),
    /**
     * Where the product stands, when the plate was cleaned of it: the post's
     * real photo (its cutout when it has one) is drawn there, whole, so the
     * product is exactly the business's own.
     */
    product: AiBox.optional(),
    /** A soft contact shadow drawn under the product, when the picture could not be made to hold it naturally. */
    shadow: AiBox.optional(),
  })
  .strict();
export type AiFrame = z.infer<typeof AiFrame>;

/** The most times the flow makes one post: its first design and one redesign. */
export const AI_POST_TRIES = 2;

export const AiPost = z
  .object({
    /** How many times the flow made this post: a redesign runs it once more, then the art director's layout is drawn. */
    tries: z.number().int().min(1).max(AI_POST_TRIES),
    frames: z.partialRecord(z.enum(RATIO_KEYS), AiFrame),
  })
  .strict();
export type AiPost = z.infer<typeof AiPost>;
