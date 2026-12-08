"use server";

import { z } from "zod";
import { requireUser } from "@/lib/auth/session";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { createClient } from "@/lib/db/server";
import { kickJobRunner } from "@/lib/jobs/kick";
import { workspaceIdSchema } from "@/lib/validation";

/**
 * The open campaign page draws each post at review size for the AI reviewer.
 * It claims a post (so two open pages never draw the same one), uploads the
 * images to the private previews bucket through signed links, and hands the
 * post to the reviewer.
 */

const RATIO = z.enum(["1:1", "4:5", "1.91:1", "9:16"]);
const FRAME = z.object({ slide: z.number().int().min(0).max(9), ratio: RATIO });

const claimInput = z.object({
  workspace: workspaceIdSchema,
  post: z.uuid(),
  frames: z.array(FRAME).min(1).max(12),
});

export type PreviewClaim =
  | { token: string; revision: number; uploads: { slide: number; ratio: string; url: string }[] }
  | { skip: true }
  | { error: "invalid" | "notAllowed" };

const pathOf = (workspace: string, post: string, token: string, slide: number, ratio: string) =>
  `${workspace}/${post}/${token}/${slide}-${ratio.replace(":", "x")}.jpg`;

/** A carousel is reviewed from its first slides (as the page draws them); a single image at each size its channel takes. */
const MAX_SLIDES = 4;

/**
 * The frames asked for that the post really has, each once: upload links are
 * handed out for those only, so a claim never opens more of the bucket than
 * one drawing needs.
 */
function framesOf(post: { channel: string; format: string }, asked: z.infer<typeof FRAME>[]) {
  const ratios: readonly string[] = CHANNEL_IMAGES[post.channel as keyof typeof CHANNEL_IMAGES]?.ratios ?? ["1:1"];
  const allowed = (frame: z.infer<typeof FRAME>) =>
    post.format === "carousel" ? frame.slide < MAX_SLIDES && frame.ratio === ratios[0] : frame.slide === 0 && ratios.includes(frame.ratio);
  const seen = new Set<string>();
  return asked.filter((frame) => {
    const key = `${frame.slide}-${frame.ratio}`;
    if (!allowed(frame) || seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

export async function claimPreview(input: unknown): Promise<PreviewClaim> {
  const parsed = claimInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, post, frames } = parsed.data;
  await requireUser(`/${workspace}`);
  const supabase = await createClient();
  const row = await supabase.from("post_variants").select("channel, format").eq("id", post).eq("workspace_id", workspace).maybeSingle();
  if (row.error || !row.data) return { error: "notAllowed" };
  const wanted = framesOf(row.data, frames);
  if (wanted.length === 0) return { error: "invalid" };
  const { data, error } = await supabase.rpc("claim_preview", { post });
  if (error) return { error: "notAllowed" };
  const claim = data?.[0];
  if (!claim) return { skip: true };
  const uploads: { slide: number; ratio: string; url: string }[] = [];
  for (const frame of wanted) {
    const signed = await supabase.storage
      .from("previews")
      .createSignedUploadUrl(pathOf(workspace, post, claim.token, frame.slide, frame.ratio));
    if (signed.error || !signed.data) return { error: "notAllowed" };
    uploads.push({ ...frame, url: signed.data.signedUrl });
  }
  return { token: claim.token, revision: claim.revision, uploads };
}

const submitInput = z.object({
  workspace: workspaceIdSchema,
  post: z.uuid(),
  token: z.uuid(),
  ratios: z.array(RATIO).min(1).max(12),
});

/** The images are uploaded: the post goes to the reviewer, and the job runner starts at once. */
export async function submitPreviews(input: unknown): Promise<{ ok: true } | { error: "invalid" | "stale" | "notAllowed" }> {
  const parsed = submitInput.safeParse(input);
  if (!parsed.success) return { error: "invalid" };
  const { workspace, post, token, ratios } = parsed.data;
  await requireUser(`/${workspace}`);
  const supabase = await createClient();
  const { error } = await supabase.rpc("submit_previews", { post, preview: token, image_ratios: [...new Set(ratios)] });
  if (error) return { error: error.message === "preview_stale" ? "stale" : "notAllowed" };
  kickJobRunner();
  return { ok: true };
}
