import "server-only";
import { mostlyWords } from "@/lib/campaigns/photo-words";
import { limits } from "@/lib/config";
import type { ServiceClient } from "@/lib/db/service";
import type { Json } from "@/lib/db/types";
import { cutoutPng } from "@/lib/ingest/cutout";

/**
 * Makes and stores a photo's cutout (lib/ingest/cutout.ts): when an image is
 * read, and the first time a design picks a photo that was read before
 * cutouts existed. Never throws: a cutout is a nicety, and a photo without
 * one is drawn as it always was.
 */

/** What a cutout is worked out from: an image asset's row. */
interface AssetRow {
  id: string;
  workspace_id: string;
  source_id: string | null;
  bucket: string;
  storage_path: string;
  kind: string;
  description: string | null;
  tags: Json;
  cutout_path: string | null;
}

const COLUMNS = "id, workspace_id, source_id, bucket, storage_path, kind, description, tags, cutout_path";

type Tags = { role?: unknown; generated?: unknown; cutout?: unknown };
const tagsOf = (row: AssetRow): Tags => (row.tags && typeof row.tags === "object" && !Array.isArray(row.tags) ? (row.tags as Tags) : {});

/**
 * Whether an image may have a cutout at all, from what is stored with it:
 * never a logo (always drawn whole, as it is), a texture, a drawing or a
 * picture that is mostly words, and never an image the AI made.
 */
export function mayHaveCutout(row: Pick<AssetRow, "kind" | "description" | "tags">): boolean {
  if (row.kind !== "image") return false;
  const tags = (row.tags && typeof row.tags === "object" && !Array.isArray(row.tags) ? row.tags : {}) as Tags;
  if (tags.generated === true) return false;
  const role = typeof tags.role === "string" ? tags.role : null;
  if (role === "logo" || role === "texture" || role === "graphic") return false;
  return !mostlyWords({ role, description: row.description });
}

/** Where an asset's cutout is kept: beside its source's keyframes, so removing the source removes it. */
function cutoutPathFor(row: AssetRow): string {
  return row.source_id ? `${row.workspace_id}/${row.source_id}/cutout-${row.id}.png` : `${row.workspace_id}/cutouts/${row.id}.png`;
}

/** Records that the image was looked at and has no cutout, so it is not decoded again each time it is used. */
async function markNone(db: ServiceClient, row: AssetRow) {
  await db
    .from("assets")
    .update({ cutout_path: null, tags: { ...tagsOf(row), cutout: false } as NonNullable<Json> })
    .eq("id", row.id);
}

async function makeCutout(db: ServiceClient, row: AssetRow, given?: Uint8Array): Promise<string | null> {
  if (!mayHaveCutout(row)) {
    await markNone(db, row);
    return null;
  }
  let bytes = given;
  if (!bytes) {
    const file = await db.storage.from(row.bucket).download(row.storage_path);
    if (file.error || !file.data) return null;
    bytes = new Uint8Array(await file.data.arrayBuffer());
  }
  if (bytes.byteLength > limits.upload.imageBytes) return null;
  const cutout = await cutoutPng(bytes);
  if (!cutout || cutout.png.byteLength > limits.upload.imageBytes) {
    await markNone(db, row);
    return null;
  }
  const path = cutoutPathFor(row);
  const uploaded = await db.storage.from("assets").upload(path, cutout.png, { contentType: "image/png", upsert: true });
  if (uploaded.error) throw new Error(uploaded.error.message);
  // The backdrop's colour too: a layout that shows the whole photo fills its frame with it.
  const saved = await db
    .from("assets")
    .update({ cutout_path: path, tags: { ...tagsOf(row), backdrop: cutout.backdrop } as NonNullable<Json> })
    .eq("id", row.id);
  if (saved.error) throw new Error(saved.error.message);
  return path;
}

/**
 * The cutout of an image just read (extract's image path), from the bytes in
 * hand. Run after the description is saved, which decides whether it may
 * have one. Returns the cutout's path, or null.
 */
export async function cutoutOnIngest(db: ServiceClient, where: { bucket: string; path: string }, bytes: Uint8Array): Promise<string | null> {
  try {
    const { data } = await db.from("assets").select(COLUMNS).eq("bucket", where.bucket).eq("storage_path", where.path).maybeSingle();
    if (!data) return null;
    return await makeCutout(db, data as AssetRow, bytes);
  } catch (error) {
    console.error("Cutout skipped:", error instanceof Error ? error.message : error);
    return null;
  }
}

/**
 * The cutout of a photo a design picked, made now when the photo was read
 * before cutouts existed. An image already looked at is not decoded again.
 * Returns the cutout's path, or null.
 */
export async function ensureCutout(db: ServiceClient, workspace: string, asset: string | null): Promise<string | null> {
  if (!asset) return null;
  try {
    const { data } = await db.from("assets").select(COLUMNS).eq("workspace_id", workspace).eq("id", asset).maybeSingle();
    if (!data) return null;
    const row = data as AssetRow;
    if (row.cutout_path) return row.cutout_path;
    if (tagsOf(row).cutout === false) return null;
    return await makeCutout(db, row);
  } catch (error) {
    console.error("Cutout skipped:", error instanceof Error ? error.message : error);
    return null;
  }
}
