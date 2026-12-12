"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { multilineText } from "@/lib/brand/schema";
import { formText } from "@/lib/forms/text";
import { ACCEPTED_TYPES, isAcceptedMime, limits, maxUploadBytes } from "@/lib/config";
import { databaseFailure } from "@/lib/db/errors";
import { figuresOf } from "@/lib/facts/figures";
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
  /** Dropped in the new-campaign form: the file is that campaign's alone, never a business file. */
  forCampaign: z.boolean().optional(),
});

export type PrepareResult =
  | { ok: true; sourceId: string; uploadUrl: string; frameUrls: string[] }
  /** The same file is already a business file, or (in the new-campaign form) one of this person's waiting for the campaign. */
  | { ok: false; duplicateOf: string; duplicateScope: "business" | "pending" }
  | { ok: false; error: "type" | "size" | "quota" | "notAllowed" | "unexpected" };

export async function prepareUpload(input: z.input<typeof prepareSchema>): Promise<PrepareResult> {
  const parsed = prepareSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "unexpected" };
  const { workspace, role, name, mime, size, sha256, forCampaign } = parsed.data;
  const user = await requireUser(forCampaign ? `/${workspace}/campaigns/new` : `/${workspace}/library`);

  if (!isAcceptedMime(mime)) return { ok: false, error: "type" };
  if (size > maxUploadBytes(ACCEPTED_TYPES[mime])) return { ok: false, error: "size" };

  const supabase = await createClient();
  // A file is in a place once (see sources_one_per_hash_idx): the Library looks among the business
  // files; the form also among this person's own files waiting for the campaign. Another campaign's
  // copy, or a colleague's waiting one, is not this place's.
  const same = supabase.from("sources").select("id, pending_campaign").eq("workspace_id", workspace).eq("sha256", sha256).neq("status", "failed");
  // In the form, a business copy only counts when every campaign uses it: a ready fact source.
  const duplicate = await (forCampaign
    ? same.or(`and(business.eq.true,role.eq.fact_source,status.eq.ready),and(pending_campaign.eq.true,created_by.eq.${user.id})`)
    : same.eq("business", true))
    .order("pending_campaign", { ascending: false })
    .limit(1);
  const found = duplicate.data?.[0];
  if (found) return { ok: false, duplicateOf: found.id, duplicateScope: found.pending_campaign ? "pending" : "business" };

  const created = await supabase.rpc("create_file_source", {
    ws: workspace,
    source_role: role,
    file_name: name,
    file_mime: mime,
    file_size: size,
    for_campaign: forCampaign === true,
  });
  if (created.error) {
    // The database checks the quota while holding the workspace's lock.
    if (created.error.message.includes("quota_exceeded")) return { ok: false, error: "quota" };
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

/**
 * A file dropped in the new-campaign form, taken out again. Only the person's
 * own file still waiting for its campaign: never a business file, nor one a
 * campaign has taken since (another tab may have sent it).
 */
export async function removeCampaignFile(workspace: string, sourceId: string): Promise<{ ok: boolean }> {
  if (!workspaceIdSchema.safeParse(workspace).success || !z.uuid().safeParse(sourceId).success) return { ok: false };
  const user = await requireUser(`/${workspace}/campaigns/new`);
  const supabase = await createClient();
  const removed = await supabase
    .from("sources")
    .delete()
    .eq("workspace_id", workspace)
    .eq("id", sourceId)
    .eq("pending_campaign", true)
    .eq("created_by", user.id)
    .select("id");
  return { ok: !removed.error && removed.data.length > 0 };
}

export interface FormResult {
  ok?: boolean;
  error?: "invalid" | "notAllowed" | "brandLogo" | "unexpected";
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


/** A Library file that looks like a one-time offer stays a business file: the hint goes. */
export async function dismissOfferHint(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = sourceForm.safeParse({ workspace: formData.get("workspace"), source: formData.get("source") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("dismiss_offer_hint", { source: parsed.data.source });
  if (error) return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  revalidatePath(`/${parsed.data.workspace}/library`, "layout");
  return { ok: true };
}

export interface MoveResult {
  ok?: boolean;
  /** Where the file went, for the link in the toast. */
  campaign?: string;
  error?: "invalid" | "notAllowed" | "alreadyThere" | "unexpected";
}

/**
 * Moves a Library file that looks like a one-time offer to one campaign: it
 * becomes that campaign's own file, leaves the Library and the Facts page,
 * and no new campaign uses it.
 */
export async function moveSourceToCampaign(_previous: MoveResult, formData: FormData): Promise<MoveResult> {
  const parsed = sourceForm.extend({ campaign: z.uuid() }).safeParse({
    workspace: formData.get("workspace"),
    source: formData.get("source"),
    campaign: formData.get("campaign"),
  });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("move_source_to_campaign", { source: parsed.data.source, campaign: parsed.data.campaign });
  if (error) {
    if (error.message === "already_there") return { error: "alreadyThere" };
    if (error.code === "22023") return { error: "invalid" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/library`, "layout");
  revalidatePath(`/${parsed.data.workspace}/facts`);
  revalidatePath(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`, "layout");
  return { ok: true, campaign: parsed.data.campaign };
}

/** Applies the label the AI suggested: the source is read again under it. */
export async function relabelSource(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = sourceForm.extend({ role: roleSchema }).safeParse({
    workspace: formData.get("workspace"),
    source: formData.get("source"),
    role: formData.get("role"),
  });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library/${parsed.data.source}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("relabel_source", { source: parsed.data.source, new_role: parsed.data.role });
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

  // Only the rows are deleted here, which frees the quota at once. People
  // cannot delete stored files; the job runner removes files nothing points to.
  const removed = await supabase.from("sources").delete().eq("id", source).select("id");
  if (removed.error) return { error: "unexpected" };
  if (removed.data.length === 0) {
    // Only an owner may delete the brand logo; say so rather than "not allowed".
    const logo = await supabase.from("brand_kits").select("id").eq("logo_source_id", source).maybeSingle();
    return { error: logo.data ? "brandLogo" : "notAllowed" };
  }

  revalidatePath(`/${workspace}/library`, "layout");
  return { ok: true };
}

const factEdit = z.object({
  workspace: workspaceIdSchema,
  fact: z.uuid(),
  subject: formText().min(1).max(300),
  value: formText().min(1).max(2000),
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
  // Editing a value is also confirming it. A price, discount or date keeps
  // its figure in step with the words: "₩35,000" in place of "₩39,000" must
  // not leave 39000 behind for the writer.
  const current = await supabase.from("facts").select("attribute, value_text, currency, value_date").eq("id", parsed.data.fact).maybeSingle();
  if (current.error) return { error: "unexpected" };
  if (!current.data) return { error: "notAllowed" };
  const figures = current.data.value_text === parsed.data.value ? {} : figuresOf(current.data.attribute, parsed.data.value, current.data);
  const { data, error } = await supabase
    .from("facts")
    .update({ subject: parsed.data.subject, value_text: parsed.data.value, status: "confirmed", ...figures })
    .eq("id", parsed.data.fact)
    .select("id");
  if (error) return { error: "unexpected" };
  if (data.length === 0) return { error: "notAllowed" };
  factDecided(parsed.data.workspace);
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
  factDecided(parsed.data.workspace);
  return { ok: true };
}

/**
 * A person decided about a fact: conflicts between sources are worked out
 * again and posts waiting for it are checked again (queued by the database),
 * so the runner starts now rather than at the next tick.
 */
function factDecided(workspace: string) {
  kickJobRunner();
  revalidatePath(`/${workspace}/library`, "layout");
  revalidatePath(`/${workspace}/facts`);
}

const assetDescription = z.object({
  workspace: workspaceIdSchema,
  asset: z.uuid(),
  description: multilineText(1000),
});

/** Owners and editors can describe an asset; designs pick images by these descriptions. */
export async function updateAssetDescription(_previous: FormResult, formData: FormData): Promise<FormResult> {
  const parsed = assetDescription.safeParse({
    workspace: formData.get("workspace"),
    asset: formData.get("asset"),
    description: formData.get("description") ?? "",
  });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/library/assets`);
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("assets")
    .update({ description: parsed.data.description || null })
    .eq("id", parsed.data.asset)
    .eq("workspace_id", parsed.data.workspace)
    .select("id");
  if (error) return { error: "unexpected" };
  if (data.length === 0) return { error: "notAllowed" };
  revalidatePath(`/${parsed.data.workspace}/library`, "layout");
  return { ok: true };
}
