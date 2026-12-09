"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { CONTENT_TYPES, TONES } from "@/lib/analytics/taxonomy";
import { requireUser } from "@/lib/auth/session";
import { asFact, formatValue, type TypedValue } from "@/lib/campaigns/format";
import { FACT_ATTRIBUTES } from "@/lib/ai/schemas";
import { canonicalLanguage, CHANNELS, DESIRED_ACTIONS, MAX_CAMPAIGN_FILES, MAX_LANGUAGES, MAX_SOURCES, OBJECTIVES } from "@/lib/campaigns/model";
import { campaignFiles, keyDetails, type CampaignFile, type KeyDetail } from "@/lib/campaigns/queries";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { CHECKLIST_FIELDS, valueKind, type ChecklistField } from "@/lib/facts/placeholders";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

export interface CampaignFormState {
  error?: "invalid" | "languages" | "notAllowed" | "rateLimited" | "sources" | "filesReading" | "tooManySources" | "unexpected";
  ok?: boolean;
}

function failure(error: { code?: string; message?: string }): CampaignFormState {
  switch (error.message) {
    case "rate_limited":
      return { error: "rateLimited" };
    case "invalid_sources":
      return { error: "sources" };
    case "files_reading":
      return { error: "filesReading" };
    case "invalid_recommendation":
      return { error: "invalid" };
  }
  if (error.code === "23514" || error.code === "22023") return { error: "invalid" };
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((value) => value || null);

const campaignForm = z.object({
  workspace: workspaceIdSchema,
  name: z.string().trim().min(1).max(120),
  audience: z.string().trim().min(1).max(500),
  objective: z.enum(OBJECTIVES),
  objectiveDetails: optionalText(500),
  channels: z.array(z.enum(CHANNELS)).min(1).max(CHANNELS.length),
  desiredAction: z.enum(DESIRED_ACTIONS),
  targetUrl: z.union([z.url({ protocol: /^https?$/ }).max(2048), z.literal("")]).transform((value) => value || null),
  keyMessage: optionalText(500),
  // The campaign's own files, dropped in the form; it always uses the business files too.
  campaignFiles: z.array(z.uuid()).max(MAX_CAMPAIGN_FILES),
  // The offer as typed ("20% off lattes, Dec 1–14"), kept as this campaign's own confirmed detail.
  offer: optionalText(500),
  contentType: z.union([z.enum(CONTENT_TYPES), z.literal("")]).transform((value) => value || null),
  tone: z.union([z.enum(TONES), z.literal("")]).transform((value) => value || null),
  recommendation: z.union([z.uuid(), z.literal("")]).transform((value) => value || null),
  // Facts and kinds of fact the owner chose to leave out of the posts.
  excludedFacts: z.array(z.uuid()).max(500),
  excludedAttributes: z.array(z.enum(FACT_ATTRIBUTES)).max(FACT_ATTRIBUTES.length),
});

/** The chosen languages, the first one first, each a canonical BCP 47 tag; null when any is not one. */
function languagesFrom(formData: FormData): string[] | null {
  const typed = String(formData.get("otherLanguages") ?? "")
    .split(/[,\s]+/)
    .filter(Boolean);
  const chosen = [...formData.getAll("languages").map(String), ...typed];
  const canonical = chosen.map(canonicalLanguage);
  if (canonical.some((tag) => tag === null)) return null;
  const first = canonicalLanguage(String(formData.get("firstLanguage") ?? ""));
  const ordered = [...new Set([...(first && canonical.includes(first) ? [first] : []), ...(canonical as string[])])];
  return ordered.length >= 1 && ordered.length <= MAX_LANGUAGES ? ordered : null;
}

export async function createCampaign(_previous: CampaignFormState, formData: FormData): Promise<CampaignFormState> {
  const parsed = campaignForm.safeParse({
    workspace: formData.get("workspace"),
    name: formData.get("name") ?? "",
    audience: formData.get("audience") ?? "",
    objective: formData.get("objective"),
    objectiveDetails: formData.get("objectiveDetails") ?? "",
    channels: formData.getAll("channels"),
    desiredAction: formData.get("desiredAction"),
    targetUrl: formData.get("targetUrl") ?? "",
    keyMessage: formData.get("keyMessage") ?? "",
    campaignFiles: formData.getAll("campaignFiles"),
    offer: formData.get("offer") ?? "",
    contentType: formData.get("contentType") ?? "",
    tone: formData.get("tone") ?? "",
    recommendation: formData.get("recommendation") ?? "",
    excludedFacts: formData.getAll("excludedFacts"),
    excludedAttributes: formData.getAll("excludedAttributes"),
  });
  if (!parsed.success) {
    return { error: formData.getAll("campaignFiles").length > MAX_CAMPAIGN_FILES ? "tooManySources" : "invalid" };
  }
  const languages = languagesFrom(formData);
  if (!languages) return { error: "languages" };
  const form = parsed.data;
  await requireUser(`/${form.workspace}/campaigns/new`);

  const supabase = await createClient();
  const { data, error } = await supabase.rpc("create_campaign", {
    ws: form.workspace,
    campaign_name: form.name,
    campaign_audience: form.audience,
    campaign_objective: form.objective,
    campaign_objective_details: form.objectiveDetails ?? "",
    campaign_languages: languages,
    campaign_channels: form.channels,
    campaign_action: form.desiredAction,
    campaign_link: form.targetUrl ?? "",
    campaign_message: form.keyMessage ?? "",
    // No source_ids: every business file, plus the campaign's own files below.
    campaign_files: [...new Set(form.campaignFiles)],
    ...(form.offer ? { campaign_offer: form.offer } : {}),
    ...(form.contentType ? { campaign_content_type: form.contentType } : {}),
    ...(form.tone ? { campaign_tone: form.tone } : {}),
    ...(form.recommendation ? { recommendation: form.recommendation } : {}),
    excluded_facts: [...new Set(form.excludedFacts)],
    excluded_attrs: [...new Set(form.excludedAttributes)],
  });
  if (error) return failure(error);
  kickJobRunner();
  revalidatePath(`/${form.workspace}/campaigns`);
  redirect(`/${form.workspace}/campaigns/${data}`);
}

/**
 * The files this person dropped for the campaign being created, and their
 * details once read: the form asks again while any is still being read.
 */
export async function readCampaignMaterial(workspace: string): Promise<{ files: CampaignFile[]; details: KeyDetail[] } | null> {
  if (!workspaceIdSchema.safeParse(workspace).success) return null;
  const user = await requireUser(`/${workspace}/campaigns/new`);
  const files = await campaignFiles(workspace, user.id);
  const ready = files.filter((file) => file.status === "ready").map((file) => file.id);
  return { files, details: ready.length ? await keyDetails(workspace, ready) : [] };
}

const suggestionRequest = z.object({ workspace: workspaceIdSchema, sources: z.array(z.uuid()).min(1).max(MAX_SOURCES) });

/** Asks the AI to suggest the campaign's details from its sources; the form waits for the answer. */
export async function requestCampaignSuggestion(workspace: string, sources: string[]): Promise<{ id?: string; error?: CampaignFormState["error"] }> {
  const parsed = suggestionRequest.safeParse({ workspace, sources });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/new`);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("request_campaign_suggestion", { ws: parsed.data.workspace, source_ids: parsed.data.sources });
  if (error) return failure(error);
  kickJobRunner();
  return { id: data };
}

export interface SuggestionResult {
  status: "pending" | "ready" | "failed";
  name?: string;
  audience?: string;
  keyMessage?: string;
  objective?: string;
  desiredAction?: string;
  keyFacts?: string[];
}

/** The AI's suggestion, once it is ready. */
export async function readCampaignSuggestion(workspace: string, id: string): Promise<SuggestionResult> {
  if (!workspaceIdSchema.safeParse(workspace).success || !z.uuid().safeParse(id).success) return { status: "failed" };
  await requireUser(`/${workspace}/campaigns/new`);
  const supabase = await createClient();
  const { data } = await supabase.from("campaign_suggestions").select("status, result").eq("workspace_id", workspace).eq("id", id).maybeSingle();
  if (!data) return { status: "failed" };
  if (data.status !== "ready") return { status: data.status as SuggestionResult["status"] };
  return { status: "ready", ...(data.result as Omit<SuggestionResult, "status">) };
}

const campaignRef = z.object({ workspace: workspaceIdSchema, campaign: z.uuid() });

export async function retryCampaign(_previous: CampaignFormState, formData: FormData): Promise<CampaignFormState> {
  const parsed = campaignRef.safeParse({ workspace: formData.get("workspace"), campaign: formData.get("campaign") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("retry_campaign", { campaign: parsed.data.campaign });
  if (error) return failure(error);
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`, "layout");
  return { ok: true };
}

export interface WriteAgainState {
  ok?: boolean;
  error?: "invalid" | "notAllowed" | "rateLimited" | "locked" | "published" | "busy" | "unexpected";
}

/**
 * Writes every post of a ready campaign again from the facts as they are now
 * (after a person confirmed what was waiting). Refused once a post is in
 * review or further along, since every post is replaced.
 */
export async function writeCampaignAgain(_previous: WriteAgainState, formData: FormData): Promise<WriteAgainState> {
  const parsed = campaignRef.safeParse({ workspace: formData.get("workspace"), campaign: formData.get("campaign") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("write_campaign_again", { campaign: parsed.data.campaign });
  if (error) {
    if (error.message === "rate_limited") return { error: "rateLimited" };
    if (error.message === "post_locked") return { error: "locked" };
    if (error.message === "post_published") return { error: "published" };
    if (error.message === "campaign_busy") return { error: "busy" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`, "layout");
  return { ok: true };
}

export interface PostActionState {
  ok?: boolean;
  /** Posts a supplied value was written into. */
  changed?: number;
  error?: "invalid" | "notAllowed" | "rateLimited" | "locked" | "busy" | "noPlaceholder" | "unexpected";
}

function postFailure(error: { code?: string; message?: string }): PostActionState {
  if (error.message === "rate_limited") return { error: "rateLimited" };
  if (error.message === "post_locked") return { error: "locked" };
  if (error.message === "post_busy") return { error: "busy" };
  if (error.message === "no_placeholder") return { error: "noPlaceholder" };
  if (error.message === "invalid_value" || error.message === "invalid_instruction" || error.code === "22023") {
    return { error: "invalid" };
  }
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

const rewriteForm = z.object({
  workspace: workspaceIdSchema,
  campaign: z.uuid(),
  post: z.uuid(),
  instruction: z.string().trim().max(300),
});

/** Asks for a post to be written again, to an optional instruction. */
export async function rewritePost(_previous: PostActionState, formData: FormData): Promise<PostActionState> {
  const parsed = rewriteForm.safeParse({
    workspace: formData.get("workspace"),
    campaign: formData.get("campaign"),
    post: formData.get("post"),
    instruction: formData.get("instruction") ?? "",
  });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("rewrite_post", { post: parsed.data.post, instruction: parsed.data.instruction });
  if (error) return postFailure(error);
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`, "layout");
  return { ok: true };
}

const resolveForm = z.object({
  workspace: workspaceIdSchema,
  campaign: z.uuid(),
  flag: z.uuid(),
  field: z.enum(CHECKLIST_FIELDS),
  save: z.boolean(),
});

/** The typed value for a field, from the form; null when it is not a valid value of the field's kind. */
function typedValue(field: ChecklistField, formData: FormData): TypedValue | null {
  const text = (name: string) => String(formData.get(name) ?? "").trim();
  switch (valueKind(field)) {
    case "date": {
      const date = z.iso.date().safeParse(text("date"));
      return date.success ? { kind: "date", date: date.data } : null;
    }
    case "amount": {
      const amount = z.coerce.number().positive().max(1e12).safeParse(text("amount"));
      const currency = z.string().regex(/^[A-Z]{3}$/).safeParse(text("currency").toUpperCase());
      return amount.success && currency.success ? { kind: "amount", amount: amount.data, currency: currency.data } : null;
    }
    case "percent": {
      const percent = z.coerce.number().positive().max(100).safeParse(text("percent"));
      return percent.success ? { kind: "percent", percent: percent.data } : null;
    }
    case "link": {
      const url = z.url({ protocol: /^https?$/ }).max(2048).safeParse(text("url"));
      return url.success ? { kind: "link", url: url.data } : null;
    }
    case "text": {
      const value = z.string().min(1).max(300).safeParse(text("text"));
      return value.success ? { kind: "text", text: value.data } : null;
    }
  }
}

/**
 * Supplies a missing detail. The value is written in each post's own language
 * and replaces that post's placeholder; optionally it is kept as a confirmed
 * fact of this campaign.
 */
export async function resolveMissingFact(_previous: PostActionState, formData: FormData): Promise<PostActionState> {
  const parsed = resolveForm.safeParse({
    workspace: formData.get("workspace"),
    campaign: formData.get("campaign"),
    flag: formData.get("flag"),
    field: formData.get("field"),
    save: formData.get("save") === "on",
  });
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, flag, field, save } = parsed.data;
  const value = typedValue(field, formData);
  if (!value) return { error: "invalid" };
  await requireUser(`/${workspace}/campaigns/${campaign}`);

  const supabase = await createClient();
  const [open, campaignRow] = await Promise.all([
    supabase
      .from("flags")
      .select("post_variant_id, post_variants(language)")
      .eq("campaign_id", campaign)
      .eq("kind", "missing_fact")
      .eq("field", field)
      .eq("status", "open"),
    supabase.from("campaigns").select("languages").eq("id", campaign).maybeSingle(),
  ]);
  if (open.error || campaignRow.error || !campaignRow.data) return { error: "unexpected" };
  const postTexts = Object.fromEntries(
    open.data.map((row) => [row.post_variant_id, formatValue(value, row.post_variants?.language ?? "en")]),
  );
  const fact = asFact(value, field, campaignRow.data.languages[0] ?? "en");
  const { data: changed, error } = await supabase.rpc("resolve_missing_fact", {
    flag,
    post_texts: postTexts,
    fact_value_text: fact.valueText,
    // The generated types say number/string; the function takes null for "none".
    fact_value_number: fact.valueNumber as number,
    fact_currency: fact.currency ?? "",
    fact_value_date: fact.valueDate as string,
    save_fact: save,
  });
  if (error) return postFailure(error);
  kickJobRunner();
  revalidatePath(`/${workspace}/campaigns/${campaign}`, "layout");
  return { ok: true, changed: changed ?? 0 };
}

const flagForm = z.object({ workspace: workspaceIdSchema, campaign: z.uuid(), flag: z.uuid() });

/** Marks an unverified claim as checked by a person. */
export async function resolveFlag(_previous: PostActionState, formData: FormData): Promise<PostActionState> {
  const parsed = flagForm.safeParse({ workspace: formData.get("workspace"), campaign: formData.get("campaign"), flag: formData.get("flag") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_flag", { flag: parsed.data.flag });
  if (error) return postFailure(error);
  revalidatePath(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`, "layout");
  return { ok: true };
}

/**
 * Takes out a sentence the facts do not back. One in the caption is cut as it
 * is; one anywhere else (the headline, a slide) is rewritten away by the AI.
 */
export async function removeStatement(_previous: PostActionState, formData: FormData): Promise<PostActionState> {
  const parsed = flagForm.safeParse({ workspace: formData.get("workspace"), campaign: formData.get("campaign"), flag: formData.get("flag") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_statement", { flag: parsed.data.flag });
  if (error?.message === "cannot_remove") {
    const flag = await supabase.from("flags").select("field, post_variant_id").eq("id", parsed.data.flag).maybeSingle();
    if (!flag.data?.post_variant_id) return { error: "unexpected" };
    const instruction = `Remove this sentence and keep the rest as it is: "${flag.data.field}"`.slice(0, 300);
    const rewrite = await supabase.rpc("rewrite_post", { post: flag.data.post_variant_id, instruction });
    if (rewrite.error) return postFailure(rewrite.error);
    const closed = await supabase.rpc("resolve_flag", { flag: parsed.data.flag });
    if (closed.error) return postFailure(closed.error);
    kickJobRunner();
  } else if (error) {
    return postFailure(error);
  } else {
    kickJobRunner();
  }
  revalidatePath(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`, "layout");
  return { ok: true };
}

const designForm = z.object({ workspace: workspaceIdSchema, campaign: z.uuid(), skip: z.boolean() });

export interface DesignWrittenState {
  ok?: boolean;
  error?: "invalid" | "notAllowed" | "busy" | "unexpected";
}

/** Has the campaign's written posts designed, and with `skip`, skips this step for the workspace's later campaigns. */
export async function designWrittenPosts(_previous: DesignWrittenState, formData: FormData): Promise<DesignWrittenState> {
  const parsed = designForm.safeParse({
    workspace: formData.get("workspace"),
    campaign: formData.get("campaign"),
    skip: formData.get("skip") === "on",
  });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("design_written_posts", { campaign: parsed.data.campaign, skip_next_time: parsed.data.skip });
  if (error) {
    if (error.message === "campaign_busy") return { error: "busy" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}`, "layout");
  return { ok: true };
}

const chooseForm = z.object({ workspace: workspaceIdSchema, campaign: z.uuid(), choice: z.coerce.number().int().min(0).max(9), skip: z.boolean() });

/** Picks the campaign's post from its options; with `skip`, later campaigns take the first option themselves. */
export async function chooseCampaignOption(_previous: DesignWrittenState, formData: FormData): Promise<DesignWrittenState> {
  const parsed = chooseForm.safeParse({
    workspace: formData.get("workspace"),
    campaign: formData.get("campaign"),
    choice: formData.get("choice"),
    skip: formData.get("skip") === "on",
  });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("choose_campaign_option", {
    campaign: parsed.data.campaign,
    choice: parsed.data.choice,
    skip_next_time: parsed.data.skip,
  });
  if (error) {
    if (error.message === "campaign_busy") return { error: "busy" };
    if (error.message === "invalid_choice") return { error: "invalid" };
    return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
  }
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}`, "layout");
  return { ok: true };
}

const factForm = z.object({ workspace: workspaceIdSchema, campaign: z.uuid(), fact: z.uuid() });

/** Stops using a detail someone confirmed for this campaign. */
export async function rejectConfirmedFact(_previous: PostActionState, formData: FormData): Promise<PostActionState> {
  const parsed = factForm.safeParse({ workspace: formData.get("workspace"), campaign: formData.get("campaign"), fact: formData.get("fact") });
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`);
  const supabase = await createClient();
  // Its flags open again and the posts are checked again, so a value left in
  // the copy shows as unbacked.
  const { error } = await supabase.rpc("stop_using_fact", { fact: parsed.data.fact });
  if (error) return postFailure(error);
  kickJobRunner();
  revalidatePath(`/${parsed.data.workspace}/campaigns/${parsed.data.campaign}`, "layout");
  return { ok: true };
}
