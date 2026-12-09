import type { Json } from "@/lib/db/types";

/**
 * What a design reads from its photos' tags: where each subject is, as the
 * AI read it, and the plain backdrop a studio shot was taken on (read when
 * its cutout was made). The campaign page (lib/design/queries.ts) and the
 * server's drawing (lib/jobs/handlers/draw.ts) both read them here, so they
 * place and back a photo alike.
 */
export interface PhotoTags {
  focus: Record<string, { x: number; y: number }>;
  backdrops: Record<string, string>;
}

export function readPhotoTags(rows: { id: string; tags: Json }[]): PhotoTags {
  const focus: Record<string, { x: number; y: number }> = {};
  const backdrops: Record<string, string> = {};
  for (const row of rows) {
    const tags = row.tags as { focus?: { x?: unknown; y?: unknown }; backdrop?: unknown } | null;
    const point = tags?.focus;
    if (point && typeof point.x === "number" && typeof point.y === "number") focus[row.id] = { x: point.x, y: point.y };
    if (typeof tags?.backdrop === "string" && /^#[0-9a-f]{6}$/i.test(tags.backdrop)) backdrops[row.id] = tags.backdrop;
  }
  return { focus, backdrops };
}
