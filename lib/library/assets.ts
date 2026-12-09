import "server-only";
import { z } from "zod";
import { limits, SIGNED_URL_SECONDS } from "@/lib/config";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";
import { assetDownloadName, opensInTab, passedChecks, withDownload } from "@/lib/library/preview";

type AssetKind = Database["public"]["Enums"]["asset_kind"];

export interface AssetItem {
  id: string;
  sourceId: string | null;
  bucket: string;
  kind: AssetKind;
  description: string | null;
  descriptionEdited: boolean;
  sourceTitle: string | null;
  sourceUrl: string | null;
  width: number | null;
  height: number | null;
  /** A short-lived link to the image; null for videos. */
  previewUrl: string | null;
  /** An uploaded image that could be the brand logo (not a video frame or page image). */
  canBeLogo: boolean;
  isLogo: boolean;
  /** Its file passed the safety checks, so it can be viewed large, opened and downloaded. */
  canOpen: boolean;
  /** The browser can show it in a tab of its own (not a QuickTime video). */
  opensInTab: boolean;
}

export interface AssetPage {
  assets: AssetItem[];
  total: number;
  page: number;
  pageCount: number;
}

/**
 * One page of the workspace's assets matching a plain-text query, newest
 * first: business images and images made by the app, plus, with `campaign`,
 * that campaign's own. Never another campaign's.
 */
export async function listAssets(
  workspace: string,
  {
    query = "",
    kind = null,
    page: requested = 1,
    campaign = null,
  }: { query?: string; kind?: AssetKind | null; page?: number; campaign?: string | null },
): Promise<AssetPage> {
  const supabase = await createClient();
  const filter = { ws: workspace, query, ...(kind ? { only_kind: kind } : {}), ...(campaign ? { for_campaign: campaign } : {}) };
  const counted = await supabase.rpc("count_assets", filter);
  if (counted.error) throw new Error(`Could not count assets: ${counted.error.message}`);
  const total = Number(counted.data ?? 0);
  const size = limits.library.assetPageSize;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(requested) || 1), pageCount);

  const [rows, kit] = await Promise.all([
    supabase.rpc("search_assets", { ...filter, page_size: size, page_offset: (page - 1) * size }),
    supabase.from("brand_kits").select("logo_source_id").eq("workspace_id", workspace).maybeSingle(),
  ]);
  if (rows.error) throw new Error(`Could not load assets: ${rows.error.message}`);
  const logo = kit.data?.logo_source_id ?? null;

  const previews = new Map<string, string>();
  for (const bucket of ["sources", "assets"] as const) {
    const paths = rows.data.filter((row) => row.bucket === bucket && row.kind !== "video").map((row) => row.storage_path);
    if (paths.length === 0) continue;
    const signed = await supabase.storage.from(bucket).createSignedUrls(paths, SIGNED_URL_SECONDS);
    for (const entry of signed.data ?? []) {
      if (entry.path && entry.signedUrl) previews.set(`${bucket}/${entry.path}`, entry.signedUrl);
    }
  }

  return {
    assets: rows.data.map((row) => {
      const uploadedImage = row.kind === "image" && row.bucket === "sources";
      return {
        id: row.id,
        sourceId: row.source_id as string | null,
        bucket: row.bucket,
        kind: row.kind,
        description: row.description as string | null,
        descriptionEdited: row.description_edited,
        sourceTitle: row.source_title as string | null,
        sourceUrl: row.source_url as string | null,
        width: row.width as number | null,
        height: row.height as number | null,
        previewUrl: previews.get(`${row.bucket}/${row.storage_path}`) ?? null,
        canBeLogo: uploadedImage && row.source_status === "ready",
        isLogo: uploadedImage && logo !== null && row.source_id === logo,
        canOpen: row.source_id !== null && passedChecks(row.source_status),
        opensInTab: opensInTab(row.mime),
      };
    }),
    total,
    page,
    pageCount,
  };
}

/**
 * A short-lived link to an image or video in the library, or null when there
 * is none to give: not the person's workspace, or its file has not passed the
 * safety checks. With `download`, the link saves it under a name taken from
 * its file instead of showing it.
 */
export async function assetFileLink(workspace: string, id: string, { download = false } = {}): Promise<string | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("assets")
    .select("bucket, storage_path, mime, source:sources(status, title)")
    .eq("workspace_id", workspace)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load the asset: ${error.message}`);
  if (!data?.source || !passedChecks(data.source.status)) return null;
  if (data.bucket !== "sources" && data.bucket !== "assets") return null;
  const signed = await supabase.storage.from(data.bucket).createSignedUrl(data.storage_path, SIGNED_URL_SECONDS);
  if (!signed.data?.signedUrl) return null;
  if (!download && opensInTab(data.mime)) return signed.data.signedUrl;
  const name = assetDownloadName({ bucket: data.bucket, storagePath: data.storage_path, mime: data.mime, sourceTitle: data.source.title });
  return withDownload(signed.data.signedUrl, name);
}
