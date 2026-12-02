import "server-only";
import { notFound } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/lib/db/server";
import type { Database } from "@/lib/db/types";

export type SourceRow = Pick<
  Database["public"]["Tables"]["sources"]["Row"],
  "id" | "kind" | "role" | "title" | "mime" | "url" | "status" | "error" | "created_at" | "page_count" | "summary"
> & { factCount: number };

export const IN_PROGRESS = new Set(["uploading", "pending", "processing"]);

export async function listSources(workspace: string): Promise<SourceRow[]> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("sources")
    .select("id, kind, role, title, mime, url, status, error, created_at, page_count, summary, facts(count)")
    .eq("workspace_id", workspace)
    .neq("status", "uploading")
    .order("created_at", { ascending: false })
    .limit(200);
  if (error) throw new Error(`Could not load the library: ${error.message}`);
  return data.map(({ facts, ...row }) => ({ ...row, factCount: facts[0]?.count ?? 0 }));
}

export async function getSource(workspace: string, id: string) {
  if (!z.uuid().safeParse(id).success) notFound();
  const supabase = await createClient();
  const [source, facts, assets] = await Promise.all([
    supabase
      .from("sources")
      .select("id, kind, role, title, mime, url, status, error, created_at, page_count, summary")
      .eq("workspace_id", workspace)
      .eq("id", id)
      .maybeSingle(),
    supabase
      .from("facts")
      .select("id, subject, attribute, value_text, page, status, edited, confidence")
      .eq("source_id", id)
      .order("page", { ascending: true, nullsFirst: true })
      .order("created_at"),
    supabase
      .from("assets")
      .select("id, bucket, storage_path, kind, width, height, description")
      .eq("source_id", id)
      .order("created_at"),
  ]);
  if (source.error || facts.error || assets.error) throw new Error("Could not load the source");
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
    facts: facts.data,
    assets: assets.data.map((asset) => ({
      ...asset,
      previewUrl: previews.get(`${asset.bucket}/${asset.storage_path}`) ?? null,
    })),
  };
}
