import { z } from "zod";
import { makeBackgrounds, readBrand, suggestCampaign } from "@/lib/ai/brand";
import { configuredChain } from "@/lib/ai/router";
import { effectiveLook } from "@/lib/brand/look";
import { limits } from "@/lib/config";
import type { ServiceClient } from "@/lib/db/service";
import type { Json } from "@/lib/db/types";
import { env } from "@/lib/env";
import { imageDimensions } from "@/lib/ingest/image";
import { RetryLaterError } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";

/** The largest image sent to a model when reading the brand. */
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;

async function download(db: ServiceClient, bucket: string, path: string): Promise<Uint8Array | null> {
  const file = await db.storage.from(bucket).download(path);
  if (file.error || !file.data || file.data.size > MAX_IMAGE_BYTES) return null;
  return new Uint8Array(await file.data.arrayBuffer());
}

/**
 * Reads the brand's look with AI: the logo, up to three style reference
 * images, the style profile and some of the material. The reading is kept
 * as a suggestion; graphics use it until an owner saves the kit's colours.
 */
export async function analyzeBrandJob({ db, job }: JobContext) {
  const workspace = job.workspace_id;
  const [kit, style, references] = await Promise.all([
    db.from("brand_kits").select("logo_source_id, voice_notes").eq("workspace_id", workspace).maybeSingle(),
    db.from("style_profiles").select("tone, visual").eq("workspace_id", workspace).maybeSingle(),
    db.from("sources").select("id").eq("workspace_id", workspace).eq("role", "style_reference").eq("business", true).eq("status", "ready").limit(20),
  ]);
  const images: { label: string; bytes: Uint8Array; mediaType: string }[] = [];
  const logoSource = kit.data?.logo_source_id;
  if (logoSource) {
    const asset = await db.from("assets").select("bucket, storage_path, mime").eq("source_id", logoSource).eq("kind", "image").limit(1).maybeSingle();
    if (asset.data) {
      const bytes = await download(db, asset.data.bucket, asset.data.storage_path);
      if (bytes) images.push({ label: "logo", bytes, mediaType: asset.data.mime ?? "image/png" });
    }
  }
  const referenceIds = (references.data ?? []).map((row) => row.id);
  if (referenceIds.length) {
    const pictures = await db.from("assets").select("bucket, storage_path, mime").in("source_id", referenceIds).eq("kind", "image").limit(3);
    for (const [i, picture] of (pictures.data ?? []).entries()) {
      const bytes = await download(db, picture.bucket, picture.storage_path);
      if (bytes) images.push({ label: `style reference ${i + 1}`, bytes, mediaType: picture.mime ?? "image/jpeg" });
    }
  }
  const chunks = await db
    .from("source_chunks")
    .select("content, sources!inner(workspace_id, role, business)")
    .eq("sources.workspace_id", workspace)
    // A one-time offer in one campaign's file is not the brand every campaign uses.
    .eq("sources.business", true)
    .eq("quarantined", false)
    .order("ordinal")
    .limit(6);
  const visual = (style.data?.visual ?? {}) as { palette?: unknown };
  const reading = await readBrand(
    {
      workspaceId: workspace,
      images,
      styleProfile: style.data ?? null,
      voiceNotes: kit.data?.voice_notes ?? "",
      excerpts: (chunks.data ?? []).map((chunk) => chunk.content),
      namedColors: Array.isArray(visual.palette) ? visual.palette.filter((value): value is string => typeof value === "string") : [],
      seed: workspace,
    },
    { db },
  );
  const saved = await db
    .from("brand_suggestions")
    .upsert({ workspace_id: workspace, suggestion: reading as unknown as NonNullable<Json>, updated_at: new Date().toISOString() }, { onConflict: "workspace_id" });
  if (saved.error) throw new Error(`Could not save the brand reading: ${saved.error.message}`);
}

const CampaignPayload = z.object({ campaign_id: z.uuid() });

/**
 * Time the images may take: an image model's calls run long and are not
 * held to a writing task's budget. A run with less left before its deadline
 * leaves them to the next one, which starts with plenty.
 */
const BACKGROUNDS_MS = 200_000;

/**
 * Makes a campaign's background images in the brand's colours and mood, when
 * an image model is set up. They join the workspace's images as generated
 * textures, which the art director may use; they are never a post's photo.
 */
export async function generateBackgroundsJob({ db, job, deadline }: JobContext) {
  const { campaign_id } = CampaignPayload.parse(job.payload);
  if (!env().AI_MOCK && configuredChain("generate_background", "none").length === 0) return;
  if (!env().AI_MOCK && deadline !== undefined && deadline - Date.now() < BACKGROUNDS_MS) {
    throw new RetryLaterError("Not enough time left in this run for the images", 30);
  }
  const campaign = await db.from("campaigns").select("id, name, key_message, workspace_id").eq("id", campaign_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (!campaign.data) return;
  // Only its backgrounds count: an illustration made for one of its posts first must not stop them being made.
  const existing = await db
    .from("assets")
    .select("id", { count: "exact", head: true })
    .eq("workspace_id", job.workspace_id)
    .contains("tags", { campaign: campaign_id, role: "texture" });
  if ((existing.count ?? 0) > 0) return;
  const look = await effectiveLook(db, job.workspace_id);
  const { images, mediaType } = await makeBackgrounds(
    {
      workspaceId: job.workspace_id,
      colors: look.colors,
      mood: look.mood,
      imagery: look.imagery,
      idea: [campaign.data.name, campaign.data.key_message].filter(Boolean).join(". "),
      count: limits.review.backgroundsPerCampaign,
    },
    { db },
  );
  const extension = mediaType === "image/jpeg" ? "jpg" : mediaType === "image/webp" ? "webp" : "png";
  for (const [index, bytes] of images.entries()) {
    if (bytes.byteLength > 9 * 1024 * 1024) continue;
    const path = `${job.workspace_id}/generated/${campaign_id}/${index}.${extension}`;
    const uploaded = await db.storage.from("assets").upload(path, bytes, { contentType: mediaType, upsert: true });
    if (uploaded.error) throw new Error(`Could not store a background: ${uploaded.error.message}`);
    const size = imageDimensions(bytes);
    const saved = await db.from("assets").upsert(
      {
        workspace_id: job.workspace_id,
        source_id: null,
        bucket: "assets",
        storage_path: path,
        kind: "image",
        mime: mediaType,
        size_bytes: bytes.byteLength,
        width: size?.width ?? null,
        height: size?.height ?? null,
        description: `Background made by AI for "${campaign.data.name}"`,
        tags: { role: "texture", generated: true, campaign: campaign_id },
      },
      { onConflict: "bucket,storage_path" },
    );
    if (saved.error) throw new Error(`Could not save a background: ${saved.error.message}`);
  }
}

const SuggestionPayload = z.object({ suggestion_id: z.uuid() });

/** Suggests a new campaign's details from its sources, for the form to fill in. */
export async function suggestCampaignJob({ db, job }: JobContext) {
  const { suggestion_id } = SuggestionPayload.parse(job.payload);
  const row = await db.from("campaign_suggestions").select("*").eq("id", suggestion_id).eq("workspace_id", job.workspace_id).maybeSingle();
  if (!row.data || row.data.status !== "pending") return;
  try {
    const [sources, facts, chunks] = await Promise.all([
      db.from("sources").select("title").in("id", row.data.source_ids),
      db
        .from("facts")
        .select("id, subject, attribute, value_text")
        .in("source_id", row.data.source_ids)
        .neq("status", "rejected")
        .order("created_at")
        .limit(80),
      db.from("source_chunks").select("content").in("source_id", row.data.source_ids).eq("quarantined", false).order("ordinal").limit(6),
    ]);
    const answer = await suggestCampaign(
      {
        workspaceId: job.workspace_id,
        titles: (sources.data ?? []).map((source) => source.title),
        facts: (facts.data ?? []).map((fact) => ({ id: fact.id, subject: fact.subject, attribute: fact.attribute, valueText: fact.value_text })),
        excerpts: (chunks.data ?? []).map((chunk) => chunk.content),
      },
      { db },
    );
    const saved = await db.from("campaign_suggestions").update({ status: "ready", result: answer as unknown as NonNullable<Json> }).eq("id", suggestion_id);
    if (saved.error) throw new Error(`Could not save the suggestion: ${saved.error.message}`);
  } catch (error) {
    // The form stops waiting once the last try has failed.
    if (job.attempts >= job.max_attempts) await db.from("campaign_suggestions").update({ status: "failed" }).eq("id", suggestion_id);
    throw error;
  }
}
