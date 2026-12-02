import "server-only";
import type { ServiceClient } from "@/lib/db/service";

/** How long an upload may stay unfinished before it is treated as abandoned. */
export const ABANDONED_AFTER_MS = 60 * 60 * 1000;

/**
 * Removes sources whose upload never finished (the browser closed, say), and
 * any partial file or keyframes, so they stop counting against the quota.
 */
export async function sweepAbandonedUploads(db: ServiceClient, now = Date.now()): Promise<number> {
  const cutoff = new Date(now - ABANDONED_AFTER_MS).toISOString();
  const { data, error } = await db
    .from("sources")
    .select("id, workspace_id, storage_path")
    .eq("status", "uploading")
    .lt("created_at", cutoff)
    .limit(50);
  if (error) throw new Error(`Could not look for abandoned uploads: ${error.message}`);

  for (const source of data) {
    if (source.storage_path) await db.storage.from("sources").remove([source.storage_path]);
    const folder = `${source.workspace_id}/${source.id}`;
    const frames = await db.storage.from("assets").list(folder);
    const paths = (frames.data ?? []).map((frame) => `${folder}/${frame.name}`);
    if (paths.length) await db.storage.from("assets").remove(paths);
    await db.from("sources").delete().eq("id", source.id).eq("status", "uploading");
  }
  return data.length;
}
