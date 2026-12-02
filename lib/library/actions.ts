"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { ACCEPTED_TYPES, isAcceptedMime, limits, maxUploadBytes } from "@/lib/config";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

const roleSchema = z.enum(["fact_source", "style_reference", "asset_only"]);

const prepareSchema = z.object({
  workspace: workspaceIdSchema,
  role: roleSchema,
  name: z.string().trim().min(1).max(300),
  mime: z.string(),
  size: z.number().int().positive(),
  /** Computed in the browser. Only used to spot a duplicate before uploading. */
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
});

export type PrepareResult =
  | { ok: true; sourceId: string; uploadUrl: string; frameUrls: string[] }
  | { ok: false; duplicateOf: string }
  | { ok: false; error: "type" | "size" | "quota" | "notAllowed" | "unexpected" };

export async function prepareUpload(input: z.input<typeof prepareSchema>): Promise<PrepareResult> {
  const parsed = prepareSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "unexpected" };
  const { workspace, role, name, mime, size, sha256 } = parsed.data;
  await requireUser(`/${workspace}/library`);

  if (!isAcceptedMime(mime)) return { ok: false, error: "type" };
  if (size > maxUploadBytes(ACCEPTED_TYPES[mime])) return { ok: false, error: "size" };

  const supabase = await createClient();
  const duplicate = await supabase
    .from("sources")
    .select("id")
    .eq("workspace_id", workspace)
    .eq("sha256", sha256)
    .neq("status", "failed")
    .maybeSingle();
  if (duplicate.data) return { ok: false, duplicateOf: duplicate.data.id };

  const used = await supabase.rpc("workspace_storage_bytes", { ws: workspace });
  if ((used.data ?? 0) + size > limits.workspaceStorageBytes) return { ok: false, error: "quota" };

  const created = await supabase.rpc("create_file_source", {
    ws: workspace,
    source_role: role,
    file_name: name,
    file_mime: mime,
    file_size: size,
  });
  if (created.error) {
    return { ok: false, error: databaseFailure(created.error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  const row = created.data[0];
  if (!row) return { ok: false, error: "unexpected" };

  const signed = await supabase.storage.from("sources").createSignedUploadUrl(row.storage_path);
  if (signed.error) return { ok: false, error: "unexpected" };

  // Videos get slots for the keyframes the browser captures.
  const frameUrls: string[] = [];
  if (ACCEPTED_TYPES[mime] === "video") {
    for (let i = 0; i < limits.ingest.keyframes; i++) {
      const frame = await supabase.storage
        .from("assets")
        .createSignedUploadUrl(`${workspace}/${row.source_id}/frame-${i}.webp`);
      if (frame.data) frameUrls.push(frame.data.signedUrl);
    }
  }
  return { ok: true, sourceId: row.source_id, uploadUrl: signed.data.signedUrl, frameUrls };
}

export async function finishUpload(workspace: string, sourceId: string): Promise<{ ok: boolean }> {
  if (!workspaceIdSchema.safeParse(workspace).success || !z.uuid().safeParse(sourceId).success) {
    return { ok: false };
  }
  await requireUser(`/${workspace}/library`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("finish_upload", { source: sourceId });
  if (error) return { ok: false };
  kickJobRunner();
  revalidatePath(`/${workspace}/library`);
  return { ok: true };
}

export interface FormResult {
  ok?: boolean;
  error?: "invalid" | "notAllowed" | "unexpected";
}

export async function addUrl(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = z
    .object({
      workspace: workspaceIdSchema,
      role: roleSchema,
      url: z.url({ protocol: /^https?$/ }).max(2048),
    })
    .safeParse({ workspace: formData.get("workspace"), role: formData.get("role"), url: formData.get("url") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library`);

  const supabase = await createClient();
  const { error } = await supabase.rpc("create_url_source", {
    ws: parsed.data.workspace,
    source_role: parsed.data.role,
    source_url: new URL(parsed.data.url).href,
  });
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/library`);
  return { ok: true };
}

const sourceForm = z.object({ workspace: workspaceIdSchema, source: z.uuid() });

export async function retrySource(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = sourceForm.safeParse({ workspace: formData.get("workspace"), source: formData.get("source") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library/${parsed.data.source}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("retry_source", { source: parsed.data.source });
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/library`, "layout");
  return { ok: true };
}

export async function deleteSource(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = sourceForm.safeParse({ workspace: formData.get("workspace"), source: formData.get("source") });
  if (!parsed.success) return { error: "invalid" };
  const { workspace, source } = parsed.data;
  await requireUser(`/${workspace}/library`);
  const supabase = await createClient();

  const row = await supabase.from("sources").select("storage_path").eq("id", source).maybeSingle();
  const assets = await supabase.from("assets").select("bucket, storage_path").eq("source_id", source);
  const removed = await supabase.from("sources").delete().eq("id", source).select("id");
  if (removed.error) return { error: "unexpected" };
  if (removed.data.length === 0) return { error: "notAllowed" };

  // The rows are gone; now the files. Failures here leave only orphaned files.
  const sourceFiles = [row.data?.storage_path].filter((path): path is string => Boolean(path));
  const assetFiles = (assets.data ?? []).filter((a) => a.bucket === "assets").map((a) => a.storage_path);
  if (sourceFiles.length) await supabase.storage.from("sources").remove(sourceFiles);
  if (assetFiles.length) await supabase.storage.from("assets").remove(assetFiles);

  revalidatePath(`/${workspace}/library`, "layout");
  return { ok: true };
}

const factEdit = z.object({
  workspace: workspaceIdSchema,
  fact: z.uuid(),
  subject: z.string().trim().min(1).max(300),
  value: z.string().trim().min(1).max(2000),
});

export async function editFact(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = factEdit.safeParse({
    workspace: formData.get("workspace"),
    fact: formData.get("fact"),
    subject: formData.get("subject"),
    value: formData.get("value"),
  });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library`);
  const supabase = await createClient();
  // Editing a value is also confirming it.
  const { data, error } = await supabase
    .from("facts")
    .update({ subject: parsed.data.subject, value_text: parsed.data.value, status: "confirmed" })
    .eq("id", parsed.data.fact)
    .select("id");
  if (error) return { error: "unexpected" };
  if (data.length === 0) return { error: "notAllowed" };
  revalidatePath(`/${parsed.data.workspace}/library`, "layout");
  return { ok: true };
}

export async function setFactStatus(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = z
    .object({ workspace: workspaceIdSchema, fact: z.uuid(), status: z.enum(["confirmed", "rejected", "extracted"]) })
    .safeParse({ workspace: formData.get("workspace"), fact: formData.get("fact"), status: formData.get("status") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library`);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("facts")
    .update({ status: parsed.data.status })
    .eq("id", parsed.data.fact)
    .select("id");
  if (error) return { error: "unexpected" };
  if (data.length === 0) return { error: "notAllowed" };
  revalidatePath(`/${parsed.data.workspace}/library`, "layout");
  return { ok: true };
}
