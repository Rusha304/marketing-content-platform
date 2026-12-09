import { MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { ChainLink } from "@/lib/ai/models";
import { allowedNumbers } from "@/lib/analytics/phrase";
import type { Evidence } from "@/lib/analytics/recommend";
import { setRecommendationDepsForTests } from "@/lib/jobs/handlers/recommendations";
import { encrypt } from "@/lib/security/crypto";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { createCampaign, drain, factSource } from "./insights-helpers";

const db = serviceClient();
let owner: TestUser;
let editor: TestUser;
let reviewer: TestUser;
let outsider: TestUser;
let ws: string;
let otherWs: string;

async function connect(workspace: string, provider: "instagram" | "facebook") {
  const { data, error } = await owner.client.rpc("connect_social_account", {
    ws: workspace,
    account_provider: provider,
    account_external_id: `mock-${provider}-${crypto.randomUUID()}`,
    account_display_name: provider,
    account_handle: null as unknown as string,
    access_enc: encrypt("token"),
    refresh_enc: null as unknown as string,
    access_expires: new Date(Date.now() + 86_400_000).toISOString(),
    refresh_expires: null as unknown as string,
    account_scopes: [],
    account_meta: { mock: true },
  });
  if (error) throw error;
  return data as string;
}

async function syncAll(workspace: string) {
  const { data } = await db.from("social_accounts").select("id").eq("workspace_id", workspace).eq("status", "active");
  for (const account of data ?? []) {
    await db.rpc("enqueue_job", { ws: workspace, job: "sync_account_media", job_payload: { account: account.id }, key: `sync_account_media:${account.id}` });
  }
  await drain(workspace);
}

async function recommendations(workspace: string) {
  const { data, error } = await db.from("recommendations").select("*").eq("workspace_id", workspace).order("key");
  if (error) throw error;
  return data;
}

beforeAll(async () => {
  [owner, editor, reviewer, outsider] = await Promise.all([
    createUser("strategy-owner"),
    createUser("strategy-editor"),
    createUser("strategy-reviewer"),
    createUser("strategy-outsider"),
  ]);
  ws = await createWorkspace(owner, "Strategies");
  await addMember(owner, ws, editor, "editor");
  await addMember(owner, ws, reviewer, "reviewer");
  otherWs = await createWorkspace(outsider, "Other");
  await connect(ws, "instagram");
  await connect(ws, "facebook");
  // The sync queues the recommendation job once the metrics are in.
  await syncAll(ws);
});
afterAll(deleteCreatedUsers);
afterEach(() => setRecommendationDepsForTests({}));

describe("saved strategies", () => {
  it("are saved and changed by owners and editors, and read by every member", async () => {
    const { data: id, error } = await editor.client.rpc("save_strategy", {
      ws,
      strategy: null as unknown as string,
      strategy_name: "Korean evenings",
      strategy_definition: { languages: ["ko"], dayparts: ["evening"] },
    });
    expect(error).toBeNull();
    expect((await owner.client.rpc("save_strategy", { ws, strategy: id!, strategy_name: "Korean evening reels", strategy_definition: { languages: ["ko"], mediaKinds: ["reel"] } })).error).toBeNull();
    const read = await reviewer.client.from("strategies").select("name, definition").eq("id", id!).single();
    expect(read.data).toEqual({ name: "Korean evening reels", definition: { languages: ["ko"], mediaKinds: ["reel"] } });
    expect((await outsider.client.from("strategies").select("id").eq("workspace_id", ws)).data).toEqual([]);
    const audit = await db.from("audit_log").select("action").eq("entity_id", id!);
    expect(audit.data!.map((row) => row.action)).toEqual(["strategy.saved", "strategy.saved"]);
  });

  it("refuse reviewers, outsiders and definitions outside the known dimensions", async () => {
    const save = (user: TestUser, definition: unknown, workspace = ws) =>
      user.client.rpc("save_strategy", { ws: workspace, strategy: null as unknown as string, strategy_name: "x", strategy_definition: definition as never });
    expect((await save(reviewer, {})).error?.code).toBe("42501");
    expect((await save(outsider, {})).error?.code).toBe("42501");
    expect((await save(owner, { secret: ["x"] })).error?.code).toBe("23514");
    expect((await save(owner, { languages: "ko" })).error?.code).toBe("23514");
    expect((await save(owner, { languages: Array.from({ length: 21 }, () => "en") })).error?.code).toBe("23514");
    // Someone else's strategy cannot be changed by naming it.
    const { data: theirs } = await outsider.client.rpc("save_strategy", { ws: otherWs, strategy: null as unknown as string, strategy_name: "Theirs", strategy_definition: {} });
    expect((await owner.client.rpc("save_strategy", { ws, strategy: theirs!, strategy_name: "Mine now", strategy_definition: {} })).error?.message).toBe("not_found");
    expect((await owner.client.rpc("delete_strategy", { strategy: theirs! })).error?.code).toBe("42501");
  });
});

describe("recommendations", () => {
  it("are computed from the imported results and find the planted effects", async () => {
    // Each account's sync computes again, so a card can drop out of the eight shown (stale) as more data arrives.
    const recs = (await recommendations(ws)).filter((rec) => rec.status === "active");
    const byKey = new Map(recs.map((rec) => [rec.key, rec]));
    const entertaining = byKey.get("views:content_type=entertaining&language=ko") ?? byKey.get("views:content_type=entertaining");
    expect(entertaining).toMatchObject({ kind: "do_more", status: "active", phrased_by: "template" });
    expect((entertaining!.evidence as unknown as Evidence).n).toBeGreaterThanOrEqual(8);
    expect(byKey.get("views:content_type=promotional")).toMatchObject({ kind: "do_less" });
    expect(byKey.get("engagement:content_type=informative")).toMatchObject({ kind: "do_more" });
  });

  it("are read by members only, and changed only through the functions", async () => {
    expect((await reviewer.client.from("recommendations").select("id").eq("workspace_id", ws)).data!.length).toBeGreaterThan(0);
    expect((await outsider.client.from("recommendations").select("id").eq("workspace_id", ws)).data).toEqual([]);
    const [rec] = await recommendations(ws);
    expect((await owner.client.from("recommendations").update({ kind: "do_less" }).eq("id", rec!.id).select("id")).data ?? []).toEqual([]);
  });

  it("stay dismissed when computed again", async () => {
    const [rec] = await recommendations(ws);
    expect((await reviewer.client.rpc("dismiss_recommendation", { recommendation: rec!.id })).error?.code).toBe("42501");
    expect((await editor.client.rpc("dismiss_recommendation", { recommendation: rec!.id })).error).toBeNull();
    const before = await db.from("recommendations").select("computed_at").eq("id", rec!.id).single();
    expect((await owner.client.rpc("refresh_recommendations", { ws })).error).toBeNull();
    await drain(ws);
    // Left as it was: a dismissed card is not recomputed, and does not take one of the eight places.
    const again = await db.from("recommendations").select("status, computed_at").eq("id", rec!.id).single();
    expect(again.data).toEqual({ status: "dismissed", computed_at: before.data!.computed_at });
    const active = (await recommendations(ws)).filter((row) => row.status === "active");
    expect(active.length).toBeGreaterThan(0);
    expect(active.length).toBeLessThanOrEqual(8);
  });

  it("can be refreshed by owners and editors only, a few times an hour", async () => {
    expect((await reviewer.client.rpc("refresh_recommendations", { ws })).error?.code).toBe("42501");
    expect((await outsider.client.rpc("refresh_recommendations", { ws })).error?.code).toBe("42501");
    let limited = false;
    for (let i = 0; i < 6 && !limited; i++) limited = (await editor.client.rpc("refresh_recommendations", { ws })).error?.message === "rate_limited";
    expect(limited).toBe(true);
  });
});

const reply = (value: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(value) }],
  finishReason: { unified: "stop" as const, raw: undefined },
  usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 5, text: 5, reasoning: 0 } },
  warnings: [],
});

async function recomputeWith(model: MockLanguageModelV4, workspace: string) {
  const chain: ChainLink[] = [{ provider: "google", model: `phrase-${crypto.randomUUID()}` }];
  setRecommendationDepsForTests({ router: { chain, model: () => model, mockMode: false } });
  // Forget earlier wording so every card is phrased again.
  await db.from("recommendations").delete().eq("workspace_id", workspace);
  await db.rpc("enqueue_job", { ws: workspace, job: "compute_recommendations", job_payload: {}, key: `compute_recommendations:${workspace}` });
  await drain(workspace, ["compute_recommendations"]);
  return (await recommendations(workspace)).filter((rec) => rec.status === "active");
}

describe("model wording", () => {
  it("is kept when every number in it is one of the evidence's", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        const input = JSON.parse(String((options.prompt.at(-1)!.content[0] as { text: string }).text));
        return reply({
          en: { headline: "A pattern worth repeating", body: `Across ${input.posts} posts these drew ${input.lift} the usual views. A correlation, not proof.` },
          ko: { headline: "반복해 볼 만한 패턴", body: `게시물 ${input.posts}개에서 평소의 ${input.lift} 조회수를 기록했어요.` },
        });
      },
    });
    const recs = await recomputeWith(model, ws);
    const phrased = recs.filter((rec) => rec.phrased_by === "model");
    expect(phrased.length).toBeGreaterThan(0);
    expect(phrased.length).toBeLessThanOrEqual(3);
  });

  it("falls back to the template when a number does not match, asking the model only a few times a run", async () => {
    let calls = 0;
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        calls++;
        return reply({
          en: { headline: "Huge win", body: "These posts drew 7.5x the usual views." },
          ko: { headline: "큰 성과", body: "평소보다 7.5배 많은 조회수예요." },
        });
      },
    });
    const recs = await recomputeWith(model, ws);
    expect(recs.length).toBeGreaterThan(3);
    expect(recs.every((rec) => rec.phrased_by === "template" && JSON.stringify(rec.phrasing) === "{}")).toBe(true);
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThanOrEqual(3);
  });

  it("allows only the evidence's own numbers", () => {
    const evidence: Evidence = { metric: "views", n: 11, maturing: 1, median: 2.34, low: 1.8, high: 3.1, shrunk: 2.0, p: 0.001, confidence: "strong", itemIds: [], slots: [{ weekday: 5, hour: 19 }], from: "", to: "" };
    const { numbers, percents } = allowedNumbers(evidence);
    expect(numbers).toEqual(expect.arrayContaining([11, 1, 2.3, 2.34, 1.8, 3.1]));
    // Only what the model is given: not the slot hours, nor the 14- and 60-day windows.
    expect(numbers).not.toEqual(expect.arrayContaining([19]));
    expect(numbers).not.toContain(14);
    expect(percents).toEqual(expect.arrayContaining([134, 80, 234]));
  });
});

describe("a campaign started from a recommendation", () => {
  it("links to it, carries the content type on every post, and later shows what it did", async () => {
    const recs = await recommendations(ws);
    const rec = recs.find((row) => row.kind === "do_more" && (row.value as Record<string, string>).content_type)!;
    const type = (rec.value as Record<string, string>).content_type;
    const source = await factSource(ws);
    const campaign = await createCampaign(owner, ws, [source], { campaign_content_type: type, recommendation: rec.id });
    await drain(ws, ["generate_campaign", "transcreate_campaign", "check_post", "check_copy"]);
    expect((await db.from("campaigns").select("recommendation_id, content_type").eq("id", campaign).single()).data).toEqual({ recommendation_id: rec.id, content_type: type });
    const posts = await db.from("post_variants").select("content_type, content_type_source").eq("campaign_id", campaign);
    expect(posts.data!.length).toBeGreaterThan(0);
    expect(posts.data!.every((post) => post.content_type === type && post.content_type_source === "campaign")).toBe(true);

    // The first run after the campaign starts keeps the card's estimate as the prediction.
    await db.rpc("enqueue_job", { ws, job: "compute_recommendations", job_payload: {}, key: `compute_recommendations:${ws}` });
    await drain(ws, ["compute_recommendations"]);
    const first = await db.from("recommendations").select("actual, evidence").eq("id", rec.id).single();
    const predicted = (first.data!.evidence as unknown as Evidence).shrunk;
    expect(first.data?.actual).toMatchObject({ n: 0, campaigns: 1, predicted });

    // Its posts, published three weeks ago, have matured.
    const [account] = (await db.from("social_accounts").select("id").eq("workspace_id", ws).eq("provider", "instagram")).data!;
    const published = new Date(Date.now() - 21 * 86_400_000).toISOString();
    for (let i = 0; i < 2; i++) {
      const inserted = await db.from("content_items").insert({ workspace_id: ws, origin: "app_post", social_account_id: account!.id, provider: "instagram", external_id: `app-${campaign}-${i}`, campaign_id: campaign, media_kind: "image", published_at: published, latest_views: 4000, latest_likes: 300, latest_saves: 40 });
      expect(inserted.error).toBeNull();
    }
    await db.rpc("enqueue_job", { ws, job: "compute_recommendations", job_payload: {}, key: `compute_recommendations:${ws}` });
    await drain(ws, ["compute_recommendations"]);
    const after = await db.from("recommendations").select("actual").eq("id", rec.id).single();
    // The card's estimate now takes in these results; the prediction does not move with it.
    expect(after.data?.actual).toMatchObject({ n: 2, campaigns: 1, predicted });
  });

  it("refuses another workspace's recommendation", async () => {
    const [rec] = await recommendations(ws);
    const { error } = await outsider.client.rpc("create_campaign", {
      ws: otherWs,
      campaign_name: "x",
      campaign_audience: "y",
      campaign_objective: "promotion",
      campaign_objective_details: "",
      campaign_languages: ["en"],
      campaign_channels: ["bluesky"],
      campaign_action: "buy",
      campaign_link: "",
      campaign_message: "",
      source_ids: [],
      recommendation: rec!.id,
    });
    expect(error?.message).toBe("invalid_recommendation");
  });
});

describe("experiments", () => {
  const start = (user: TestUser, types: string[], names = types.map((type) => `Autumn: ${type}`), workspace = ws) =>
    user.client.rpc("start_experiment", {
      ws: workspace,
      experiment_name: "Autumn test",
      arm_types: types as never,
      arm_names: names,
      campaign_audience: "Parents",
      campaign_objective: "promotion",
      campaign_objective_details: "",
      campaign_languages: ["en"],
      campaign_channels: ["instagram"],
      campaign_action: "book",
      campaign_link: "",
      campaign_message: "",
      source_ids: [],
    });

  it("creates one campaign per content type from the same brief", async () => {
    const { data: id, error } = await start(editor, ["entertaining", "informative", "behind_the_scenes"]);
    expect(error).toBeNull();
    const arms = await db.from("experiment_arms").select("id, content_type, position, campaign_id").eq("experiment_id", id!).order("position");
    expect(arms.data!.map((arm) => arm.content_type)).toEqual(["entertaining", "informative", "behind_the_scenes"]);
    for (const arm of arms.data!) {
      const campaign = await db.from("campaigns").select("name, audience, content_type, experiment_arm_id, channels").eq("id", arm.campaign_id!).single();
      expect(campaign.data).toMatchObject({ audience: "Parents", content_type: arm.content_type, experiment_arm_id: arm.id, channels: ["instagram"], name: `Autumn: ${arm.content_type}` });
    }
    expect((await reviewer.client.from("experiment_arms").select("id").eq("experiment_id", id!)).data).toHaveLength(3);
    expect((await outsider.client.from("experiments").select("id").eq("id", id!)).data).toEqual([]);
    expect((await reviewer.client.rpc("end_experiment", { experiment: id! })).error?.code).toBe("42501");
    expect((await owner.client.rpc("end_experiment", { experiment: id! })).error).toBeNull();
    expect((await db.from("experiments").select("status").eq("id", id!).single()).data?.status).toBe("complete");
  });

  it("needs two to four different types, and owners or editors", async () => {
    expect((await start(owner, ["entertaining"])).error?.message).toBe("invalid_arms");
    expect((await start(owner, ["entertaining", "entertaining"])).error?.message).toBe("invalid_arms");
    expect((await start(owner, ["entertaining", "informative", "promotional", "announcement", "interactive"])).error?.message).toBe("invalid_arms");
    expect((await start(owner, ["entertaining", "informative"], ["Only one name"])).error?.message).toBe("invalid_arms");
    expect((await start(reviewer, ["entertaining", "informative"])).error?.code).toBe("42501");
    expect((await start(outsider, ["entertaining", "informative"])).error?.code).toBe("42501");
    // Nothing half-made is left behind.
    expect((await db.from("experiments").select("id").eq("workspace_id", ws).eq("status", "running")).data).toEqual([]);
  });
});
