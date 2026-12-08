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

/**
 * How old a file must be before it can be treated as orphaned: older than any
 * upload token (two hours), so an upload still in flight is never removed.
 */
export const ORPHANED_AFTER = "3 hours";

/**
 * Removes stored files no row points to any more: files of deleted sources,
 * of abandoned uploads, or written again by a stale upload token after a
 * rejected file was removed.
 */
export async function sweepOrphanedFiles(db: ServiceClient, olderThan = ORPHANED_AFTER): Promise<number> {
  const { data, error } = await db.rpc("orphaned_files", { older_than: olderThan, max_rows: 200 });
  if (error) throw new Error(`Could not look for orphaned files: ${error.message}`);
  const byBucket = new Map<string, string[]>();
  for (const file of data) byBucket.set(file.bucket, [...(byBucket.get(file.bucket) ?? []), file.name]);
  for (const [bucket, names] of byBucket) {
    const removed = await db.storage.from(bucket).remove(names);
    if (removed.error) throw new Error(`Could not remove orphaned files: ${removed.error.message}`);
  }
  return data.length;
}

/** Removes preview images left behind by reviews that never ran. */
export async function sweepStalePreviews(db: ServiceClient, olderThan = "1 day"): Promise<number> {
  const { data, error } = await db.rpc("stale_previews", { older_than: olderThan, max_rows: 200 });
  if (error) throw new Error(`Could not look for old previews: ${error.message}`);
  const names = (data ?? []).map((row) => row.name);
  if (names.length) {
    const removed = await db.storage.from("previews").remove(names);
    if (removed.error) throw new Error(`Could not remove old previews: ${removed.error.message}`);
  }
  return names.length;
}

/**
 * Removes images the AI made (a campaign's backgrounds, a post's
 * illustration) once what they were made for is gone (the campaign, or for an
 * illustration its post) and nothing draws them: no post shows one as its
 * photo, no design draws one and no approved version froze one. They do not
 * count against the workspace's storage, so this is what keeps them from
 * piling up.
 */
export async function sweepUnusedBackgrounds(db: ServiceClient, olderThan = "1 day"): Promise<number> {
  const { data, error } = await db.rpc("unused_backgrounds", { older_than: olderThan, max_rows: 100 });
  if (error) throw new Error(`Could not look for unused backgrounds: ${error.message}`);
  const rows = data ?? [];
  if (rows.length === 0) return 0;
  const removed = await db.storage.from("assets").remove(rows.map((row) => row.storage_path));
  if (removed.error) throw new Error(`Could not remove unused backgrounds: ${removed.error.message}`);
  const deleted = await db.from("assets").delete().in("id", rows.map((row) => row.id));
  if (deleted.error) throw new Error(`Could not forget unused backgrounds: ${deleted.error.message}`);
  return rows.length;
}
