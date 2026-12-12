"use server";

import { revalidatePath } from "next/cache";
import { getTranslations } from "next-intl/server";
import { z } from "zod";
import { fieldError, formText, type FieldProblem } from "@/lib/forms/text";
import { requireUser } from "@/lib/auth/session";
import { databaseFailure } from "@/lib/db/errors";
import { cutoutKey } from "@/lib/design/cutout-key";
import { createClient } from "@/lib/db/server";
import { sendEmail } from "@/lib/email/send";
import { env } from "@/lib/env";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";
import { SIGNED_URL_SECONDS } from "@/lib/config";

export interface ReviewResult {
  ok?: boolean;
  versionId?: string;
  error?: "notAllowed" | "ruleRequiresOwner" | "invalidTransition" | "openFlags" | "notChecked" | "busy" | "ownPost" | "locked" | "invalid" | "unexpected";
  /** The approval rule that refused the step, when one did. */
  rule?: string;
  /** With "invalid", when one field is to blame: which, and why. */
  field?: string;
  problem?: FieldProblem;
  max?: number;
  length?: number;
}

const asRecord = (input: unknown): Record<string, unknown> => (typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {});

/** A step the database refused (and logged) comes back as a result, not an error. */
type StepResult = { ok: true; version_id?: string } | { ok: false; denied: string; rule?: string };

function refusal(result: StepResult & { ok: false }): ReviewResult {
  if (result.denied === "own_post") return { error: "ownPost" };
  if (result.denied === "rule_requires_owner") return { error: "ruleRequiresOwner", rule: result.rule };
  return { error: "notAllowed" };
}

const RATIOS = ["1:1", "4:5", "1.91:1", "9:16"] as const;

function failure(error: { code?: string; message?: string }): ReviewResult {
  switch (error.message) {
    case "invalid_transition":
      return { error: "invalidTransition" };
    case "open_flags":
      return { error: "openFlags" };
    case "not_checked":
      return { error: "notChecked" };
    case "post_busy":
      return { error: "busy" };
    case "own_post":
      return { error: "ownPost" };
    case "post_locked":
      return { error: "locked" };
    case "invalid_post":
    case "invalid_comment":
      return { error: "invalid" };
  }
  return { error: databaseFailure(error) === "notAllowed" ? "notAllowed" : "unexpected" };
}

const target = z.object({ workspace: workspaceIdSchema, campaign: z.uuid(), post: z.uuid() });

function revalidate(workspace: string, campaign: string) {
  // The campaign's page and every post page under it.
  revalidatePath(`/${workspace}/campaigns/${campaign}`, "layout");
}

/**
 * Emails the people a review step concerns, when email is set up. The same
 * step is already in their notifications, so a failure here loses nothing.
 */
async function emailAbout(kind: "review_requested" | "changes_requested" | "approved", workspace: string, campaign: string, post: string) {
  if (!env().RESEND_API_KEY) return;
  const supabase = await createClient();
  const user = await requireUser();
  const [row, members, campaignRow, workspaceRow, requirements] = await Promise.all([
    supabase.from("post_variants").select("channel, language, submitted_by").eq("id", post).single(),
    supabase.from("workspace_members").select("user_id, role").eq("workspace_id", workspace).eq("status", "active"),
    supabase.from("campaigns").select("name").eq("id", campaign).single(),
    supabase.from("workspaces").select("name").eq("id", workspace).single(),
    kind === "review_requested" ? supabase.rpc("approval_requirements", { post }) : Promise.resolve(null),
  ]);
  if (!row.data || !members.data) return;
  // Asked to review: only the roles that may approve this post, as the in-app notification does.
  const approving = (requirements?.data as { roles?: string[] } | null | undefined)?.roles;
  if (kind === "review_requested" && !approving) return;
  const recipients =
    kind === "review_requested"
      ? members.data.filter((member) => approving!.includes(member.role)).map((member) => member.user_id)
      : row.data.submitted_by
        ? [row.data.submitted_by]
        : [];
  // Only active members hear about it: a suspended submitter gets no email either.
  const active = new Set(members.data.map((member) => member.user_id));
  const others = recipients.filter((id) => id !== user.id && active.has(id));
  if (others.length === 0) return;
  const emails = await supabase.rpc("member_emails", { ws: workspace, users: others });
  const t = await getTranslations("reviewEmail");
  const channels = await getTranslations("campaigns.channels");
  const values = {
    actor: user.email,
    campaign: campaignRow.data?.name ?? "",
    workspace: workspaceRow.data?.name ?? "",
    channel: channels(row.data.channel),
    language: row.data.language,
    link: `${env().APP_URL}/${workspace}/campaigns/${campaign}/posts/${post}`,
  };
  // One email per step and person, even if the action is retried within the minute.
  const minute = new Date().toISOString().slice(0, 16);
  await Promise.all(
    (emails.data ?? []).map((recipient) =>
      sendEmail({
        to: recipient.email,
        subject: t(`${kind}.subject`, values),
        text: t(`${kind}.body`, values),
        idempotencyKey: `${kind}-${post}-${recipient.user_id}-${minute}`,
      }),
    ),
  );
}

const moveInput = target.extend({
  to: z.enum(["in_review", "approved", "changes_requested", "draft"]),
  comment: z.string().trim().max(2000).optional(),
});

/** Submits, approves, sends back or takes back a post. A note asking for changes is posted as a comment first. */
export async function movePost(input: unknown): Promise<ReviewResult> {
  const parsed = moveInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, post, to, comment } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}`);
  const supabase = await createClient();
  if (to === "changes_requested" && comment) {
    const added = await supabase.rpc("add_review_comment", { post, comment_body: comment });
    if (added.error) return failure(added.error);
  }
  const { data, error } = await supabase.rpc("transition_post", { post, to_status: to });
  if (error) return failure(error);
  const step = data as StepResult | null;
  if (step && !step.ok) return refusal(step);
  if (to !== "draft") await emailAbout(to === "in_review" ? "review_requested" : to, workspace, campaign, post).catch(() => undefined);
  revalidate(workspace, campaign);
  return { ok: true, versionId: step?.ok ? step.version_id : undefined };
}

/** Opens an approved post for changes again; it will need approving again. */
export async function reopenPost(input: unknown): Promise<ReviewResult> {
  const parsed = target.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, post } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("reopen_post", { post });
  if (error) return failure(error);
  revalidate(workspace, campaign);
  return { ok: true };
}

const copyInput = target.extend({
  headline: z.string().max(300),
  caption: z.string().max(5000),
  cta: z.string().max(120),
  link: z.union([z.literal(""), z.url({ protocol: /^https?$/ }).max(2048)]),
  hashtags: z.array(z.string().regex(/^[^\s#]{1,100}$/u)).max(30),
  slides: z.array(z.object({ headline: z.string().max(300).optional(), body: z.string().max(1000).optional() }).strict()).max(20),
});

/** Saves a person's edit of the copy; it is checked again like any change. */
export async function editPostCopy(input: unknown): Promise<ReviewResult> {
  const parsed = copyInput.safeParse(input);
  if (!parsed.success) {
    const named = fieldError(parsed.error, asRecord(input), {
      headline: { max: 300 },
      caption: { max: 5000 },
      cta: { max: 120 },
      link: { max: 2048, link: true },
    });
    return { error: "invalid", ...named };
  }
  const { workspace, campaign, post, ...copy } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("edit_post", {
    post,
    new_headline: copy.headline,
    new_caption: copy.caption,
    new_cta: copy.cta,
    new_link: copy.link,
    new_hashtags: copy.hashtags,
    new_slides: copy.slides,
  });
  if (error) return failure(error);
  kickJobRunner();
  revalidate(workspace, campaign);
  return { ok: true };
}

export async function addComment(input: unknown): Promise<ReviewResult> {
  const parsed = target.extend({ body: formText().min(1).max(2000) }).safeParse(input);
  if (!parsed.success) return { error: "invalid", ...fieldError(parsed.error, asRecord(input), { body: { max: 2000, required: true } }) };
  const { workspace, campaign, post, body } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("add_review_comment", { post, comment_body: body });
  if (error) return failure(error);
  revalidate(workspace, campaign);
  return { ok: true };
}

export async function resolveComment(input: unknown): Promise<ReviewResult> {
  const parsed = target.extend({ comment: z.uuid(), done: z.boolean() }).safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, campaign, post, comment, done } = parsed.data;
  await requireUser(`/${workspace}/campaigns/${campaign}/posts/${post}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("resolve_review_comment", { comment, done });
  if (error) return failure(error);
  revalidate(workspace, campaign);
  return { ok: true };
}

export interface ExportPlan {
  snapshot: unknown;
  photoUrls: Record<string, string>;
  logoUrl: string | null;
  /** Images already recorded for this version, as "slide:ratio". */
  done: string[];
}

/** What exporting an approved version needs: its frozen snapshot and links to its photos and logo. */
export async function exportPlan(input: unknown): Promise<ExportPlan | { error: "invalid" | "notFound" }> {
  const parsed = z.object({ workspace: workspaceIdSchema, version: z.uuid() }).safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  await requireUser(`/${parsed.data.workspace}`);
  const supabase = await createClient();
  const [version, rendered] = await Promise.all([
    supabase.from("post_versions").select("snapshot").eq("workspace_id", parsed.data.workspace).eq("id", parsed.data.version).maybeSingle(),
    supabase.from("rendered_assets").select("slide_index, ratio").eq("post_version_id", parsed.data.version),
  ]);
  if (!version.data) return { error: "notFound" };
  const snapshot = version.data.snapshot as {
    photos?: Record<string, { bucket: string; path: string; cutout?: string | null }>;
    brand?: { logo?: { bucket: string; path: string } | null };
  };
  const photoUrls: Record<string, string> = {};
  for (const [id, where] of Object.entries(snapshot.photos ?? {})) {
    const signed = await supabase.storage.from(where.bucket).createSignedUrl(where.path, SIGNED_URL_SECONDS);
    if (signed.data) photoUrls[id] = signed.data.signedUrl;
    // The cutout the version froze too, under its own key: drawn only where the design asks for it.
    if (where.cutout) {
      const cutout = await supabase.storage.from("assets").createSignedUrl(where.cutout, SIGNED_URL_SECONDS);
      if (cutout.data) photoUrls[cutoutKey(id)] = cutout.data.signedUrl;
    }
  }
  const logo = snapshot.brand?.logo;
  const logoUrl = logo ? ((await supabase.storage.from(logo.bucket).createSignedUrl(logo.path, SIGNED_URL_SECONDS)).data?.signedUrl ?? null) : null;
  return {
    snapshot: version.data.snapshot,
    photoUrls,
    logoUrl,
    done: (rendered.data ?? []).map((row) => `${row.slide_index}:${row.ratio}`),
  };
}

const renderInput = z.object({
  workspace: workspaceIdSchema,
  version: z.uuid(),
  slide: z.number().int().min(0).max(99),
  ratio: z.enum(RATIOS),
});

/** Where the browser puts one exported image: a signed upload to the public renders bucket. */
export async function renderUploadUrl(
  input: unknown,
): Promise<{ url: string; path: string } | { exists: true; path: string } | { error: "invalid" | "notAllowed" }> {
  const parsed = renderInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, version, slide, ratio } = parsed.data;
  await requireUser(`/${workspace}`);
  const supabase = await createClient();
  const path = `${workspace}/${version}/${slide}-${ratio.replace(":", "x")}.jpg`;
  const signed = await supabase.storage.from("renders").createSignedUploadUrl(path);
  // Already uploaded (another browser exporting the same version, or a run that
  // stopped before recording it): versions never change, so that image is the one.
  if (signed.error && "statusCode" in signed.error && signed.error.statusCode === "409") return { exists: true, path };
  if (signed.error || !signed.data) return { error: "notAllowed" };
  return { url: signed.data.signedUrl, path };
}

/** Records an exported image once it is uploaded. */
export async function recordRender(input: unknown): Promise<ReviewResult> {
  const parsed = renderInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, version, slide, ratio } = parsed.data;
  await requireUser(`/${workspace}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("record_render", { rendered_version: version, slide_number: slide, image_ratio: ratio });
  return error ? failure(error) : { ok: true };
}
