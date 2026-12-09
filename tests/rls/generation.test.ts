import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { documentInput, EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { mockDraftCampaign } from "@/lib/ai/mock-campaign";
import { mockEmbedding } from "@/lib/ai/mock";
import type { ChainLink } from "@/lib/ai/models";
import { CHANNEL_LIMITS } from "@/lib/channels/specs";
import { RetryLaterError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import { setGenerationDepsForTests } from "@/lib/jobs/handlers/campaign";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// The whole generation chain, in mock mode, run here rather than by a job
// runner: a campaign is drafted, written natively in Korean, checked, and
// becomes ready. These are the milestone's acceptance criteria.

const db = serviceClient();
let owner: TestUser;

beforeAll(async () => {
  owner = await createUser("generation");
});
afterAll(deleteCreatedUsers);
afterEach(() => setGenerationDepsForTests({}));

type Seed = {
  attribute: string;
  subject: string;
  value_text: string;
  value_number?: number;
  currency?: string;
  value_date?: string;
  status?: "extracted" | "confirmed";
};

/**
 * A ready fact source with one embedded chunk and the given facts, confirmed
 * by a person unless a seed says otherwise: unreviewed prices, discounts and
 * dates are not used until someone confirms them.
 */
async function factSource(ws: string, facts: Seed[]) {
  const text = facts.map((fact) => `${fact.subject}: ${fact.value_text}`).join("\n");
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title: "Spring flyer", status: "ready" })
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
      embedding: JSON.stringify(mockEmbedding(documentInput("Spring flyer", text), EMBEDDING_DIMENSIONS)),
    })
    .select("id")
    .single();
  if (chunk.error) throw chunk.error;
  const inserted = await db.from("facts").insert(
    facts.map((fact) => ({ workspace_id: ws, source_id: source.data.id, chunk_id: chunk.data.id, status: "confirmed", ...fact }) as never),
  );
  if (inserted.error) throw inserted.error;
  return source.data.id;
}

const SPRING: Seed[] = [
  { attribute: "price", subject: "Starter plan", value_text: "$39 per month", value_number: 39, currency: "USD" },
  { attribute: "discount", subject: "Spring offer", value_text: "20% off", value_number: 20 },
  { attribute: "terms", subject: "Spring offer", value_text: "New customers only" },
  { attribute: "contact", subject: "Shop", value_text: "hello@example.test" },
];
const END_DATE: Seed = { attribute: "promo_end_date", subject: "Spring offer", value_text: "March 31, 2027", value_date: "2027-03-31" };

/**
 * Runs this workspace's queued jobs here, in order, until none are left; with
 * `only`, just those kinds (the rule checks before the AI review, say).
 */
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
        // A review waits for its post's check, as the runner would let it.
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

/** Writing and the rule checks only: what the checks found, before the AI review fixes it. */
const WRITE_AND_CHECK = ["generate_campaign", "transcreate_campaign", "check_post", "check_copy", "rewrite_post"];

async function campaign(ws: string, sources: string[], extra: Record<string, unknown> = {}) {
  const { data, error } = await owner.client.rpc("create_campaign", {
    ws,
    campaign_name: "Spring launch",
    campaign_audience: "Studio owners in Seoul",
    campaign_objective: "promotion",
    campaign_objective_details: "",
    campaign_languages: ["en", "ko"],
    campaign_channels: ["bluesky", "linkedin", "instagram", "facebook"],
    campaign_action: "learn_more",
    campaign_link: "https://example.test/spring",
    campaign_message: "Start your studio's website this spring",
    source_ids: sources,
    ...extra,
  } as never);
  if (error) throw error;
  return data as string;
}

async function outcome(id: string) {
  const [row, posts, flags, brief] = await Promise.all([
    db.from("campaigns").select("status, context").eq("id", id).single(),
    db.from("post_variants").select("*").eq("campaign_id", id),
    db.from("flags").select("kind, field, post_variant_id, status").eq("campaign_id", id),
    db.from("briefs").select("content").eq("campaign_id", id).single(),
  ]);
  return { status: row.data?.status, context: row.data?.context, posts: posts.data ?? [], flags: flags.data ?? [], brief: brief.data?.content };
}

describe("generating a campaign in mock mode", () => {
  it("drafts every channel in English and Korean, flags the missing end date and backs every number", async () => {
    const ws = await createWorkspace(owner, "No end date");
    const source = await factSource(ws, SPRING);
    const id = await campaign(ws, [source]);
    await drain(ws);

    const result = await outcome(id);
    expect(result.status).toBe("ready");
    expect(result.posts).toHaveLength(8);
    for (const language of ["en", "ko"]) {
      expect(result.posts.filter((post) => post.language === language).map((post) => post.channel).sort()).toEqual(
        ["bluesky", "facebook", "instagram", "linkedin"],
      );
    }
    for (const post of result.posts.filter((p) => p.language === "ko")) expect(post.caption).toMatch(/[가-힣]/);

    // The end date is not in the sources: a placeholder and a flag on every post.
    const endDate = result.flags.filter((flag) => flag.kind === "missing_fact" && flag.field === "promo_end_date");
    expect(new Set(endDate.map((flag) => flag.post_variant_id)).size).toBe(8);
    for (const post of result.posts) expect(post.caption).toContain("{{confirm:promo_end_date}}");
    // Every number, amount and date in every post is backed by a cited fact.
    expect(result.flags.filter((flag) => flag.kind === "unverified_claim")).toEqual([]);
    expect(result.flags.filter((flag) => flag.kind === "over_limit")).toEqual([]);

    expect(result.brief).toMatchObject({ sourcesUsed: [source] });
    expect(result.context).toMatchObject({ missing: ["promo_end_date"] });
    for (const post of result.posts) expect(post.checked_at).not.toBeNull();
  });

  it("checks text typed into a graphic like the post's own copy", async () => {
    const ws = await createWorkspace(owner, "Graphic text");
    const source = await factSource(ws, SPRING);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["instagram"] });
    await drain(ws);
    const post = (await outcome(id)).posts[0]!;
    // The art director saved the design once already.
    const { data: design } = await db.from("designs").select("revision").eq("post_variant_id", post.id).single();
    const saved = await owner.client.rpc("save_design", {
      post: post.id,
      design: { version: 1, template: "announcement", text: { "0:headline": "Now $45 until {{confirm:hours}}" }, frames: {} },
      base_revision: design!.revision,
    });
    expect(saved.error).toBeNull();
    await drain(ws);
    const result = await outcome(id);
    expect(result.flags).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: "unverified_claim", field: "$45", status: "open" }),
        // A placeholder in the graphic is a missing detail too.
        expect.objectContaining({ kind: "missing_fact", field: "hours", status: "open" }),
      ]),
    );
    expect(result.posts[0]!.checked_at).not.toBeNull();
  });

  it("never mentions a price the owner switched off, and does not ask for one", async () => {
    const ws = await createWorkspace(owner, "Price left out");
    const source = await factSource(ws, [...SPRING, END_DATE]);
    const id = await campaign(ws, [source], { excluded_attrs: ["price"] });
    await drain(ws);
    const result = await outcome(id);
    expect(result.status).toBe("ready");
    expect(result.posts.length).toBeGreaterThan(0);
    for (const post of result.posts) {
      const image = (post.image_text ?? {}) as { headline?: string; subline?: string; cta?: string; badge?: string | null };
      const copy = [post.headline, post.caption, post.cta, JSON.stringify(post.slides), image.headline, image.subline, image.cta, image.badge].join("\n");
      expect(copy, `${post.language} ${post.channel} leaves the price out`).not.toMatch(/39/);
      expect(["passed", "attention"]).toContain(post.review_state);
    }
    // Left out on purpose, so not a detail waiting for a person.
    expect(result.flags.filter((flag) => flag.kind === "missing_fact" && flag.field === "price")).toEqual([]);
    expect(result.flags.filter((flag) => flag.kind === "excluded_detail" && flag.status === "open")).toEqual([]);
  });

  it("flags no end date when the sources give one", async () => {
    const ws = await createWorkspace(owner, "With end date");
    const source = await factSource(ws, [...SPRING, END_DATE]);
    const id = await campaign(ws, [source]);
    await drain(ws);
    const result = await outcome(id);
    expect(result.status).toBe("ready");
    expect(result.flags.filter((flag) => flag.kind === "missing_fact")).toEqual([]);
    for (const post of result.posts) expect(post.caption).not.toContain("{{confirm:");
    expect(result.flags.filter((flag) => flag.kind === "unverified_claim")).toEqual([]);
  });

  it("is safe to run again: Retry replaces the posts rather than adding more", async () => {
    const ws = await createWorkspace(owner, "Again");
    const source = await factSource(ws, SPRING);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["instagram"] });
    await drain(ws);
    await db.from("campaigns").update({ status: "failed" }).eq("id", id);
    expect((await owner.client.rpc("retry_campaign", { campaign: id })).error).toBeNull();
    await drain(ws);
    const result = await outcome(id);
    expect(result.status).toBe("ready");
    expect(result.posts).toHaveLength(1);
  });
});

/** Phrases only the statement check's, the rewrite's and the options' instructions use. */
const STATEMENT_CHECK = "check social media posts against the business's facts";
const REWRITE = "You rewrite one social media post";
const OPTIONS = "Write options for the campaign's one post";

/** The options a fake model offers: the draft's own posts, one option each. */
function optionsFrom(draft: { posts: { headline: string; caption: string; cta: string; imageText?: unknown; claims: unknown[] }[] }) {
  return {
    options: draft.posts.slice(0, 3).map((post, index) => ({
      angle: `Option ${index + 1}`,
      headline: post.headline,
      caption: post.caption,
      imageText: post.imageText ?? { headline: post.headline, subline: "", cta: post.cta, badge: null },
      claims: post.claims,
    })),
  };
}

describe("when the first AI provider is rate-limited", () => {
  it("falls through to the second", async () => {
    const ws = await createWorkspace(owner, "Fall through");
    const source = await factSource(ws, [...SPRING, END_DATE]);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["bluesky"] });
    const { data: facts } = await db.from("facts").select("id, subject, attribute, value_text, value_number, currency, value_date").eq("source_id", source);

    const answer = mockDraftCampaign({
      campaign: {
        name: "Spring launch",
        audience: "Studio owners in Seoul",
        objective: "promotion",
        objectiveDetails: null,
        desiredAction: "learn_more",
        targetUrl: "https://example.test/spring",
        keyMessage: "Start your studio's website this spring",
        channels: ["bluesky"],
      },
      language: "en",
      facts: (facts ?? []).map((fact) => ({
        id: fact.id,
        subject: fact.subject,
        attribute: fact.attribute,
        valueText: fact.value_text,
        valueNumber: fact.value_number === null ? null : Number(fact.value_number),
        currency: fact.currency,
        valueDate: fact.value_date,
      })),
      missing: [],
      assets: [],
      sourceIds: [source],
      limits: CHANNEL_LIMITS,
    });
    const reply = (value: unknown) => ({
      content: [{ type: "text" as const, text: JSON.stringify(value) }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: { inputTokens: { total: 10, noCache: 10, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 10, text: 10, reasoning: 0 } },
      warnings: [],
    });
    const busy = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new APICallError({ message: "HTTP 429", url: "https://provider.example.test", requestBodyValues: {}, statusCode: 429 });
      },
    });
    const second = new MockLanguageModelV4({
      doGenerate: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        // The statement check gets an empty list; everything else is the draft.
        return prompt.includes(STATEMENT_CHECK) ? reply({ results: [] }) : prompt.includes(OPTIONS) ? reply(optionsFrom(answer)) : reply(answer);
      },
    });
    const models: Record<string, MockLanguageModelV4> = { busy, second };
    const chain: ChainLink[] = [
      { provider: "google", model: "busy" },
      { provider: "google", model: "second" },
    ];
    setGenerationDepsForTests({ chain, model: (link) => models[link.model]!, mockMode: false });

    await drain(ws);
    const result = await outcome(id);
    expect(result.status).toBe("ready");
    expect(result.posts).toHaveLength(1);
    expect(result.posts[0]!.caption).toBe(answer.posts[0]!.caption);
    const { data: calls } = await db
      .from("ai_calls")
      .select("model, status")
      .eq("workspace_id", ws)
      .eq("task", "draft_campaign")
      .order("created_at");
    expect(calls).toEqual([
      { model: "busy", status: "rate_limited" },
      { model: "second", status: "ok" },
    ]);
  });
});

describe("when the model misbehaves", () => {
  type Draft = ReturnType<typeof mockDraftCampaign>;
  /**
   * A model that answers every draft with `edit(the mock draft)`, every
   * rewrite with `rewrite(the post)` (the post unchanged by default), and
   * every statement check with nothing. Returns how many rewrites it wrote.
   */
  async function withModel(
    ws: string,
    source: string,
    edit: (draft: Draft) => unknown,
    { channels = ["facebook"], rewrite = (post: Draft["posts"][number]) => post }: { channels?: Draft["posts"][number]["channel"][]; rewrite?: (post: Draft["posts"][number]) => unknown } = {},
  ) {
    const { data: facts } = await db.from("facts").select("id, subject, attribute, value_text, value_number, currency, value_date").eq("source_id", source);
    const draft = mockDraftCampaign({
      campaign: {
        name: "Spring launch",
        audience: "Studio owners in Seoul",
        objective: "promotion",
        objectiveDetails: null,
        desiredAction: "learn_more",
        targetUrl: "https://example.test/spring",
        keyMessage: "Start your studio's website this spring",
        channels,
      },
      language: "en",
      facts: (facts ?? []).map((fact) => ({
        id: fact.id,
        subject: fact.subject,
        attribute: fact.attribute,
        valueText: fact.value_text,
        valueNumber: fact.value_number === null ? null : Number(fact.value_number),
        currency: fact.currency,
        valueDate: fact.value_date,
      })),
      missing: ["promo_end_date"],
      assets: [],
      sourceIds: [source],
      limits: CHANNEL_LIMITS,
    });
    const answer = edit(draft) as Draft;
    const rewrites = { count: 0 };
    const model = new MockLanguageModelV4({
      doGenerate: async (options) => {
        const prompt = JSON.stringify(options.prompt);
        let value: unknown = answer;
        if (prompt.includes(STATEMENT_CHECK)) value = { results: [] };
        else if (prompt.includes(OPTIONS)) value = optionsFrom(answer);
        else if (prompt.includes(REWRITE)) {
          rewrites.count++;
          value = { post: rewrite(answer.posts[0]!) };
        }
        return {
          content: [{ type: "text" as const, text: JSON.stringify(value) }],
          finishReason: { unified: "stop" as const, raw: undefined },
          usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
          warnings: [],
        };
      },
    });
    setGenerationDepsForTests({ chain: [{ provider: "google", model: "only" }], model: () => model, mockMode: false });
    return rewrites;
  }

  /** Runs a post's check again, as a change to it or its campaign would. */
  async function checkAgain(ws: string, post: string) {
    await db.from("jobs").update({ status: "queued", run_at: new Date().toISOString() }).eq("dedupe_key", `check_post:${post}`);
    await drain(ws);
  }

  it("still flags a missing detail when the model leaves out its placeholder", async () => {
    const ws = await createWorkspace(owner, "No placeholder");
    const source = await factSource(ws, SPRING);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["facebook"] });
    await withModel(ws, source, (draft) => ({
      ...draft,
      posts: draft.posts.map((post) => ({ ...post, caption: post.caption.replaceAll("{{confirm:promo_end_date}}", "soon") })),
    }));
    await drain(ws);
    const result = await outcome(id);
    expect(result.posts[0]!.caption).not.toContain("{{confirm:");
    expect(result.flags).toContainEqual(
      expect.objectContaining({ kind: "missing_fact", field: "promo_end_date", post_variant_id: result.posts[0]!.id, status: "open" }),
    );
  });

  it("flags a price that no cited fact backs", async () => {
    const ws = await createWorkspace(owner, "Invented price");
    const source = await factSource(ws, SPRING);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["facebook"] });
    await withModel(ws, source, (draft) => ({
      ...draft,
      posts: draft.posts.map((post) => ({ ...post, caption: `${post.caption} Now only $45, two days left!` })),
    }));
    await drain(ws, WRITE_AND_CHECK);
    let result = await outcome(id);
    const unbacked = result.flags.filter((flag) => flag.kind === "unverified_claim").map((flag) => flag.field);
    // "two days left" is a deadline no fact gives, written in words.
    expect(unbacked.sort()).toEqual(["$45", "two"]);

    // The AI review sends it back and the polish takes the invented price out.
    await drain(ws);
    result = await outcome(id);
    expect(result.posts[0]!.caption).not.toContain("$45");
    expect(result.posts[0]!.review_round).toBeGreaterThanOrEqual(1);
    expect(result.flags.filter((flag) => flag.kind === "unverified_claim" && flag.status === "open")).toEqual([]);
    expect(result.status).toBe("ready");
  });

  it("backs a number only with a fact the post cites", async () => {
    const ws = await createWorkspace(owner, "Cites nothing");
    const source = await factSource(ws, SPRING);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["facebook"] });
    // The facts exist, but the post claims them without citing any.
    await withModel(ws, source, (draft) => ({ ...draft, posts: draft.posts.map((post) => ({ ...post, claims: [] })) }));
    await drain(ws, WRITE_AND_CHECK);
    let result = await outcome(id);
    expect(result.posts[0]!.caption).toContain("$39");
    const unbacked = result.flags.filter((flag) => flag.kind === "unverified_claim").map((flag) => flag.field);
    expect(unbacked).toEqual(expect.arrayContaining(["$39", "20%"]));

    // The polish writes the post again with its facts cited.
    await drain(ws);
    result = await outcome(id);
    expect(result.flags.filter((flag) => flag.kind === "unverified_claim" && flag.status === "open")).toEqual([]);
  });

  it("flags a placeholder for a detail the checklist does not ask for", async () => {
    const ws = await createWorkspace(owner, "Extra placeholder");
    const source = await factSource(ws, [...SPRING, END_DATE]);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["facebook"] });
    await withModel(ws, source, (draft) => ({
      ...draft,
      posts: draft.posts.map((post) => ({ ...post, caption: `${post.caption}\nOpen {{confirm:hours}}.` })),
    }));
    await drain(ws);
    const result = await outcome(id);
    expect(result.flags).toContainEqual(
      expect.objectContaining({ kind: "missing_fact", field: "hours", post_variant_id: result.posts[0]!.id, status: "open" }),
    );
  });

  it("shortens a post once, then flags what still does not fit until it does", async () => {
    const ws = await createWorkspace(owner, "Too long");
    const source = await factSource(ws, [...SPRING, END_DATE]);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["bluesky"] });
    const long = (post: Draft["posts"][number]) => ({ ...post, caption: `${post.caption}\n${"Spring is here. ".repeat(25)}` });
    const rewrites = await withModel(ws, source, (draft) => ({ ...draft, posts: draft.posts.map(long) }), {
      channels: ["bluesky"],
      // The "shorter" version is still too long.
      rewrite: long,
    });
    await drain(ws, WRITE_AND_CHECK);
    let result = await outcome(id);
    const post = result.posts[0]!;
    expect(rewrites.count).toBe(1);
    expect(post).toMatchObject({ shortened: true, busy: false });
    expect(result.flags).toContainEqual(expect.objectContaining({ kind: "over_limit", field: "text", status: "open" }));

    // The AI review sends it back; the polish fits it, and the campaign is ready.
    await drain(ws);
    result = await outcome(id);
    expect(result.status).toBe("ready");
    expect(result.flags.filter((flag) => flag.kind === "over_limit" && flag.status === "open")).toEqual([]);

    // Cut by hand to fit: the flag stays closed, and no second rewrite runs.
    await db.from("post_variants").update({ caption: "Spring sale." }).eq("id", post.id);
    await checkAgain(ws, post.id);
    result = await outcome(id);
    expect(result.flags.filter((flag) => flag.kind === "over_limit" && flag.status === "open")).toEqual([]);
    expect(rewrites.count).toBe(1);
  });

  it("opens a supplied detail's flag again when a rewrite brings the placeholder back", async () => {
    const ws = await createWorkspace(owner, "Placeholder back");
    const source = await factSource(ws, SPRING);
    const id = await campaign(ws, [source], { campaign_languages: ["en"], campaign_channels: ["facebook"] });
    await withModel(ws, source, (draft) => draft);
    await drain(ws);
    let result = await outcome(id);
    const post = result.posts[0]!;
    const { data: flag } = await db
      .from("flags")
      .select("id")
      .eq("post_variant_id", post.id)
      .eq("field", "promo_end_date")
      .single();
    const supplied = await owner.client.rpc("resolve_missing_fact", {
      flag: flag!.id,
      post_texts: { [post.id]: "March 31, 2027" },
      fact_value_text: "March 31, 2027",
      fact_value_number: null as unknown as number,
      fact_currency: "",
      fact_value_date: "2027-03-31",
      save_fact: false,
    });
    expect(supplied.error).toBeNull();
    await drain(ws);
    result = await outcome(id);
    expect(result.flags.find((f) => f.field === "promo_end_date")?.status).toBe("resolved");

    // A rewrite drops the value and puts the placeholder back.
    const { data: row } = await db.from("post_variants").select("caption").eq("id", post.id).single();
    await db
      .from("post_variants")
      .update({ caption: row!.caption.replaceAll("March 31, 2027", "{{confirm:promo_end_date}}") })
      .eq("id", post.id);
    await checkAgain(ws, post.id);
    result = await outcome(id);
    const dates = result.flags.filter((f) => f.kind === "missing_fact" && f.field === "promo_end_date");
    expect(dates).toEqual([expect.objectContaining({ status: "open" })]);
  });
});
