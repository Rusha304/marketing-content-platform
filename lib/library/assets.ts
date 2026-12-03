import "server-only";
import { limits, SIGNED_URL_SECONDS } from "@/lib/config";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";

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
}

export interface AssetPage {
  assets: AssetItem[];
  total: number;
  page: number;
  pageCount: number;
}

/** One page of the workspace's assets matching a plain-text query, newest first. */
export async function listAssets(
  workspace: string,
  { query = "", kind = null, page: requested = 1 }: { query?: string; kind?: AssetKind | null; page?: number },
): Promise<AssetPage> {
  const supabase = await createClient();
  const filter = { ws: workspace, query, ...(kind ? { only_kind: kind } : {}) };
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
      };
    }),
    total,
    page,
    pageCount,
  };
}
