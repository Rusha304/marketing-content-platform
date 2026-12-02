"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { composeText } from "@/lib/channels/limits";
import type { ValidationIssue } from "@/lib/channels/adapter";
import { adapterFor } from "@/lib/channels/registry";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { databaseFailure } from "@/lib/db/errors";
import { createClient } from "@/lib/db/server";
import { frameKinds } from "@/lib/design/compose";
import { kickJobRunner } from "@/lib/jobs/kick";
import { renderUrl } from "@/lib/publishing/render-url";
import { zonedToUtc } from "@/lib/publishing/zone";
import { readSnapshot, snapshotDesign, snapshotInputs } from "@/lib/review/snapshot";
import { workspaceIdSchema } from "@/lib/validation";

/** A problem the channel would refuse, as a message key and its values. */
export interface PublishIssue {
  code: ValidationIssue["code"];
  params: Record<string, string | number>;
}

export interface PublishActionResult {
  ok?: boolean;
  /** Problems the channel would refuse, found before scheduling. */
  issues?: PublishIssue[];
  error?:
    | "notAllowed"
    | "notApproved"
    | "wrongChannel"
    | "accountInactive"
    | "alreadyScheduled"
    | "alreadyPublished"
    | "invalidTime"
    | "inThePast"
    | "imagesMissing"
    | "notScheduled"
    | "notCancellable"
    | "notRetryable"
    | "invalid"
    | "unexpected";
}

function failure(error: { code?: string; message?: string }): PublishActionResult {
  const known: Record<string, PublishActionResult["error"]> = {
    not_approved: "notApproved",
    wrong_channel: "wrongChannel",
    account_inactive: "accountInactive",
    already_scheduled: "alreadyScheduled",
    already_published: "alreadyPublished",
    invalid_time: "invalidTime",
    not_scheduled: "notScheduled",
    not_cancellable: "notCancellable",
    not_retryable: "notRetryable",
  };
  const mapped = error.message ? known[error.message] : undefined;
  if (mapped) return { error: mapped };
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

function revalidate(workspace: string, campaign: string) {
  revalidatePath(`/${workspace}/campaigns/${campaign}`, "layout");
  revalidatePath(`/${workspace}/calendar`);
}

const scheduleInput = z.object({
  workspace: workspaceIdSchema,
  campaign: z.uuid(),
  post: z.uuid(),
  account: z.uuid(),
  /** A wall-clock time in the workspace's zone, "YYYY-MM-DDTHH:mm"; absent means now. */
  at: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/).nullable(),
  aiLabel: z.boolean(),
});

/** Schedules the post's approved version to an account, or publishes it now: one path for both. */
export async function schedulePost(input: unknown): Promise<PublishActionResult> {
  const parsed = scheduleInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, post, account, at, aiLabel } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}`);
  const supabase = await createClient();
  const [row, workspaceRow] = await Promise.all([
    supabase.from("post_variants").select("channel, approved_version_id").eq("workspace_id", workspace).eq("id", post).maybeSingle(),
    supabase.from("workspaces").select("timezone").eq("id", workspace).single(),
  ]);
  if (!row.data?.approved_version_id) return { error: "notApproved" };
  const when = at ? zonedToUtc(at, workspaceRow.data?.timezone ?? "UTC") : new Date();
  if (!when) return { error: "invalidTime" };
  // Only "Publish now" means now: a scheduled time already gone is far more likely a slip.
  if (at && when.getTime() <= Date.now()) return { error: "inThePast" };

  // What the channel would refuse is found now, not at the scheduled time.
  const [version, rendered] = await Promise.all([
    supabase.from("post_versions").select("snapshot").eq("id", row.data.approved_version_id).single(),
    supabase
      .from("rendered_assets")
      .select("slide_index, storage_path, width, height")
      .eq("post_version_id", row.data.approved_version_id)
      .eq("ratio", CHANNEL_IMAGES[row.data.channel].ratios[0] ?? "1:1")
      .order("slide_index"),
  ]);
  const snapshot = version.data ? readSnapshot(version.data.snapshot) : null;
  if (!snapshot) return { error: "unexpected" };
  const slides = frameKinds(snapshotDesign(snapshot), snapshotInputs(snapshot, (field) => field, false)).length;
  if ((rendered.data ?? []).length < slides) return { error: "imagesMissing" };
  const issues = adapterFor(row.data.channel).validate({
    channel: row.data.channel,
    language: snapshot.post.language,
    text: composeText({ caption: snapshot.post.caption, hashtags: snapshot.post.hashtags, link: snapshot.post.link }),
    caption: snapshot.post.caption,
    hashtags: snapshot.post.hashtags,
    link: snapshot.post.link,
    aiGenerated: aiLabel,
    // The images as the job will send them: their public addresses and real sizes.
    images: (rendered.data ?? []).slice(0, slides).map((image) => ({
      url: renderUrl(image.storage_path),
      bytes: async () => new Uint8Array(),
      mime: "image/jpeg" as const,
      width: image.width,
      height: image.height,
      alt: "",
    })),
  });
  if (issues.length > 0) return { issues: issues.map((issue) => ({ code: issue.code, params: issue.params ?? {} })) };

  const { error } = await supabase.rpc("schedule_post", { post, account, publish_at: when.toISOString(), ai_label: aiLabel });
  if (error) return failure(error);
  kickJobRunner();
  revalidate(workspace, campaign);
  return { ok: true };
}

const scheduledInput = z.object({ workspace: workspaceIdSchema, campaign: z.uuid(), scheduled: z.uuid() });

export async function cancelSchedule(input: unknown): Promise<PublishActionResult> {
  const parsed = scheduledInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/calendar`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("cancel_scheduled_post", { scheduled: parsed.data.scheduled });
  if (error) return failure(error);
  revalidate(parsed.data.workspace, parsed.data.campaign);
  return { ok: true };
}

/** Tries a failed post again now; for one that needed attention, the person has checked the account. */
export async function retrySchedule(input: unknown): Promise<PublishActionResult> {
  const parsed = scheduledInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}/calendar`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("retry_scheduled_post", { scheduled: parsed.data.scheduled });
  if (error) return failure(error);
  kickJobRunner();
  revalidate(parsed.data.workspace, parsed.data.campaign);
  return { ok: true };
}
