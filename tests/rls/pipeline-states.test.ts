import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PermanentJobError, RetryLaterError, WaitForModelError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import { settle, type Job, type RunSummary } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { inRolledBackTransaction } from "./database";

// The AI pipeline's post states, held by the database and the job runner:
// a post the pipeline is still on is not a person's to change, a step that
// dies shows its post rather than failing the campaign, and what the review
// wrote about the graphic goes out only with the version that was approved.

const db = serviceClient();
let owner: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("pipeline-states");
  ws = await createWorkspace(owner, "Pipeline states");
});
afterAll(deleteCreatedUsers);

const summary = (): RunSummary => ({ done: 0, retried: 0, failed: 0, waiting: 0 });

async function campaignWith(state: string, status: "generating" | "ready" = "generating", extra: Record<string, unknown> = {}) {
  const campaign = await db
    .from("campaigns")
    .insert({ workspace_id: ws, name: "States", audience: "All", objective: "promotion", languages: ["en"], channels: ["instagram"], desired_action: "learn_more", status })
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
      headline: "Spring sale",
      caption: "Everything 20% off.",
      cta: "Shop now",
      slides: [],
      review_state: state,
      checked_at: new Date().toISOString(),
      image_text: { headline: "Spring", subline: "20% off", cta: "Shop", badge: "20% off" },
      alt_text: "A poster saying Spring, 20% off",
      ...extra,
    })
    .select("id")
    .single();
  if (post.error) throw post.error;
  return { campaign: campaign.data.id, post: post.data.id };
}

async function runningJob(type: Job["type"], payload: Record<string, unknown>) {
  const job = await db
    .from("jobs")
    .insert({ workspace_id: ws, type, payload: payload as never, status: "running", locked_at: new Date().toISOString(), attempts: 1 })
    .select("*")
    .single();
  if (job.error) throw job.error;
  return job.data as Job;
}

const edit = (post: string, headline: string, caption = "Everything 20% off.") =>
  owner.client.rpc("edit_post", { post, new_headline: headline, new_caption: caption, new_cta: "Shop now", new_link: "", new_hashtags: [], new_slides: [] });

describe("a post the pipeline is still on", () => {
  it("cannot be edited, redesigned, rewritten, submitted or approved", async () => {
    const { post } = await campaignWith("reviewing");
    expect((await edit(post, "Mine now")).error?.message).toBe("post_busy");
    expect((await owner.client.rpc("rewrite_post", { post, instruction: "" })).error?.message).toBe("post_busy");
    const design = { version: 1, template: "announcement", text: {}, frames: {} };
    expect((await owner.client.rpc("save_design", { post, design: design as never, base_revision: 0 })).error?.message).toBe("post_busy");
    expect((await owner.client.rpc("transition_post", { post, to_status: "in_review" })).error?.message).toBe("post_busy");
    expect((await owner.client.rpc("transition_post", { post, to_status: "approved" })).error?.message).toBe("post_busy");
  });

  it("is not drawn for review until its words are checked and final", async () => {
    const { post } = await campaignWith("awaiting_preview", "generating", { checked_at: null });
    expect((await owner.client.rpc("claim_preview", { post })).data).toEqual([]);
    await db.from("post_variants").update({ checked_at: new Date().toISOString(), busy: true }).eq("id", post);
    expect((await owner.client.rpc("claim_preview", { post })).data).toEqual([]);
    await db.from("post_variants").update({ busy: false }).eq("id", post);
    expect((await owner.client.rpc("claim_preview", { post })).data).toHaveLength(1);
  });
});

describe("a person's copy edit", () => {
  it("makes the graphic follow it and drops the old description of the graphic", async () => {
    const { post } = await campaignWith("passed", "ready");
    expect((await edit(post, "Summer sale")).error).toBeNull();
    const { data } = await db.from("post_variants").select("image_text, alt_text").eq("id", post).single();
    // The headline changed, so the graphic shows it; the rest still comes from the AI's words.
    expect(data).toEqual({ image_text: { subline: "20% off", cta: "Shop", badge: "20% off" }, alt_text: null });
  });

  it("leaves the graphic's words alone when only the hashtags change", async () => {
    const { post } = await campaignWith("passed", "ready");
    const kept = await owner.client.rpc("edit_post", {
      post,
      new_headline: "Spring sale",
      new_caption: "Everything 20% off.",
      new_cta: "Shop now",
      new_link: "",
      new_hashtags: ["spring"],
      new_slides: [],
    });
    expect(kept.error).toBeNull();
    const { data } = await db.from("post_variants").select("image_text, alt_text").eq("id", post).single();
    expect(data?.image_text).toEqual({ headline: "Spring", subline: "20% off", cta: "Shop", badge: "20% off" });
    expect(data?.alt_text).toBe("A poster saying Spring, 20% off");
  });
});

describe("the description of the graphic", () => {
  it("is frozen with the approved version", async () => {
    const { post } = await campaignWith("passed", "ready");
    const approved = await owner.client.rpc("transition_post", { post, to_status: "approved" });
    const version = (approved.data as { version_id: string }).version_id;
    // Changed afterwards (it cannot be, but a stray write must not reach what was approved).
    await db.from("post_variants").update({ alt_text: "Something else" }).eq("id", post);
    const { data } = await db.from("post_versions").select("snapshot").eq("id", version).single();
    expect((data?.snapshot as { post: { alt_text: string } }).post.alt_text).toBe("A poster saying Spring, 20% off");
  });
});

describe("a pipeline step that stops", () => {
  it("shows its post and has it checked, leaving the campaign generating, when its runner died on the last attempt", async () => {
    const { campaign, post } = await campaignWith("reviewing");
    await inRolledBackTransaction(async (pg) => {
      await pg.query(
        `insert into public.jobs (workspace_id, type, payload, status, locked_at, attempts, max_attempts)
         values ($1, 'review_post', jsonb_build_object('post_id', $2::text, 'campaign_id', $3::text), 'running', now() - interval '11 minutes', 5, 5)`,
        [ws, post, campaign],
      );
      await pg.query("select id from public.claim_jobs(1)");
      const shown = await pg.query("select review_state, revealed_at is not null as revealed from public.post_variants where id = $1", [post]);
      expect(shown.rows[0]).toEqual({ review_state: "attention", revealed: true });
      const status = await pg.query("select status from public.campaigns where id = $1", [campaign]);
      expect(status.rows[0]).toEqual({ status: "generating" });
      const check = await pg.query("select status from public.jobs where dedupe_key = $1", [`check_post:${post}`]);
      expect(check.rows).toHaveLength(1);
    });
  });

  it("never fails a campaign over its backgrounds", async () => {
    const { campaign } = await campaignWith("passed");
    await settle(db, await runningJob("generate_backgrounds", { campaign_id: campaign }), new PermanentJobError("No storage", "failed"), summary());
    await settle(db, await runningJob("generate_backgrounds", { campaign_id: campaign }), new WaitForModelError("No model"), summary());
    expect((await db.from("campaigns").select("status").eq("id", campaign).single()).data?.status).toBe("generating");
  });

  it("shows a generating campaign as waiting for AI when a post's step waits, and a later answer lets it finish", async () => {
    const { campaign, post } = await campaignWith("designing");
    await settle(db, await runningJob("design_post", { post_id: post, campaign_id: campaign }), new WaitForModelError("No model"), summary());
    expect((await db.from("campaigns").select("status").eq("id", campaign).single()).data?.status).toBe("needs_model");
    expect((await db.from("post_variants").select("waiting_for_model").eq("id", post).single()).data?.waiting_for_model).toBe(true);

    // The model answers (mock mode): the post is designed and reviewed, and the campaign is ready.
    await handlers.design_post({ db, job: await runningJob("design_post", { post_id: post, campaign_id: campaign }) });
    await handlers.review_post({ db, job: await runningJob("review_post", { post_id: post, campaign_id: campaign }) });
    const after = await db.from("post_variants").select("review_state, waiting_for_model").eq("id", post).single();
    expect(after.data?.waiting_for_model).toBe(false);
    expect(["passed", "attention", "fixing"]).toContain(after.data?.review_state);
    if (after.data?.review_state !== "fixing") {
      expect((await db.from("campaigns").select("status").eq("id", campaign).single()).data?.status).toBe("ready");
    }
  });
});

describe("a campaign waiting for AI", () => {
  it("stays shown as waiting while another post's step still waits", async () => {
    const { campaign, post: first } = await campaignWith("designing");
    await db.from("campaigns").update({ channels: ["instagram", "facebook"] }).eq("id", campaign);
    const second = await db
      .from("post_variants")
      // Waiting at another step than the first post: the first's design is shared, its review is its own.
      .insert({ workspace_id: ws, campaign_id: campaign, channel: "facebook", language: "en", headline: "Two", caption: "Second post.", cta: "Shop", slides: [], review_state: "reviewing", checked_at: new Date().toISOString() })
      .select("id")
      .single();
    if (second.error) throw second.error;
    await settle(db, await runningJob("design_post", { post_id: first, campaign_id: campaign }), new WaitForModelError("No model"), summary());
    await settle(db, await runningJob("review_post", { post_id: second.data.id, campaign_id: campaign }), new WaitForModelError("No model"), summary());
    const status = async () => (await db.from("campaigns").select("status").eq("id", campaign).single()).data?.status;
    expect(await status()).toBe("needs_model");

    await handlers.design_post({ db, job: await runningJob("design_post", { post_id: first, campaign_id: campaign }) });
    expect(await status()).toBe("needs_model");
    await handlers.review_post({ db, job: await runningJob("review_post", { post_id: second.data.id, campaign_id: campaign }) });
    expect(await status()).toBe("generating");
  });
});

describe("polishing", () => {
  it("fixes the words and the design in runs of their own, then sends the post to review", async () => {
    const issue = (fix: string, problem: string) => ({ area: fix === "redesign" ? "layout" : "copy", severity: "major", problem, fix, instruction: problem });
    const { campaign, post } = await campaignWith("fixing", "generating", {
      review_round: 1,
      review: { score: 4, issues: [issue("rewrite_copy", "The caption is flat."), issue("redesign", "The layout is crowded.")] },
    });
    const job = await db
      .from("jobs")
      .insert({
        workspace_id: ws,
        type: "polish_post",
        payload: { post_id: post, campaign_id: campaign },
        dedupe_key: `polish_post:${post}`,
        status: "running",
        locked_at: new Date().toISOString(),
        attempts: 1,
      })
      .select("*")
      .single();
    if (job.error) throw job.error;

    await handlers.polish_post({ db, job: job.data as Job });
    const afterText = await db.from("post_variants").select("review_state, review").eq("id", post).single();
    expect(afterText.data?.review_state).toBe("fixing");
    expect((afterText.data?.review as { issues: { fix: string }[] }).issues.map((left) => left.fix)).toEqual(["redesign"]);
    expect((await db.from("jobs").select("rerun").eq("id", job.data.id).single()).data?.rerun).toBe(true);

    // The runner runs it once more straight away, for the design.
    await db.rpc("finish_job", { job: job.data.id });
    const again = await db.from("jobs").update({ status: "running", locked_at: new Date().toISOString() }).eq("id", job.data.id).select("*").single();
    await handlers.polish_post({ db, job: again.data as Job });
    expect((await db.from("post_variants").select("review_state").eq("id", post).single()).data?.review_state).toBe("reviewing");
    expect((await db.from("designs").select("id").eq("post_variant_id", post)).data).toHaveLength(1);
  });
});

describe("a detail the owner left out", () => {
  it("is flagged again when it comes back after its flag was closed", async () => {
    const { campaign, post } = await campaignWith("passed", "ready", { caption: "Now only $49." });
    const fact = await db
      .from("facts")
      .insert({ workspace_id: ws, campaign_id: campaign, subject: "Serum", attribute: "price", value_text: "$49", value_number: 49, currency: "USD", status: "confirmed" } as never)
      .select("id")
      .single();
    if (fact.error) throw fact.error;
    await db.from("campaigns").update({ excluded_fact_ids: [fact.data.id] }).eq("id", campaign);
    const check = async () => handlers.check_post({ db, job: await runningJob("check_post", { post_id: post, campaign_id: campaign }) });
    const flag = async () => (await db.from("flags").select("status").eq("post_variant_id", post).eq("kind", "excluded_detail")).data;

    await check();
    expect(await flag()).toEqual([{ status: "open" }]);
    await db.from("post_variants").update({ caption: "Shop the new serum." }).eq("id", post);
    await check();
    expect(await flag()).toEqual([{ status: "resolved" }]);
    await db.from("post_variants").update({ caption: "Back at $49." }).eq("id", post);
    await check();
    expect(await flag()).toEqual([{ status: "open" }]);
  });
});

describe("a review waiting for its post's check", () => {
  it("waits a little longer each time, then shows the post as it is", async () => {
    const { campaign, post } = await campaignWith("reviewing", "generating", { checked_at: null });
    const job = await runningJob("review_post", { post_id: post, campaign_id: campaign });
    await expect(handlers.review_post({ db, job })).rejects.toBeInstanceOf(RetryLaterError);
    const saved = await db.from("jobs").select("payload").eq("id", job.id).single();
    expect((saved.data?.payload as { waiting_since?: string }).waiting_since).toBeTruthy();

    const long = { ...job, payload: { post_id: post, campaign_id: campaign, waiting_since: new Date(Date.now() - 11 * 60_000).toISOString() } };
    await handlers.review_post({ db, job: long as Job });
    expect((await db.from("post_variants").select("review_state").eq("id", post).single()).data?.review_state).toBe("attention");
  });
});

describe("generated backgrounds", () => {
  it("do not count against the workspace's storage", async () => {
    const before = (await owner.client.rpc("workspace_storage_bytes", { ws })).data as number;
    const path = `${ws}/generated/${crypto.randomUUID()}/0.png`;
    const added = await db.from("assets").insert({
      workspace_id: ws,
      bucket: "assets",
      storage_path: path,
      kind: "image",
      size_bytes: 5_000_000,
      tags: { role: "texture", generated: true, campaign: crypto.randomUUID() },
    });
    expect(added.error).toBeNull();
    expect((await owner.client.rpc("workspace_storage_bytes", { ws })).data).toBe(before);
    await db.from("assets").delete().eq("storage_path", path);
  });
});
