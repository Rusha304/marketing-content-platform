import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { handlers } from "@/lib/jobs/handlers";
import { failServerDrawingForTests } from "@/lib/jobs/handlers/draw";
import { setPreviewModeForTests } from "@/lib/jobs/handlers/pipeline";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Posts drawn on the server: a designed post is drawn by the job runner
// (draw_post), uploaded where the campaign page would put it, and reviewed
// with its images at once, with no page open. When the server cannot draw
// it, the post waits for the page as before.

const db = serviceClient();
let owner: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("server-previews");
  ws = await createWorkspace(owner, "Server previews");
  // Both test projects skip previews; this suite draws them as production does.
  setPreviewModeForTests("server");
});
afterEach(() => failServerDrawingForTests(false));
afterAll(async () => {
  setPreviewModeForTests(null);
  await db.from("jobs").delete().eq("workspace_id", ws);
  await deleteCreatedUsers();
});

async function designingPost() {
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "Pizza Fridays", audience: "Locals", objective: "promotion", languages: ["en"], channels: ["instagram"], desired_action: "buy", status: "generating" })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const post = await db
    .from("post_variants")
    .insert({
      workspace_id: ws,
      campaign_id: campaign.data.id,
      channel: "instagram",
      language: "en",
      headline: "Two pizzas, one price",
      caption: "Every Friday in December, two pizzas for the price of one.",
      cta: "Order now",
      slides: [],
      review_state: "designing",
      checked_at: new Date().toISOString(),
      statements_checked_at: new Date().toISOString(),
      image_text: { headline: "Two pizzas, one price", subline: "Every Friday", cta: "Order now" },
    })
    .select("id")
    .single();
  if (post.error) throw post.error;
  return { campaign: campaign.data.id, post: post.data.id };
}

async function run(type: Job["type"], payload: Record<string, unknown>) {
  const job = await db
    .from("jobs")
    .insert({ workspace_id: ws, type, payload: payload as never, status: "running", locked_at: new Date().toISOString(), attempts: 1 })
    .select("*")
    .single();
  if (job.error) throw job.error;
  await handlers[type]({ db, job: job.data as Job });
  await db.from("jobs").update({ status: "done" }).eq("id", job.data.id);
}

/** Runs the queued job with this key, as the runner would. */
async function runQueued(key: string) {
  const job = await db.from("jobs").update({ status: "running", locked_at: new Date().toISOString() }).eq("dedupe_key", key).eq("status", "queued").select("*").single();
  if (job.error) throw job.error;
  await handlers[job.data.type]({ db, job: job.data as Job });
  await db.from("jobs").update({ status: "done" }).eq("id", job.data.id);
  return job.data as Job;
}

const postRow = (id: string) => db.from("post_variants").select("review_state, preview_token, preview_claimed_until, review").eq("id", id).single();

describe("a designed post", () => {
  it("is drawn by the server and reviewed with its images, with no page open", async () => {
    const { campaign, post } = await designingPost();
    await run("design_post", { post_id: post, campaign_id: campaign });
    expect((await postRow(post)).data?.review_state).toBe("awaiting_preview");

    await runQueued(`draw_post:${post}`);
    const drawn = await postRow(post);
    expect(drawn.data).toMatchObject({ review_state: "reviewing", preview_claimed_until: null });
    const token = drawn.data!.preview_token!;
    expect(token).toBeTruthy();

    // Uploaded where the page uploads, one image per size the channel takes.
    const folder = `${ws}/${post}/${token}`;
    const listed = await db.storage.from("previews").list(folder);
    expect((listed.data ?? []).map((file) => file.name).sort()).toEqual(["0-1.91x1.jpg", "0-1x1.jpg", "0-4x5.jpg"]);

    // The review was queued with them, as the page's submit queues it.
    const review = await db.from("jobs").select("payload, status").eq("dedupe_key", `review_post:${post}`).single();
    expect(review.data?.status).toBe("queued");
    expect(review.data?.payload).toMatchObject({ post_id: post, campaign_id: campaign, preview: token });
    expect(((review.data?.payload as { ratios: string[] }).ratios ?? []).sort()).toEqual(["1.91:1", "1:1", "4:5"]);

    await runQueued(`review_post:${post}`);
    const reviewed = await postRow(post);
    expect(["passed", "fixing"]).toContain(reviewed.data?.review_state);
    expect((reviewed.data?.review as { images?: number }).images).toBe(3);
    // The review deletes its images once its verdict is saved.
    expect((await db.storage.from("previews").list(folder)).data ?? []).toEqual([]);
  });

  it("is left for the page, unclaimed, when the server cannot draw it", async () => {
    const { campaign, post } = await designingPost();
    await run("design_post", { post_id: post, campaign_id: campaign });
    failServerDrawingForTests(true);
    await runQueued(`draw_post:${post}`);
    const left = await postRow(post);
    expect(left.data).toMatchObject({ review_state: "awaiting_preview", preview_claimed_until: null });
    expect((await db.from("jobs").select("id").eq("dedupe_key", `review_post:${post}`)).data).toEqual([]);
    // An open page can draw it straight away.
    expect((await owner.client.rpc("claim_preview", { post })).data).toHaveLength(1);
  });

  it("waits while an open page holds it, then leaves it to that page", async () => {
    const { campaign, post } = await designingPost();
    await run("design_post", { post_id: post, campaign_id: campaign });
    expect((await owner.client.rpc("claim_preview", { post })).data).toHaveLength(1);
    await expect(runQueued(`draw_post:${post}`)).rejects.toThrow(/Waiting to draw/);
    expect((await postRow(post)).data?.review_state).toBe("awaiting_preview");
  });
});
