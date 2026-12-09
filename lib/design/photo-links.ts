import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { SIGNED_URL_SECONDS } from "@/lib/config";
import type { Database } from "@/lib/db/types";
import { cutoutKey } from "@/lib/design/cutout-key";

/**
 * Short-lived links to the images a design draws: its photos and, beside
 * them, their cutouts (assets.cutout_path, lib/ingest/cutout.ts). Links are
 * signed by the caller's own client, so the storage rules decide what may be
 * read (a person's session: their workspaces' files only), and last 10
 * minutes, like every link to a stored file.
 */

type Client = SupabaseClient<Database>;

/** A link to an image, and whether it is the photo's cutout rather than the photo itself. */
export interface PhotoLink {
  url: string;
  cutout: boolean;
}

/** Each wanted image's links, by asset id: its own, and its cutout's when it has one. Ids from another workspace are left out. */
async function signAll(client: Client, workspace: string, ids: (string | null | undefined)[]) {
  const wanted = [...new Set(ids.filter((id): id is string => typeof id === "string"))];
  const found = new Map<string, { photo?: string; cutout?: string }>();
  if (wanted.length === 0) return found;
  const { data, error } = await client
    .from("assets")
    .select("id, bucket, storage_path, kind, cutout_path")
    .eq("workspace_id", workspace)
    .in("id", wanted);
  if (error) throw new Error(`Could not read assets: ${error.message}`);
  const images = data.filter((row) => row.kind !== "video");
  // Cutouts are always in the assets bucket, whichever bucket their photo is in.
  const files = [
    ...images.map((row) => ({ id: row.id, bucket: row.bucket, path: row.storage_path, cutout: false })),
    ...images.flatMap((row) => (row.cutout_path ? [{ id: row.id, bucket: "assets", path: row.cutout_path, cutout: true }] : [])),
  ];
  for (const bucket of ["sources", "assets"] as const) {
    const these = files.filter((file) => file.bucket === bucket);
    if (these.length === 0) continue;
    const signed = await client.storage.from(bucket).createSignedUrls(these.map((file) => file.path), SIGNED_URL_SECONDS);
    const byPath = new Map((signed.data ?? []).flatMap((entry) => (entry.signedUrl ? [[entry.path, entry.signedUrl] as const] : [])));
    for (const file of these) {
      const url = byPath.get(file.path);
      if (!url) continue;
      const entry = found.get(file.id) ?? {};
      entry[file.cutout ? "cutout" : "photo"] = url;
      found.set(file.id, entry);
    }
  }
  return found;
}

/**
 * One link per image, by asset id: its cutout when it has one (unless
 * `cutout` is false), else the image itself.
 */
export async function photoLinks(
  client: Client,
  workspace: string,
  ids: (string | null | undefined)[],
  options: { cutout?: boolean } = {},
): Promise<Record<string, PhotoLink>> {
  const preferCutout = options.cutout !== false;
  const links: Record<string, PhotoLink> = {};
  for (const [id, { photo, cutout }] of await signAll(client, workspace, ids)) {
    if (preferCutout && cutout) links[id] = { url: cutout, cutout: true };
    else if (photo) links[id] = { url: photo, cutout: false };
  }
  return links;
}

/** One image's link, preferring its cutout (see photoLinks), or null when it is not in the workspace. */
export async function photoLink(client: Client, workspace: string, id: string, options: { cutout?: boolean } = {}): Promise<PhotoLink | null> {
  return (await photoLinks(client, workspace, [id], options))[id] ?? null;
}

/**
 * The links a design's images are drawn from: each photo under its asset id,
 * exactly as before, and its cutout, when it has one, under cutoutKey(id).
 * A design draws the cutout only by asking for that key.
 */
export async function designImageLinks(client: Client, workspace: string, ids: (string | null | undefined)[]): Promise<Record<string, string>> {
  const links: Record<string, string> = {};
  for (const [id, { photo, cutout }] of await signAll(client, workspace, ids)) {
    if (photo) links[id] = photo;
    if (cutout) links[cutoutKey(id)] = cutout;
  }
  return links;
}
