import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, anonClient, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";
import { inRolledBackTransaction } from "./database";

// Each block sets up its own workspace, so any test can run alone. Jobs these
// tests queue are marked done at once, so no job runner on this database
// writes drafts into them.

const DENIED = "42501";
const db = serviceClient();

let alice: TestUser; // owner of every team workspace
let bob: TestUser; // owner of his own workspace only
let editor: TestUser;
let reviewer: TestUser;
let bobs: string;

beforeAll(async () => {
  [alice, bob, editor, reviewer] = await Promise.all([
    createUser("alice"),
    createUser("bob"),
    createUser("editor"),
    createUser("reviewer"),
  ]);
  bobs = await createWorkspace(bob, "Bob's");
});

afterAll(deleteCreatedUsers);

async function team(name: string) {
  const ws = await createWorkspace(alice, name);
  await addMember(alice, ws, editor, "editor");
  await addMember(alice, ws, reviewer, "reviewer");
  return ws;
}

async function source(ws: string, role: "fact_source" | "style_reference" = "fact_source", status: "ready" | "processing" = "ready") {
  const { data, error } = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role, url: `https://example.test/${crypto.randomUUID()}`, status })
    .select("id")
    .single();
  if (error) throw error;
  return data.id;
}

/** Stops queued jobs for a campaign or post from running. */
async function quiet(id: string) {
  await db.from("jobs").update({ status: "done" }).like("dedupe_key", `%${id}%`).eq("status", "queued");
}

const create = (user: Pick<TestUser, "client">, ws: string, extra: Partial<Record<string, unknown>> = {}) =>
  user.client.rpc("create_campaign", {
    ws,
    campaign_name: "Spring launch",
    campaign_audience: "Studio owners",
    campaign_objective: "promotion",
    campaign_objective_details: "",
    campaign_languages: ["en", "ko"],
    campaign_channels: ["bluesky", "instagram"],
    campaign_action: "learn_more",
    campaign_link: "https://example.test/spring",
    campaign_message: "",
    source_ids: [],
    ...extra,
  } as never);

/** A campaign with an English and a Korean post, each with an open end-date flag. */
async function seeded(ws: string) {
  const campaign = await db
    .from("campaigns")
    .insert({
      workspace_id: ws,
      name: "Seeded",
      audience: "Everyone",
      objective: "promotion",
      languages: ["en", "ko"],
      channels: ["instagram"],
      desired_action: "learn_more",
      status: "ready",
    })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const posts = await db
    .from("post_variants")
    .insert([
      {
        workspace_id: ws,
        campaign_id: campaign.data.id,
        channel: "instagram",
        language: "en",
        headline: "Ends {{confirm:promo_end_date}}",
        caption: "Sale ends {{confirm:promo_end_date}}. {{confirm:terms}}",
        cta: "Shop",
        slides: [{ headline: "Until {{confirm:promo_end_date}}", body: "Hurry, {{confirm:promo_end_date}}" }, { headline: "Plain" }],
        checked_at: new Date().toISOString(),
      },
      {
        workspace_id: ws,
        campaign_id: campaign.data.id,
        channel: "instagram",
        language: "ko",
        headline: "{{confirm:promo_end_date}}까지",
        caption: "세일은 {{confirm:promo_end_date}}까지입니다.",
        cta: "구매",
        slides: [],
        checked_at: new Date().toISOString(),
      },
    ])
    .select("id, language");
  if (posts.error) throw posts.error;
  const en = posts.data.find((post) => post.language === "en")!.id;
  const ko = posts.data.find((post) => post.language === "ko")!.id;
  const flags = await db
    .from("flags")
    .insert([
      { workspace_id: ws, campaign_id: campaign.data.id, post_variant_id: en, kind: "missing_fact", field: "promo_end_date" },
      { workspace_id: ws, campaign_id: campaign.data.id, post_variant_id: ko, kind: "missing_fact", field: "promo_end_date" },
      { workspace_id: ws, campaign_id: campaign.data.id, post_variant_id: en, kind: "missing_fact", field: "terms" },
      { workspace_id: ws, campaign_id: campaign.data.id, post_variant_id: en, kind: "unverified_claim", field: "$40" },
    ])
    .select("id, field, kind, post_variant_id");
  if (flags.error) throw flags.error;
  const flag = (field: string, post = en) => flags.data.find((f) => f.field === field && f.post_variant_id === post)!.id;
  return { campaign: campaign.data.id, en, ko, flag };
}

describe("creating a campaign", () => {
  let ws: string;
  beforeAll(async () => {
    ws = await team("Create");
  });

  it("is for owners and editors, and queues the draft", async () => {
    for (const user of [alice, editor]) {
      const { data: id, error } = await create(user, ws);
      expect(error).toBeNull();
      const { data: row } = await db.from("campaigns").select("status, languages, channels, created_by").eq("id", id!).single();
      expect(row).toEqual({ status: "generating", languages: ["en", "ko"], channels: ["bluesky", "instagram"], created_by: user.id });
      const { data: job } = await db.from("jobs").select("type, payload").eq("dedupe_key", `generate_campaign:${id}`).single();
      expect(job).toEqual({ type: "generate_campaign", payload: { campaign_id: id } });
      await quiet(id!);
    }
  });

  it("is refused to reviewers and to other workspaces", async () => {
    for (const user of [reviewer, bob]) expect((await create(user, ws)).error?.code).toBe(DENIED);
  });

  it("uses only the workspace's own ready fact sources", async () => {
    const own = await source(ws);
    const style = await source(ws, "style_reference");
    const busy = await source(ws, "fact_source", "processing");
    const theirs = await source(bobs);
    for (const bad of [style, busy, theirs, crypto.randomUUID()]) {
      expect((await create(alice, ws, { source_ids: [own, bad] })).error?.message).toBe("invalid_sources");
    }
    const { data: id, error } = await create(alice, ws, { source_ids: [own, own] });
    expect(error).toBeNull();
    const { data: links } = await editor.client.from("campaign_sources").select("source_id").eq("campaign_id", id!);
    expect(links).toEqual([{ source_id: own }]);
    await quiet(id!);
  });

  it.each([
    ["a language that is not a tag", { campaign_languages: ["english"] }],
    ["the same language twice", { campaign_languages: ["en", "en"] }],
    ["six languages", { campaign_languages: ["en", "ko", "ja", "fr", "de", "es"] }],
    ["no channels", { campaign_channels: [] }],
    ["the same channel twice", { campaign_channels: ["bluesky", "bluesky"] }],
    ["a link that is not a web address", { campaign_link: "javascript:alert(1)" }],
    ["a blank name", { campaign_name: "   " }],
  ])("refuses %s", async (_label, extra) => {
    const { error } = await create(alice, ws, extra);
    expect(error?.code).toBe("23514");
  });
});

describe("reading campaigns", () => {
  let ws: string;
  let ids: Awaited<ReturnType<typeof seeded>>;
  beforeAll(async () => {
    ws = await team("Read");
    ids = await seeded(ws);
  });

  it("is open to every member and closed to other workspaces", async () => {
    for (const user of [alice, editor, reviewer]) {
      expect((await user.client.from("campaigns").select("id").eq("id", ids.campaign)).data).toHaveLength(1);
      expect((await user.client.from("post_variants").select("id").eq("campaign_id", ids.campaign)).data).toHaveLength(2);
      expect((await user.client.from("flags").select("id").eq("campaign_id", ids.campaign)).data).toHaveLength(4);
    }
    expect((await bob.client.from("campaigns").select("id").eq("id", ids.campaign)).data).toEqual([]);
    for (const table of ["post_variants", "flags", "briefs", "campaign_sources"] as const) {
      expect((await bob.client.from(table).select("campaign_id").eq("campaign_id", ids.campaign)).data).toEqual([]);
    }
  });

  it("allows no direct writes from the browser", async () => {
    const insert = await alice.client.from("campaigns").insert({
      workspace_id: ws, name: "x", audience: "x", objective: "promotion", languages: ["en"], channels: ["bluesky"], desired_action: "buy",
    });
    expect(insert.error?.code).toBe(DENIED);
    const update = await alice.client.from("post_variants").update({ caption: "Hijacked" }).eq("id", ids.en);
    expect(update.error?.code).toBe(DENIED);
    const flag = await alice.client.from("flags").update({ status: "resolved" }).eq("id", ids.flag("$40"));
    expect(flag.error?.code).toBe(DENIED);
  });

  it("keeps retrieval to the job runner", async () => {
    const vector = JSON.stringify(Array.from({ length: 768 }, () => 0));
    for (const fn of ["campaign_facts", "match_campaign_chunks"] as const) {
      const { error } = await alice.client.rpc(fn, { campaign: ids.campaign, query: vector, k: 5 });
      expect(error?.code).toBe(DENIED);
    }
  });
});

describe("rewriting a post", () => {
  let ids: Awaited<ReturnType<typeof seeded>>;
  beforeAll(async () => {
    ids = await seeded(await team("Rewrite"));
  });

  it("is queued for owners and editors, marking the post busy", async () => {
    expect((await editor.client.rpc("rewrite_post", { post: ids.en, instruction: "Shorter" })).error).toBeNull();
    const { data: post } = await db.from("post_variants").select("busy").eq("id", ids.en).single();
    expect(post?.busy).toBe(true);
    const { data: job } = await db.from("jobs").select("payload").eq("dedupe_key", `rewrite_post:${ids.en}`).single();
    expect(job?.payload).toEqual({ post_id: ids.en, campaign_id: ids.campaign, instruction: "Shorter" });
    await quiet(ids.en);
  });

  it("is refused to reviewers, other workspaces and posts already in review", async () => {
    for (const user of [reviewer, bob]) {
      expect((await user.client.rpc("rewrite_post", { post: ids.ko, instruction: "" })).error?.code).toBe(DENIED);
    }
    expect((await alice.client.rpc("rewrite_post", { post: ids.ko, instruction: "x".repeat(301) })).error?.message).toBe("invalid_instruction");
    await db.from("post_variants").update({ status: "in_review" }).eq("id", ids.ko);
    expect((await alice.client.rpc("rewrite_post", { post: ids.ko, instruction: "" })).error?.message).toBe("post_locked");
  });
});

describe("supplying a missing detail", () => {
  let ws: string;
  let ids: Awaited<ReturnType<typeof seeded>>;
  beforeAll(async () => {
    ws = await team("Supply");
    ids = await seeded(ws);
  });

  const supply = (user: TestUser, texts: Record<string, string>, save = true, flag = ids.flag("promo_end_date")) =>
    user.client.rpc("resolve_missing_fact", {
      flag,
      post_texts: texts,
      fact_value_text: "March 31, 2027",
      fact_value_number: null as unknown as number,
      fact_currency: "",
      fact_value_date: "2027-03-31",
      save_fact: save,
    });

  it("is refused to reviewers and other workspaces", async () => {
    for (const user of [reviewer, bob]) {
      expect((await supply(user, { [ids.en]: "March 31, 2027", [ids.ko]: "2027년 3월 31일" })).error?.code).toBe(DENIED);
    }
  });

  it("needs a plain value for every post it changes", async () => {
    expect((await supply(editor, { [ids.en]: "March 31, 2027" })).error?.message).toBe("invalid_value");
    expect((await supply(editor, { [ids.en]: "{{confirm:terms}}", [ids.ko]: "x" })).error?.message).toBe("invalid_value");
    expect((await supply(editor, { [ids.en]: "x".repeat(301), [ids.ko]: "x" })).error?.message).toBe("invalid_value");
  });

  it("writes each post's own wording everywhere the placeholder was, and saves the fact for this campaign", async () => {
    const { error } = await supply(editor, { [ids.en]: "March 31, 2027", [ids.ko]: "2027년 3월 31일" });
    expect(error).toBeNull();
    const { data: en } = await db.from("post_variants").select("headline, caption, slides, checked_at").eq("id", ids.en).single();
    expect(en).toEqual({
      headline: "Ends March 31, 2027",
      caption: "Sale ends March 31, 2027. {{confirm:terms}}",
      slides: [{ headline: "Until March 31, 2027", body: "Hurry, March 31, 2027" }, { headline: "Plain" }],
      checked_at: null,
    });
    const { data: ko } = await db.from("post_variants").select("headline, caption").eq("id", ids.ko).single();
    expect(ko).toEqual({ headline: "2027년 3월 31일까지", caption: "세일은 2027년 3월 31일까지입니다." });

    const { data: flags } = await editor.client
      .from("flags")
      .select("post_variant_id, status, resolution_value, resolved_by")
      .eq("campaign_id", ids.campaign)
      .eq("field", "promo_end_date");
    expect(flags).toEqual(
      expect.arrayContaining([
        { post_variant_id: ids.en, status: "resolved", resolution_value: "March 31, 2027", resolved_by: editor.id },
        { post_variant_id: ids.ko, status: "resolved", resolution_value: "2027년 3월 31일", resolved_by: editor.id },
      ]),
    );
    const { data: facts } = await reviewer.client
      .from("facts")
      .select("campaign_id, source_id, attribute, value_text, value_date, status, created_by")
      .eq("campaign_id", ids.campaign);
    expect(facts).toEqual([
      { campaign_id: ids.campaign, source_id: null, attribute: "promo_end_date", value_text: "March 31, 2027", value_date: "2027-03-31", status: "confirmed", created_by: editor.id },
    ]);
    const { data: jobs } = await db.from("jobs").select("dedupe_key").like("dedupe_key", "check_post:%").in("dedupe_key", [`check_post:${ids.en}`, `check_post:${ids.ko}`]);
    expect(jobs).toHaveLength(2);
    await quiet(ids.en);
    await quiet(ids.ko);
  });

  it("cannot be done twice, and other flags stay open", async () => {
    expect((await supply(editor, { [ids.en]: "x", [ids.ko]: "x" })).error?.message).toBe("flag_closed");
    const { data } = await db.from("flags").select("status").eq("id", ids.flag("terms")).single();
    expect(data?.status).toBe("open");
  });

  it("marks only unverified claims as checked", async () => {
    expect((await editor.client.rpc("resolve_flag", { flag: ids.flag("terms") })).error?.message).toBe("flag_not_closable");
    expect((await reviewer.client.rpc("resolve_flag", { flag: ids.flag("$40") })).error?.code).toBe(DENIED);
    expect((await editor.client.rpc("resolve_flag", { flag: ids.flag("$40") })).error).toBeNull();
    const { data } = await db.from("flags").select("status, resolved_by").eq("id", ids.flag("$40")).single();
    expect(data).toEqual({ status: "resolved", resolved_by: editor.id });
  });

  it("keeps a confirmed detail out of other campaigns", async () => {
    const other = await seeded(ws);
    const vector = JSON.stringify(Array.from({ length: 768 }, (_, i) => (i === 0 ? 1 : 0)));
    const theirs = await db.rpc("campaign_facts", { campaign: other.campaign, query: vector, k: 40 });
    expect(theirs.error).toBeNull();
    expect(theirs.data).toEqual([]);
    const ours = await db.rpc("campaign_facts", { campaign: ids.campaign, query: vector, k: 40 });
    expect(ours.data?.map((fact) => fact.attribute)).toEqual(["promo_end_date"]);
  });
});

describe("retrying a campaign", () => {
  it("starts a failed one again and leaves others alone", async () => {
    const ws = await team("Retry");
    const { campaign } = await seeded(ws);
    expect((await editor.client.rpc("retry_campaign", { campaign })).error).toBeNull();
    expect((await db.from("campaigns").select("status").eq("id", campaign).single()).data?.status).toBe("ready");
    await db.from("campaigns").update({ status: "failed", error_code: "failed" }).eq("id", campaign);
    expect((await reviewer.client.rpc("retry_campaign", { campaign })).error?.code).toBe(DENIED);
    expect((await editor.client.rpc("retry_campaign", { campaign })).error).toBeNull();
    expect((await db.from("campaigns").select("status, error_code").eq("id", campaign).single()).data).toEqual({ status: "generating", error_code: null });
    await quiet(campaign);
  });
});

describe("rate limits", () => {
  it("refuse once the count for the window is used up", async () => {
    await inRolledBackTransaction(async (pg) => {
      await pg.query("select set_config('request.jwt.claims', $1, true)", [JSON.stringify({ sub: alice.id, role: "authenticated" })]);
      for (let i = 0; i < 2; i++) await pg.query("select private.take_rate_limit('test', 2, interval '1 hour')");
      await expect(pg.query("select private.take_rate_limit('test', 2, interval '1 hour')")).rejects.toThrow("rate_limited");
    });
  });

  it("stop a person creating too many campaigns in an hour", async () => {
    const ws = await team("Limits");
    const now = new Date();
    now.setUTCMinutes(0, 0, 0);
    await db.from("rate_limits").upsert({ user_id: editor.id, action: "generate", window_start: now.toISOString(), count: 30 });
    expect((await create(editor, ws)).error?.message).toBe("rate_limited");
    await db.from("rate_limits").delete().eq("user_id", editor.id).eq("action", "generate");
  });

  it("are not readable from the browser", async () => {
    expect((await alice.client.from("rate_limits").select("*")).error?.code).toBe(DENIED);
    expect((await create({ client: anonClient() }, bobs)).error?.code).toBe(DENIED);
  });
});

describe("a crashed campaign job", () => {
  const crash = (pg: Parameters<Parameters<typeof inRolledBackTransaction>[0]>[0], ws: string, type: string, payload: unknown) =>
    pg.query(
      `insert into public.jobs (workspace_id, type, payload, status, locked_at, attempts, max_attempts)
       values ($1, $2, $3::jsonb, 'running', now() - interval '11 minutes', 5, 5)`,
      [ws, type, JSON.stringify(payload)],
    );

  it("frees a post whose rewrite crashed and has it checked, so the campaign can still finish", async () => {
    const ws = await team("Crash");
    const { campaign, en } = await seeded(ws);
    await db.from("campaigns").update({ status: "generating" }).eq("id", campaign);
    await db.from("post_variants").update({ busy: true }).eq("id", en);
    await inRolledBackTransaction(async (pg) => {
      await crash(pg, ws, "rewrite_post", { post_id: en, campaign_id: campaign, instruction: "" });
      await pg.query("select id from public.claim_jobs(20)");
      const post = await pg.query("select busy, error_code from public.post_variants where id = $1", [en]);
      expect(post.rows[0]).toEqual({ busy: false, error_code: "failed" });
      const check = await pg.query("select status from public.jobs where dedupe_key = $1", [`check_post:${en}`]);
      expect(check.rows.map((row) => row.status)).not.toContain("failed");
      expect(check.rows.length).toBeGreaterThan(0);
      const row = await pg.query("select status from public.campaigns where id = $1", [campaign]);
      expect(row.rows[0]).toEqual({ status: "generating" });
    });
  });

  it("fails its campaign when a post's check crashed, instead of being claimed forever", async () => {
    const ws = await team("Crashed check");
    const { campaign, en } = await seeded(ws);
    await db.from("campaigns").update({ status: "generating" }).eq("id", campaign);
    await inRolledBackTransaction(async (pg) => {
      await crash(pg, ws, "check_post", { post_id: en, campaign_id: campaign });
      await pg.query("select id from public.claim_jobs(20)");
      const row = await pg.query("select status, error_code from public.campaigns where id = $1", [campaign]);
      expect(row.rows[0]).toEqual({ status: "failed", error_code: "failed" });
    });
  });
});

describe("supplying a missing detail, post by post", () => {
  const supply = (flag: string, texts: Record<string, string>, save: boolean) =>
    editor.client.rpc("resolve_missing_fact", {
      flag,
      post_texts: texts,
      fact_value_text: "March 31, 2027",
      fact_value_number: null as unknown as number,
      fact_currency: "",
      fact_value_date: "2027-03-31",
      save_fact: save,
    });
  const plain = (post: string) =>
    db.from("post_variants").update({ headline: "Spring", caption: "Spring sale.", slides: [] }).eq("id", post);

  it("changes only the posts that show the placeholder, and says how many", async () => {
    const ids = await seeded(await team("Supply some"));
    await plain(ids.ko);
    const { data: changed, error } = await supply(ids.flag("promo_end_date"), { [ids.en]: "March 31, 2027" }, false);
    expect(error).toBeNull();
    expect(changed).toBe(1);
    const { data: flags } = await db
      .from("flags")
      .select("post_variant_id, status")
      .eq("campaign_id", ids.campaign)
      .eq("field", "promo_end_date");
    expect(flags).toEqual(
      expect.arrayContaining([
        { post_variant_id: ids.en, status: "resolved" },
        // The Korean post has no place for it yet; a rewrite can add one.
        { post_variant_id: ids.ko, status: "open" },
      ]),
    );
    // Both posts are checked again.
    const { data: jobs } = await db.from("jobs").select("dedupe_key").in("dedupe_key", [`check_post:${ids.en}`, `check_post:${ids.ko}`]);
    expect(jobs).toHaveLength(2);
    await quiet(ids.en);
    await quiet(ids.ko);
  });

  it("refuses when there is nowhere to write the value and nothing is saved", async () => {
    const ids = await seeded(await team("Supply none"));
    await plain(ids.en);
    await plain(ids.ko);
    expect((await supply(ids.flag("promo_end_date"), {}, false)).error?.message).toBe("no_placeholder");
    // Saved as a fact, it still counts for every post.
    const saved = await supply(ids.flag("promo_end_date"), {}, true);
    expect(saved).toMatchObject({ data: 0, error: null });
    const { data: facts } = await db.from("facts").select("attribute").eq("campaign_id", ids.campaign);
    expect(facts).toEqual([{ attribute: "promo_end_date" }]);
    await quiet(ids.en);
    await quiet(ids.ko);
  });

  it("waits for a post being rewritten and leaves posts in review alone", async () => {
    const ids = await seeded(await team("Supply busy"));
    const texts = { [ids.en]: "March 31, 2027", [ids.ko]: "2027년 3월 31일" };
    await db.from("post_variants").update({ busy: true }).eq("id", ids.ko);
    expect((await supply(ids.flag("promo_end_date"), texts, true)).error?.message).toBe("post_busy");
    await db.from("post_variants").update({ busy: false, status: "in_review" }).eq("id", ids.ko);
    expect((await supply(ids.flag("promo_end_date"), texts, true)).error?.message).toBe("post_locked");
    // Nothing was written or saved.
    const { data: en } = await db.from("post_variants").select("caption").eq("id", ids.en).single();
    expect(en?.caption).toContain("{{confirm:promo_end_date}}");
    const { count } = await db.from("facts").select("id", { count: "exact", head: true }).eq("campaign_id", ids.campaign);
    expect(count).toBe(0);
  });
});

describe("no longer using a confirmed detail", () => {
  it("reopens the detail on every post and checks them again", async () => {
    const ws = await team("Stop using");
    const ids = await seeded(ws);
    const supplied = await editor.client.rpc("resolve_missing_fact", {
      flag: ids.flag("promo_end_date"),
      post_texts: { [ids.en]: "March 31, 2027", [ids.ko]: "2027년 3월 31일" },
      fact_value_text: "March 31, 2027",
      fact_value_number: null as unknown as number,
      fact_currency: "",
      fact_value_date: "2027-03-31",
      save_fact: true,
    });
    expect(supplied.error).toBeNull();
    await quiet(ids.en);
    await quiet(ids.ko);
    const { data: fact } = await db.from("facts").select("id").eq("campaign_id", ids.campaign).single();

    for (const user of [reviewer, bob]) {
      expect((await user.client.rpc("stop_using_fact", { fact: fact!.id })).error?.code).toBe(DENIED);
    }
    expect((await editor.client.rpc("stop_using_fact", { fact: fact!.id })).error).toBeNull();
    expect((await db.from("facts").select("status").eq("id", fact!.id).single()).data?.status).toBe("rejected");
    const { data: flags } = await db
      .from("flags")
      .select("status, resolution_value")
      .eq("campaign_id", ids.campaign)
      .eq("field", "promo_end_date");
    expect(flags).toEqual([
      { status: "open", resolution_value: null },
      { status: "open", resolution_value: null },
    ]);
    const { data: jobs } = await db
      .from("jobs")
      .select("status")
      .in("dedupe_key", [`check_post:${ids.en}`, `check_post:${ids.ko}`]);
    expect(jobs?.map((job) => job.status)).toEqual(["queued", "queued"]);
    await quiet(ids.en);
    await quiet(ids.ko);
  });

  it("is only for details confirmed for one campaign", async () => {
    const ws = await team("Stop using a source fact");
    const from = await source(ws);
    const { data: fact } = await db
      .from("facts")
      .insert({ workspace_id: ws, source_id: from, subject: "Plan", attribute: "price", value_text: "$39" } as never)
      .select("id")
      .single();
    expect((await alice.client.rpc("stop_using_fact", { fact: fact!.id })).error?.code).toBe(DENIED);
  });
});

describe("retrying a campaign that waits for AI", () => {
  it("runs the waiting steps now and keeps what was written", async () => {
    const ws = await team("Retry waiting");
    const ids = await seeded(ws);
    await db.from("campaigns").update({ status: "needs_model" }).eq("id", ids.campaign);
    const later = new Date(Date.now() + 3_600_000).toISOString();
    const { data: job } = await db
      .from("jobs")
      .insert({
        workspace_id: ws,
        type: "transcreate_campaign",
        payload: { campaign_id: ids.campaign, language: "ko" },
        dedupe_key: `transcreate_campaign:${ids.campaign}:ko`,
        run_at: later,
        attempts: 2,
      })
      .select("id")
      .single();
    expect((await editor.client.rpc("retry_campaign", { campaign: ids.campaign })).error).toBeNull();
    const { data: row } = await db.from("jobs").select("run_at, attempts, status").eq("id", job!.id).single();
    expect(new Date(row!.run_at).getTime()).toBeLessThanOrEqual(Date.now() + 5_000);
    expect(row).toMatchObject({ attempts: 2, status: "queued" });
    expect((await db.from("campaigns").select("status").eq("id", ids.campaign).single()).data?.status).toBe("needs_model");
    const { count } = await db.from("post_variants").select("id", { count: "exact", head: true }).eq("campaign_id", ids.campaign);
    expect(count).toBe(2);
    await db.from("jobs").update({ status: "done" }).eq("id", job!.id);
  });
});

describe("rate limits on every way to spend AI or add material", () => {
  /** Uses up `action` for `user` in the current hour. */
  async function useUp(user: TestUser, action: string, count: number) {
    const now = new Date();
    now.setUTCMinutes(0, 0, 0);
    await db.from("rate_limits").upsert({ user_id: user.id, action, window_start: now.toISOString(), count });
  }
  const release = (user: TestUser, action: string) => db.from("rate_limits").delete().eq("user_id", user.id).eq("action", action);

  it("cover rewriting a post and retrying a failed campaign", async () => {
    const ws = await team("Limits on AI");
    const ids = await seeded(ws);
    await useUp(editor, "regenerate", 60);
    expect((await editor.client.rpc("rewrite_post", { post: ids.en, instruction: "" })).error?.message).toBe("rate_limited");
    await release(editor, "regenerate");

    await db.from("campaigns").update({ status: "failed", error_code: "failed" }).eq("id", ids.campaign);
    await useUp(editor, "generate", 30);
    expect((await editor.client.rpc("retry_campaign", { campaign: ids.campaign })).error?.message).toBe("rate_limited");
    await release(editor, "generate");
    expect((await db.from("campaigns").select("status").eq("id", ids.campaign).single()).data?.status).toBe("failed");
  });

  it("cover adding a web page and processing a source again", async () => {
    const ws = await team("Limits on uploads");
    const { data: failed } = await db
      .from("sources")
      .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: "https://example.test/failed", status: "failed" })
      .select("id")
      .single();
    await useUp(editor, "upload", 300);
    const url = await editor.client.rpc("create_url_source", {
      ws,
      source_role: "fact_source",
      source_url: "https://example.test/new",
    });
    expect(url.error?.message).toBe("rate_limited");
    expect((await editor.client.rpc("retry_source", { source: failed!.id })).error?.message).toBe("rate_limited");
    await release(editor, "upload");
  });
});

describe("a crashed post job", () => {
  it("frees its post with a reason and leaves a finished campaign alone", async () => {
    const ws = await team("Crash after ready");
    const { campaign, en } = await seeded(ws);
    await db.from("post_variants").update({ busy: true, waiting_for_model: true }).eq("id", en);
    await inRolledBackTransaction(async (pg) => {
      await pg.query(
        `insert into public.jobs (workspace_id, type, payload, status, locked_at, attempts, max_attempts)
         values ($1, 'rewrite_post', $2::jsonb, 'running', now() - interval '11 minutes', 5, 5)`,
        [ws, JSON.stringify({ post_id: en, campaign_id: campaign, instruction: "" })],
      );
      await pg.query("select id from public.claim_jobs(20)");
      const post = await pg.query("select busy, waiting_for_model, error_code from public.post_variants where id = $1", [en]);
      expect(post.rows[0]).toEqual({ busy: false, waiting_for_model: false, error_code: "failed" });
      const row = await pg.query("select status from public.campaigns where id = $1", [campaign]);
      expect(row.rows[0]).toEqual({ status: "ready" });
    });
  });
});

describe("a job asked for again while it runs", () => {
  it("runs once more when it finishes, then is done", async () => {
    const ws = await team("Rerun");
    await inRolledBackTransaction(async (pg) => {
      const key = `check_post:${crypto.randomUUID()}`;
      const enqueue = () =>
        pg.query("select private.enqueue_job($1, 'check_post', $2::jsonb, $3)", [ws, JSON.stringify({ post_id: key }), key]);
      const state = async () =>
        (await pg.query("select id, status, rerun, attempts from public.jobs where dedupe_key = $1", [key])).rows[0];

      await enqueue();
      await pg.query("update public.jobs set status = 'running', attempts = 1, locked_at = now() where dedupe_key = $1", [key]);
      await enqueue();
      const running = await state();
      expect(running).toMatchObject({ status: "running", rerun: true, attempts: 1 });

      await pg.query("select public.finish_job($1)", [running.id]);
      expect(await state()).toMatchObject({ status: "queued", rerun: false, attempts: 0 });

      await pg.query("update public.jobs set status = 'running', attempts = 1, locked_at = now() where dedupe_key = $1", [key]);
      expect((await pg.query("select public.requeue_if_rerun($1) as again", [running.id])).rows[0]).toEqual({ again: false });
      await pg.query("select public.finish_job($1)", [running.id]);
      expect(await state()).toMatchObject({ status: "done", rerun: false });

      // A failed run asked for again is queued once more.
      await pg.query("update public.jobs set status = 'running', locked_at = now() where dedupe_key = $1", [key]);
      await enqueue();
      expect((await pg.query("select public.requeue_if_rerun($1) as again", [running.id])).rows[0]).toEqual({ again: true });
      expect(await state()).toMatchObject({ status: "queued", rerun: false });
    });
  });

  it("is settled only by the job runner", async () => {
    const id = crypto.randomUUID();
    expect((await alice.client.rpc("finish_job", { job: id })).error?.code).toBe(DENIED);
    expect((await alice.client.rpc("requeue_if_rerun", { job: id })).error?.code).toBe(DENIED);
  });
});
