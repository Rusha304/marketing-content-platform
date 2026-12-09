import { MockLanguageModelV4 } from "ai/test";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ArtAnswer } from "@/lib/ai/schemas";
import { savedContext } from "@/lib/campaigns/context";
import { readDesign } from "@/lib/design/document";
import { compositionKey, Composition, lookKey } from "@/lib/design/layout/schema";
import { handlers } from "@/lib/jobs/handlers";
import { layoutKey } from "@/lib/jobs/handlers/layouts";
import { setPipelineDepsForTests } from "@/lib/jobs/handlers/pipeline";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// The art director composes each post's layout (lib/design/layout). In mock
// mode a campaign's posts each get one, no two alike; a post no photo fits
// gets an illustration made for it, which no other post is offered and which
// the sweep of generated images leaves alone while anything draws it.

const db = serviceClient();
let owner: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("composed-layouts");
  ws = await createWorkspace(owner, "Composed layouts");
});
afterAll(deleteCreatedUsers);

const CHANNELS = ["instagram", "facebook", "linkedin", "bluesky"] as const;
const LANGUAGES = ["en", "ko"] as const;

async function campaignWithPosts(name: string) {
  const campaign = await db
    .from("campaigns")
    .insert({
      workspace_id: ws,
      name,
      audience: "Skincare fans",
      objective: "promotion",
      languages: [...LANGUAGES],
      channels: [...CHANNELS],
      desired_action: "buy",
      status: "generating",
      tone: "warm",
    })
    .select("*")
    .single();
  if (campaign.error) throw campaign.error;
  const posts = await db
    .from("post_variants")
    .insert(
      LANGUAGES.flatMap((language) =>
        CHANNELS.map((channel) => ({
          workspace_id: ws,
          campaign_id: campaign.data.id,
          channel,
          language,
          headline: `Glow serum for ${channel}`,
          caption: "Our new serum brightens skin in four weeks.",
          cta: "Shop now",
          slides: [],
          review_state: "designing",
          checked_at: new Date().toISOString(),
          image_text: { headline: "Glow in 4 weeks", subline: "The new serum", cta: "Shop now", badge: null },
          concept: { angle: "results", hook: "Four weeks", visual: "A dewy leaf in morning light" },
        })),
      ),
    )
    .select("id");
  if (posts.error) throw posts.error;
  return { campaign: campaign.data, posts: posts.data.map((post) => post.id) };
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

const design = (campaign: string, post: string) => async () =>
  handlers.design_post({ db, job: await runningJob("design_post", { post_id: post, campaign_id: campaign }) });

async function layouts(posts: string[]) {
  const { data, error } = await db.from("designs").select("post_variant_id, scene, template_key, fingerprint").in("post_variant_id", posts);
  if (error) throw error;
  return data.map((row) => ({ post: row.post_variant_id, fingerprint: row.fingerprint, doc: readDesign(row.scene, row.template_key as never) }));
}

describe("a campaign's composed layouts", () => {
  let campaign: string;
  let posts: string[];

  beforeAll(async () => {
    const made = await campaignWithPosts("Layouts");
    campaign = made.campaign.id;
    posts = made.posts;
    // Two one after the other, the rest side by side as the job runner runs them.
    for (const post of posts.slice(0, 2)) await design(campaign, post)();
    await Promise.all(posts.slice(2).map((post) => design(campaign, post)()));
  }, 60_000);

  it("gives every post a layout, kept with the template as its fallback", async () => {
    const designs = await layouts(posts);
    expect(designs).toHaveLength(posts.length);
    for (const { doc } of designs) {
      expect(Composition.safeParse(doc.layout).success).toBe(true);
      expect(doc.template).toBeTruthy();
    }
  });

  it("gives the campaign one look: its first post's layout, shared by every post", async () => {
    const designs = await layouts(posts);
    const lead = designs.find(({ post }) => post === posts[0])!;
    for (const { doc } of designs) {
      expect(compositionKey(doc.layout!)).toBe(compositionKey(lead.doc.layout!));
      expect(doc.art).toEqual(lead.doc.art);
    }
    // Only the first post holds the campaign's layout key; the database keeps it unique among campaigns' posts.
    const { data } = await db.from("post_variants").select("id, layout_key").eq("campaign_id", campaign);
    const held = new Map((data ?? []).map((row) => [row.id, row.layout_key]));
    expect(held.get(posts[0]!)).toBe(lookKey(lead.doc.layout!));
    for (const post of posts.slice(1)) expect(held.get(post)).toBeNull();
  });

  it("refuses a second post of the campaign the key another holds", async () => {
    const { data } = await db.from("post_variants").select("id, layout_key").eq("campaign_id", campaign);
    const holder = data!.find((row) => row.layout_key !== null)!;
    const other = data!.find((row) => row.id !== holder.id)!;
    const clash = await db.from("post_variants").update({ layout_key: holder.layout_key }).eq("id", other.id);
    expect(clash.error?.code).toBe("23505");
  });

  it("makes an illustration for the campaign's first post when no photo fits, which every post then shows", async () => {
    const designs = await layouts(posts);
    const pictured = designs.filter(({ doc }) => doc.layout!.photo.placement !== "none");
    const lead = posts[0]!;
    const { data: rows } = await db.from("post_variants").select("id, asset_id").in("id", posts);
    const assetOf = new Map((rows ?? []).map((row) => [row.id, row.asset_id]));
    for (const { post } of pictured) {
      expect(assetOf.get(post)).toBe(assetOf.get(lead));
      const asset = await db.from("assets").select("id, bucket, storage_path, tags, source_id").eq("id", assetOf.get(post)!).single();
      expect(asset.data).toMatchObject({
        bucket: "assets",
        source_id: null,
        storage_path: `${ws}/generated/${campaign}/post-${lead}.png`,
        tags: { role: "illustration", generated: true, campaign, post: lead },
      });
      const file = await db.storage.from("assets").download(asset.data!.storage_path);
      expect(file.error).toBeNull();
    }
    // A typographic layout carries no picture it does not show.
    for (const { post, doc } of designs) if (doc.layout!.photo.placement === "none") expect(assetOf.get(post)).toBeNull();
  });

  it("offers an illustration only to its own post, never as a background", async () => {
    // The first post's own illustration (the others show it too).
    const { data: rows } = await db.from("post_variants").select("id, asset_id").eq("id", posts[0]!).not("asset_id", "is", null);
    expect(rows!.length).toBeGreaterThan(0);
    const illustrations = new Set(rows!.map((row) => row.asset_id));
    const { data: row } = await db.from("campaigns").select("*").eq("id", campaign).single();
    const shared = await savedContext(db, row!);
    expect(shared.assets.filter((asset) => illustrations.has(asset.id))).toEqual([]);
    expect(shared.backgrounds.filter((asset) => illustrations.has(asset.id))).toEqual([]);
    const own = await savedContext(db, row!, { post: rows![0]!.id });
    expect(own.assets.filter((asset) => illustrations.has(asset.id)).map((asset) => asset.id)).toEqual([rows![0]!.asset_id]);
    expect(own.backgrounds.filter((asset) => illustrations.has(asset.id))).toEqual([]);

    // Real photos and generated backgrounds are still offered as before.
    const added = await db
      .from("assets")
      .insert([
        { workspace_id: ws, bucket: "assets", storage_path: `${ws}/photos/serum.jpg`, kind: "image", size_bytes: 10, tags: { role: "product" } },
        {
          workspace_id: ws,
          bucket: "assets",
          storage_path: `${ws}/generated/${campaign}/0.png`,
          kind: "image",
          size_bytes: 10,
          tags: { role: "texture", generated: true, campaign },
        },
      ])
      .select("id");
    if (added.error) throw added.error;
    const [photo, texture] = added.data.map((asset) => asset.id) as [string, string];
    try {
      const offered = await savedContext(db, row!, { post: rows![0]!.id });
      expect(offered.assets.map((asset) => asset.id)).toContain(photo);
      expect(offered.assets.map((asset) => asset.id)).not.toContain(texture);
      expect(offered.backgrounds.map((asset) => asset.id)).toEqual([texture]);
    } finally {
      await db.from("assets").delete().in("id", [photo, texture]);
    }
  });

  it("are described to the art director of the next campaign, which differs from them", async () => {
    const next = await campaignWithPosts("Layouts again");
    for (const post of next.posts.slice(0, 3)) await design(next.campaign.id, post)();
    const before = new Set((await layouts(posts)).map(({ doc }) => layoutKey(doc.layout!)));
    const after = await layouts(next.posts.slice(0, 3));
    expect(after.filter(({ doc }) => before.has(layoutKey(doc.layout!)))).toEqual([]);
  }, 60_000);
});

/** One answer, whatever the post: a model that repeats itself. */
const SAME: ArtAnswer = {
  rationale: "The same layout every time.",
  layout: {
    photo: { placement: "left", shape: "arch", scale: 0.6, tilt: 0 },
    background: "duo",
    text: { anchor: "middle-left", align: "left", panel: "card", headline: "huge", scale: "bold" },
    motif: { kind: "rings", place: "top-right", intensity: 0.5 },
    badge: "burst",
    cta: "pill",
    seed: 7,
  },
  template: "split",
  photo: null,
  illustration: "A dewy leaf in morning light",
  background: null,
  mode: "light",
  accent: "accent",
  fonts: "brand",
  photoTreatment: "natural",
  logo: "auto",
};

describe("an art director that repeats itself", () => {
  it("still gives the campaign one layout, with the others designed side by side after the first", async () => {
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text" as const, text: JSON.stringify(SAME) }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: { inputTokens: { total: 12, noCache: 12, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 4, text: 4, reasoning: 0 } },
        warnings: [],
      }),
    });
    setPipelineDepsForTests({ chain: [{ provider: "google", model: "same" }], model: () => model, mockMode: false });
    try {
      const { campaign, posts } = await campaignWithPosts("Repeats");
      // The others wait for the first post's design, then take it.
      await design(campaign.id, posts[0]!)();
      await Promise.all(posts.slice(1).map((post) => design(campaign.id, post)()));
      const designs = await layouts(posts);
      expect(new Set(designs.map(({ doc }) => compositionKey(doc.layout!))).size).toBe(1);
      // Each kept its photo's place, filled by its own illustration.
      for (const { doc } of designs) expect(doc.layout!.photo.placement).not.toBe("none");
    } finally {
      setPipelineDepsForTests({});
    }
  }, 60_000);
});

describe("the sweep of generated images", () => {
  async function illustration(campaign: string, post: string) {
    const path = `${ws}/generated/${campaign}/post-${post}-sweep.png`;
    const asset = await db
      .from("assets")
      .insert({
        workspace_id: ws,
        bucket: "assets",
        storage_path: path,
        kind: "image",
        size_bytes: 10,
        tags: { role: "illustration", generated: true, campaign, post },
        created_at: new Date(Date.now() - 3 * 86_400_000).toISOString(),
      })
      .select("id")
      .single();
    if (asset.error) throw asset.error;
    return asset.data.id;
  }
  const unused = async () => new Set(((await db.rpc("unused_backgrounds", { older_than: "1 day", max_rows: 500 })).data ?? []).map((row) => row.id));

  it("keeps an illustration a post shows or a design draws, and sweeps it once nothing does", async () => {
    const { campaign, posts } = await campaignWithPosts("Sweep");
    const [mine, other] = posts as [string, string];
    const id = await illustration(campaign.id, mine);
    await db.from("post_variants").update({ asset_id: id }).eq("id", other);
    // Its own post is gone (the campaign was written again), but another post shows it.
    await db.from("post_variants").delete().eq("id", mine);
    expect((await unused()).has(id)).toBe(false);

    await db.from("post_variants").update({ asset_id: null }).eq("id", other);
    const doc = { version: 1, template: "announcement", text: {}, frames: {}, photo: id };
    await db.from("designs").update({ scene: doc }).eq("post_variant_id", other);
    expect((await unused()).has(id)).toBe(false);

    await db.from("designs").update({ scene: { version: 1, template: "announcement", text: {}, frames: {} } }).eq("post_variant_id", other);
    expect((await unused()).has(id)).toBe(true);
    await db.from("assets").delete().eq("id", id);
  });

  it("keeps the illustration of a post that is still there", async () => {
    const { campaign, posts } = await campaignWithPosts("Sweep kept");
    const id = await illustration(campaign.id, posts[0]!);
    expect((await unused()).has(id)).toBe(false);
    await db.from("assets").delete().eq("id", id);
  });
});

describe("a campaign's backgrounds", () => {
  it("are still made when an illustration for one of its posts came first", async () => {
    const { campaign, posts } = await campaignWithPosts("Backgrounds");
    await design(campaign.id, posts[0]!)();
    await handlers.generate_backgrounds({ db, job: await runningJob("generate_backgrounds", { campaign_id: campaign.id }) });
    const { data } = await db.from("assets").select("id").eq("workspace_id", ws).contains("tags", { campaign: campaign.id, role: "texture" });
    expect(data!.length).toBeGreaterThan(0);
  });
});
