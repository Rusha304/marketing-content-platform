import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { limits } from "@/lib/config";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";

export type SourceRow = Pick<
  Database["public"]["Tables"]["sources"]["Row"],
  | "id"
  | "kind"
  | "role"
  | "title"
  | "mime"
  | "url"
  | "status"
  | "error_code"
  | "error_params"
  | "created_at"
  | "page_count"
  | "summary"
> & { factCount: number };

export const IN_PROGRESS = new Set(["uploading", "pending", "processing"]);

export interface SourcePage {
  sources: SourceRow[];
  total: number;
  /** The page shown, from 1; a page past the end shows the last one. */
  page: number;
  pageCount: number;
}

/** One page of the library, newest first. */
export async function listSources(workspace: string, requestedPage = 1): Promise<SourcePage> {
  const supabase = await createClient();
  const counted = await supabase
    .from("sources")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", workspace)
    .neq("status", "uploading");
  if (counted.error) throw new Error(`Could not count the library: ${counted.error.message}`);
  const total = counted.count ?? 0;
  const size = limits.library.pageSize;
  const pageCount = Math.max(1, Math.ceil(total / size));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);

  const { data, error } = await supabase
    .from("sources")
    .select("id, kind, role, title, mime, url, status, error_code, error_params, created_at, page_count, summary, facts(count)")
    .eq("workspace_id", workspace)
    .neq("status", "uploading")
    .order("created_at", { ascending: false })
    .order("id")
    .range((page - 1) * size, page * size - 1);
  if (error) throw new Error(`Could not load the library: ${error.message}`);
  return {
    sources: data.map(({ facts, ...row }) => ({ ...row, factCount: facts[0]?.count ?? 0 })),
    total,
    page,
    pageCount,
  };
}

/**
 * Whether the uploaded file itself can be opened. Only once its bytes have
 * passed the safety checks: ready, or read and waiting for an AI model. A
 * blocked file fails, and its bytes are deleted.
 */
export function canOpenFile(source: { kind: string; status: string }) {
  return source.kind === "file" && (source.status === "ready" || source.status === "needs_model");
}

/** How long a link to an uploaded file works. */
const FILE_LINK_SECONDS = 600;

/** Opened in the browser; anything else (Word, PowerPoint, QuickTime) is downloaded. */
const SHOWN_INLINE = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "video/mp4"]);

/**
 * A short-lived link to a source's uploaded file, or null when there is none
 * to give. Read with the person's own client, so the database's rules decide
 * whether they may see it.
 */
export async function sourceFileLink(workspace: string, id: string): Promise<string | null> {
  if (!z.uuid().safeParse(id).success) return null;
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sources")
    .select("kind, status, mime, title, storage_path")
    .eq("workspace_id", workspace)
    .eq("id", id)
    .maybeSingle();
  if (error) throw new Error(`Could not load the source: ${error.message}`);
  if (!data?.storage_path || !canOpenFile(data)) return null;
  const inline = data.mime !== null && SHOWN_INLINE.has(data.mime);
  const signed = await supabase.storage
    .from("sources")
    .createSignedUrl(data.storage_path, FILE_LINK_SECONDS, inline ? undefined : { download: data.title || true });
  return signed.data?.signedUrl ?? null;
}

export async function getSource(workspace: string, id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [source, facts, assets] = await Promise.all([
    supabase
      .from("sources")
      .select("id, kind, role, suggested_role, title, mime, url, status, error_code, error_params, created_at, page_count, summary, security")
      .eq("workspace_id", workspace)
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("facts")
      .select("id, subject, attribute, value_text, page, status, edited, confidence, check_status, second_verdict:checks->second->>verdict")
      .eq("source_id", id)
      .order("page", { ascending: true, nullsFirst: true })
      .order("created_at"),
    supabase
      .from("assets")
      .select("id, bucket, storage_path, kind, width, height, description")
      .eq("source_id", id)
      .order("created_at"),
  ]);
  // Text held back from the AI, for an owner to read before releasing it.
  const held = await supabase.from("source_chunks").select("ordinal, page, content, injection_score").eq("source_id", id).eq("quarantined", true).order("ordinal").limit(10);
  if (source.error || facts.error || assets.error || held.error) throw new Error("Could not load the source");
  if (!source.data) notFound();

  // Short-lived links so the browser can show the images.
  const previews = new Map<string, string>();
  for (const bucket of ["sources", "assets"] as const) {
    const paths = assets.data.filter((a) => a.bucket === bucket && a.kind === "image").map((a) => a.storage_path);
    if (paths.length === 0) continue;
    const signed = await supabase.storage.from(bucket).createSignedUrls(paths, 600);
    for (const entry of signed.data ?? []) {
      if (entry.path && entry.signedUrl) previews.set(`${bucket}/${entry.path}`, entry.signedUrl);
    }
  }

  return {
    source: source.data,
    quarantined: held.data,
    facts: facts.data,
    assets: assets.data.map((asset) => ({
      ...asset,
      previewUrl: previews.get(`${asset.bucket}/${asset.storage_path}`) ?? null,
    })),
  };
}
