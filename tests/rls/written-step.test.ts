import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentInput, EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { mockEmbedding } from "@/lib/ai/mock";
import { RetryLaterError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Posts written by AI, read by a person before anything is designed: posts
// wait in 'written' once checked, every sentence is checked against the facts
// first (the AI rewrites what nothing backs), and "Design these posts" sends
// them on. In mock mode a sentence saying "guaranteed" counts as unsupported.

const db = serviceClient();
let owner: TestUser;
let outsider: TestUser;

beforeAll(async () => {
  owner = await createUser("written");
  outsider = await createUser("written-outsider");
});
afterAll(deleteCreatedUsers);

async function factSource(ws: string) {
  const facts = [
    { attribute: "feature", subject: "Pasta Weekends", value_text: "See how bronze-cut fresh pasta is made at the Seongsu shop" },
    { attribute: "feature", subject: "Flour", value_text: "Korean wheat from Jeolla-do blended with Italian durum semolina" },
    { attribute: "location", subject: "Seongsu shop", value_text: "28 Seongsu-ro 7-gil, Seongdong-gu, Seoul" },
  ];
  const text = facts.map((fact) => `${fact.subject}: ${fact.value_text}`).join("\n");
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title: "Fact sheet", status: "ready" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const chunk = await db
    .from("source_chunks")
    .insert({
      workspace_id: ws,
      source_id: source.data.id,
      ordinal: 0,
      content: text,
      embedding: JSON.stringify(mockEmbedding(documentInput("Fact sheet", text), EMBEDDING_DIMENSIONS)),
    })
    .select("id")
    .single();
  if (chunk.error) throw chunk.error;
  const inserted = await db
    .from("facts")
    .insert(facts.map((fact) => ({ workspace_id: ws, source_id: source.data.id, chunk_id: chunk.data.id, status: "confirmed", ...fact }) as never));
  if (inserted.error) throw inserted.error;
  return source.data.id;
}

/** Runs this workspace's queued jobs here until none are left; with `only`, just those kinds. */
async function drain(ws: string, only?: string[]) {
  for (let round = 0; round < 80; round++) {
    const { data: queued } = await db.from("jobs").select("*").eq("workspace_id", ws).eq("status", "queued").order("created_at");
    const jobs = (queued ?? []).filter((job) => !only || only.includes(job.type));
    if (!jobs.length) return;
    for (const job of jobs) {
      const claimed = await db
        .from("jobs")
        .update({ status: "running", locked_at: new Date().toISOString(), attempts: job.attempts + 1 })
        .eq("id", job.id)
        .eq("status", "queued")
        .select("*");
      if (!claimed.data?.length) continue;
      try {
        await handlers[job.type]({ db, job: claimed.data[0] as Job });
      } catch (error) {
        if (error instanceof RetryLaterError) {
          await db.from("jobs").update({ status: "queued", locked_at: null }).eq("id", job.id);
          continue;
        }
        throw error;
      }
      await db.from("jobs").update({ status: "done", locked_at: null }).eq("id", job.id);
    }
  }
  throw new Error("Jobs kept coming");
}

async function campaign(ws: string, source: string) {
  const { data, error } = await owner.client.rpc("create_campaign", {
    ws,
    campaign_name: "Pasta Weekends",
    campaign_audience: "Pasta lovers in Seoul",
    campaign_objective: "awareness",
    campaign_objective_details: "",
    campaign_languages: ["en"],
    campaign_channels: ["bluesky", "linkedin"],
    campaign_action: "visit",
    campaign_link: "https://example.test/pasta",
    campaign_message: "See how bronze-cut fresh pasta is made",
    source_ids: [source],
  } as never);
  if (error) throw error;
  return data as string;
}

const posts = async (id: string) =>
  (await db.from("post_variants").select("*").eq("campaign_id", id).order("channel")).data ?? [];
const queued = async (ws: string, type: string) =>
  (await db.from("jobs").select("payload").eq("workspace_id", ws).eq("type", type as never).eq("status", "queued")).data ?? [];
const edit = (post: string, caption: string) =>
  owner.client.rpc("edit_post", { post, new_headline: "Pasta Weekends", new_caption: caption, new_cta: "Visit us", new_link: "", new_hashtags: [], new_slides: [] });

/** A paused workspace whose campaign has written its post's options, waiting for a person to pick one. */
async function optionsCampaign() {
  const ws = await createWorkspace(owner, "Written", { pauseAfterWriting: true });
  const source = await factSource(ws);
  const id = await campaign(ws, source);
  await drain(ws);
  return { ws, id };
}

/**
 * Posts written from the picked option and checked, then held as written
 * (as a campaign waiting for a person holds them), for the tests of what a
 * person may do to a written post.
 */
async function writtenCampaign() {
  const { ws, id } = await optionsCampaign();
  expect((await owner.client.rpc("choose_campaign_option", { campaign: id, choice: 0 })).error).toBeNull();
  await drain(ws, ["generate_campaign", "transcreate_campaign", "check_post", "check_copy", "rewrite_post"]);
  await db.from("jobs").delete().eq("workspace_id", ws).eq("type", "design_post");
  await db.from("campaigns").update({ written_released_at: null }).eq("id", id);
  await db.from("post_variants").update({ review_state: "written" }).eq("campaign_id", id);
  return { ws, id };
}

describe("a campaign's post", () => {
  it("is offered as a few options, and the one a person picks goes on every channel", async () => {
    const { ws, id } = await optionsCampaign();
    const row = (await db.from("campaigns").select("status, stage, pause_after_writing, options, chosen_option").eq("id", id).single()).data!;
    expect(row).toMatchObject({ status: "generating", stage: "written", pause_after_writing: true, chosen_option: null });
    const options = row.options as { headline: string; caption: string; imageText: { headline: string } }[];
    expect(options.length).toBeGreaterThanOrEqual(1);
    expect(options.length).toBeLessThanOrEqual(3);
    // Nothing is written for the channels until one is picked.
    expect(await posts(id)).toEqual([]);

    expect((await outsider.client.rpc("choose_campaign_option", { campaign: id, choice: 0 })).error?.message).toBe("not_allowed");
    expect((await owner.client.rpc("choose_campaign_option", { campaign: id, choice: 9 })).error?.message).toBe("invalid_choice");
    const pick = options.length - 1;
    expect((await owner.client.rpc("choose_campaign_option", { campaign: id, choice: pick })).error).toBeNull();
    await drain(ws);

    expect((await db.from("campaigns").select("status, chosen_option").eq("id", id).single()).data).toEqual({ status: "ready", chosen_option: pick });
    const written = await posts(id);
    expect(written).toHaveLength(2);
    // One post, one look: the same headline and words for the graphic on every channel.
    for (const post of written) {
      expect(post.headline).toBe(options[pick]!.headline);
      expect((post.image_text as { headline: string }).headline).toBe(options[pick]!.imageText.headline);
    }
    expect((await owner.client.rpc("choose_campaign_option", { campaign: id, choice: 0 })).error?.message).toBe("campaign_busy");
  });

  it("takes the first option by itself where the workspace skips the step, and the skip is remembered", async () => {
    const { ws, id } = await optionsCampaign();
    expect((await owner.client.rpc("choose_campaign_option", { campaign: id, choice: 0, skip_next_time: true })).error).toBeNull();
    expect((await db.from("workspaces").select("review_written_posts").eq("id", ws).single()).data?.review_written_posts).toBe(false);
    await drain(ws);

    const source = (await db.from("sources").select("id").eq("workspace_id", ws).single()).data!.id;
    const next = await campaign(ws, source);
    expect((await db.from("campaigns").select("pause_after_writing").eq("id", next).single()).data?.pause_after_writing).toBe(false);
    await drain(ws);
    expect((await db.from("campaigns").select("status, chosen_option").eq("id", next).single()).data).toEqual({ status: "ready", chosen_option: 0 });
  });

  it("written can be edited and rewritten while it waits, but not submitted or approved", async () => {
    const { ws, id } = await writtenCampaign();
    const [post] = await posts(id);
    expect((await edit(post!.id, "Bronze-cut fresh pasta, made in Seongsu.")).error).toBeNull();
    const edited = (await db.from("post_variants").select("checked_at, statements_checked_at, statement_rounds").eq("id", post!.id).single()).data!;
    // Checked again, and the person's words are only ever flagged, never rewritten by the AI.
    expect(edited).toMatchObject({ checked_at: null, statements_checked_at: null, statement_rounds: 2 });
    expect((await queued(ws, "check_post")).map((job) => (job.payload as { post_id: string }).post_id)).toContain(post!.id);
    await drain(ws);
    expect((await db.from("post_variants").select("review_state").eq("id", post!.id).single()).data?.review_state).toBe("written");

    expect((await owner.client.rpc("rewrite_post", { post: post!.id, instruction: "Shorter" })).error).toBeNull();
    expect((await owner.client.rpc("transition_post", { post: post!.id, to_status: "in_review" })).error?.message).toBe("post_busy");
    expect((await owner.client.rpc("transition_post", { post: post!.id, to_status: "approved" })).error?.message).toBe("post_busy");
    const design = { version: 1, template: "announcement", text: {}, frames: {} };
    expect((await owner.client.rpc("save_design", { post: post!.id, design: design as never, base_revision: 0 })).error?.message).toBe("post_busy");
  });
});

describe("sentences the facts do not back", () => {
  it("are rewritten by the AI before the post is shown", async () => {
    const { ws, id } = await writtenCampaign();
    const [post] = await posts(id);
    // As if the writer had added a promise no fact makes.
    await db
      .from("post_variants")
      .update({ caption: `${post!.caption}\nResults guaranteed.`, statements_checked_at: null, statement_rounds: 0 })
      .eq("id", post!.id);
    await db.rpc("enqueue_job", { ws, job: "check_copy", job_payload: { post_id: post!.id, campaign_id: id }, key: `check_copy:${post!.id}` });
    await drain(ws);
    const after = (await db.from("post_variants").select("caption, statement_rounds, statements_checked_at, review_state").eq("id", post!.id).single()).data!;
    expect(after.statement_rounds).toBe(1);
    expect(after.caption).not.toContain("guaranteed");
    expect(after.statements_checked_at).not.toBeNull();
    expect(after.review_state).toBe("written");
    const open = await db.from("flags").select("id").eq("post_variant_id", post!.id).eq("status", "open").eq("kind", "unverified_claim");
    expect(open.data).toEqual([]);
  });

  it("in a person's own words are flagged, can be kept, and are not flagged again", async () => {
    const { ws, id } = await writtenCampaign();
    const [post] = await posts(id);
    expect((await edit(post!.id, "Bronze-cut fresh pasta, made in Seongsu. Results guaranteed.")).error).toBeNull();
    await drain(ws);
    const after = (await db.from("post_variants").select("caption").eq("id", post!.id).single()).data!;
    expect(after.caption).toContain("Results guaranteed.");
    const flags = (await db.from("flags").select("id, field, detail, status").eq("post_variant_id", post!.id).eq("kind", "unverified_claim")).data!;
    expect(flags).toEqual([expect.objectContaining({ field: "Results guaranteed.", status: "open", detail: expect.objectContaining({ kind: "statement", part: "caption" }) })]);

    // Kept: checked again, it stays kept.
    expect((await owner.client.rpc("resolve_flag", { flag: flags[0]!.id })).error).toBeNull();
    await db.from("post_variants").update({ statements_checked_at: null }).eq("id", post!.id);
    await db.rpc("enqueue_job", { ws, job: "check_copy", job_payload: { post_id: post!.id, campaign_id: id }, key: `check_copy:${post!.id}` });
    await drain(ws);
    const again = await db.from("flags").select("id").eq("post_variant_id", post!.id).eq("status", "open").eq("kind", "unverified_claim");
    expect(again.data).toEqual([]);
  });

  it("can be removed: a caption sentence is cut and the post checked again", async () => {
    const { ws, id } = await writtenCampaign();
    const [post] = await posts(id);
    expect((await edit(post!.id, "Bronze-cut fresh pasta, made in Seongsu. Results guaranteed. Come see where it's made.")).error).toBeNull();
    await drain(ws);
    const flag = (await db.from("flags").select("id").eq("post_variant_id", post!.id).eq("status", "open").eq("field", "Results guaranteed.").single()).data!;

    expect((await outsider.client.rpc("remove_statement", { flag: flag.id })).error?.message).toBe("not_allowed");
    expect((await owner.client.rpc("remove_statement", { flag: flag.id })).error).toBeNull();
    const cut = (await db.from("post_variants").select("caption, checked_at, statements_checked_at").eq("id", post!.id).single()).data!;
    expect(cut.caption).toBe("Bronze-cut fresh pasta, made in Seongsu. Come see where it's made.");
    expect(cut).toMatchObject({ checked_at: null, statements_checked_at: null });
    expect((await db.from("flags").select("status, resolution_value").eq("id", flag.id).single()).data).toEqual({ status: "resolved", resolution_value: "removed" });
    expect((await queued(ws, "check_post")).map((job) => (job.payload as { post_id: string }).post_id)).toContain(post!.id);
    await drain(ws);
  });

  it("outside the caption are not cut by hand", async () => {
    const { id } = await writtenCampaign();
    const [post] = await posts(id);
    const inserted = await db
      .from("flags")
      .insert({ workspace_id: post!.workspace_id, campaign_id: id, post_variant_id: post!.id, kind: "unverified_claim", field: post!.headline, detail: { kind: "statement", part: "headline" } })
      .select("id")
      .single();
    expect((await owner.client.rpc("remove_statement", { flag: inserted.data!.id })).error?.message).toBe("cannot_remove");
  });
});
