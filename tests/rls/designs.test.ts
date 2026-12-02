import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { addMember, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Each post has a design, created with it; members read it and only owners
// and editors save it, through save_design. Jobs these tests queue are marked
// done at once, so no job runner on this database checks the posts.

const DENIED = "42501";
const db = serviceClient();

let alice: TestUser; // owner of every team workspace
let bob: TestUser; // owner of his own workspace only
let editor: TestUser;
let reviewer: TestUser;
let bobs: string;

beforeAll(async () => {
  [alice, bob, editor, reviewer] = await Promise.all([
    createUser("design-alice"),
    createUser("design-bob"),
    createUser("design-editor"),
    createUser("design-reviewer"),
  ]);
  bobs = await createWorkspace(bob, "Bob's designs");
});
afterAll(deleteCreatedUsers);

async function team(name: string) {
  const ws = await createWorkspace(alice, name);
  await addMember(alice, ws, editor, "editor");
  await addMember(alice, ws, reviewer, "reviewer");
  return ws;
}

/** A ready campaign with one post per entry, written as the job runner writes them. */
async function posts(ws: string, entries: { template_key?: string | null; format?: "single" | "carousel"; channel?: "instagram" | "facebook" }[]) {
  const campaign = await db
    .from("campaigns")
    .insert({
      workspace_id: ws,
      name: "Designs",
      audience: "Everyone",
      objective: "promotion",
      languages: ["en"],
      channels: ["instagram", "facebook"],
      desired_action: "learn_more",
      status: "ready",
    })
    .select("id")
    .single();
  if (campaign.error) throw campaign.error;
  const inserted = await db
    .from("post_variants")
    .insert(
      entries.map((entry, i) => ({
        workspace_id: ws,
        campaign_id: campaign.data.id,
        channel: entry.channel ?? (i === 0 ? "instagram" : "facebook"),
        language: "en",
        format: entry.format ?? "single",
        headline: "Spring sale",
        caption: "Everything 20% off.",
        cta: "Shop",
        slides: [],
        template_key: entry.template_key ?? null,
        checked_at: new Date().toISOString(),
      })),
    )
    .select("id");
  if (inserted.error) throw inserted.error;
  return { campaign: campaign.data.id, posts: inserted.data.map((row) => row.id) };
}

async function quiet(post: string) {
  await db.from("jobs").update({ status: "done" }).eq("dedupe_key", `check_post:${post}`).eq("status", "queued");
}

const doc = (extra: Record<string, unknown> = {}) => ({ version: 1, template: "announcement", text: {}, frames: {}, ...extra });

const save = (user: TestUser, post: string, design: unknown, revision = 1) =>
  user.client.rpc("save_design", { post, design: design as never, base_revision: revision });

describe("a post's design", () => {
  it("is created with the post, starting from the template the post was written with", async () => {
    const ws = await team("Design created");
    const { posts: ids } = await posts(ws, [{ template_key: "split" }, { template_key: "made-up", format: "carousel" }]);
    const { data } = await db.from("designs").select("post_variant_id, template_key, scene, revision").in("post_variant_id", ids);
    const byPost = new Map(data!.map((row) => [row.post_variant_id, row]));
    expect(byPost.get(ids[0]!)).toMatchObject({ template_key: "split", revision: 1, scene: doc({ template: "split" }) });
    // A template the app does not know falls back by format.
    expect(byPost.get(ids[1]!)).toMatchObject({ template_key: "carousel", scene: doc({ template: "carousel" }) });
  });

  it("is readable by every member and by no one else, and goes with its post", async () => {
    const ws = await team("Design read");
    const { campaign, posts: ids } = await posts(ws, [{}]);
    for (const user of [alice, editor, reviewer]) {
      const { data } = await user.client.from("designs").select("post_variant_id").eq("post_variant_id", ids[0]!);
      expect(data).toHaveLength(1);
    }
    expect((await bob.client.from("designs").select("id").eq("post_variant_id", ids[0]!)).data).toEqual([]);
    await db.from("campaigns").delete().eq("id", campaign);
    expect((await db.from("designs").select("id").eq("post_variant_id", ids[0]!)).data).toEqual([]);
  });

  it("allows no direct writes from the browser", async () => {
    const ws = await team("Design writes");
    const { posts: ids } = await posts(ws, [{}]);
    const update = await alice.client.from("designs").update({ template_key: "quote" }).eq("post_variant_id", ids[0]!).select("id");
    expect(update.error?.code).toBe(DENIED);
    const insert = await alice.client
      .from("designs")
      .insert({ workspace_id: ws, post_variant_id: ids[0]!, template_key: "quote", scene: doc() });
    expect(insert.error?.code).toBe(DENIED);
  });
});

describe("saving a design", () => {
  it("is for owners and editors, counts revisions, and refuses a save over a newer one", async () => {
    const ws = await team("Design save");
    const { posts: ids } = await posts(ws, [{}]);
    const post = ids[0]!;
    for (const user of [reviewer, bob]) {
      expect((await save(user, post, doc())).error?.code).toBe(DENIED);
    }
    expect(await save(editor, post, doc({ frames: { "0:1:1": { layers: { headline: { x: 0.1 } } } } }))).toMatchObject({ data: 2, error: null });
    expect(await save(alice, post, doc({ template: "quote" }), 2)).toMatchObject({ data: 3, error: null });
    // Editor saves from the copy they opened at revision 2: refused.
    expect((await save(editor, post, doc(), 2)).error?.message).toBe("stale_design");
    const { data } = await db.from("designs").select("template_key, revision, updated_by").eq("post_variant_id", post).single();
    expect(data).toEqual({ template_key: "quote", revision: 3, updated_by: alice.id });
    await quiet(post);
  });

  it("checks the post again only when text typed into the graphic changed", async () => {
    const ws = await team("Design text");
    const { campaign, posts: ids } = await posts(ws, [{}]);
    const post = ids[0]!;
    const statementCheck = () => db.from("jobs").select("status, payload").eq("dedupe_key", `verify_claims:${campaign}:en`);
    // Moving a layer changes no words.
    expect((await save(editor, post, doc({ frames: { "0:4:5": { layers: { headline: { y: 0.2 } } } } }))).error).toBeNull();
    let row = await db.from("post_variants").select("checked_at").eq("id", post).single();
    expect(row.data?.checked_at).not.toBeNull();
    expect((await db.from("jobs").select("id").eq("dedupe_key", `check_post:${post}`)).data).toEqual([]);
    expect((await statementCheck()).data).toEqual([]);

    expect((await save(editor, post, doc({ text: { "0:headline": "Now $45" } }), 2)).error).toBeNull();
    row = await db.from("post_variants").select("checked_at").eq("id", post).single();
    expect(row.data?.checked_at).toBeNull();
    const { data: jobs } = await db.from("jobs").select("status").eq("dedupe_key", `check_post:${post}`);
    expect(jobs).toEqual([{ status: "queued" }]);
    // On a ready campaign the model looks for unsupported statements too, as after a rewrite.
    expect((await statementCheck()).data).toEqual([{ status: "queued", payload: { campaign_id: campaign, language: "en" } }]);
    await db.from("jobs").update({ status: "done" }).eq("dedupe_key", `verify_claims:${campaign}:en`);
    await quiet(post);
  });

  it("refuses posts in review or being rewritten", async () => {
    const ws = await team("Design locked");
    const { posts: ids } = await posts(ws, [{}, {}]);
    await db.from("post_variants").update({ status: "in_review" }).eq("id", ids[0]!);
    await db.from("post_variants").update({ busy: true }).eq("id", ids[1]!);
    expect((await save(alice, ids[0]!, doc())).error?.message).toBe("post_locked");
    expect((await save(alice, ids[1]!, doc())).error?.message).toBe("post_busy");
  });

  it("refuses documents the app could not have written", async () => {
    const ws = await team("Design shape");
    const { posts: ids } = await posts(ws, [{}]);
    const post = ids[0]!;
    const { data: theirs } = await db
      .from("assets")
      .insert({ workspace_id: bobs, storage_path: `${bobs}/${crypto.randomUUID()}/x.png`, kind: "image" })
      .select("id")
      .single();
    for (const bad of [
      "not an object",
      [],
      doc({ version: 2 }),
      doc({ template: "made-up" }),
      doc({ text: { "0:headline": 5 } }),
      doc({ text: { "0:headline": "x".repeat(501) } }),
      doc({ photo: theirs!.id }),
      doc({ photo: crypto.randomUUID() }),
      doc({ frames: { "0:1:1": { layers: { a: { x: "x".repeat(70_000) } } } } }),
    ]) {
      expect((await save(alice, post, bad)).error?.message, JSON.stringify(bad).slice(0, 60)).toBe("invalid_design");
    }
    const { data: ours } = await db
      .from("assets")
      .insert({ workspace_id: ws, storage_path: `${ws}/${crypto.randomUUID()}/y.png`, kind: "image" })
      .select("id")
      .single();
    expect((await save(alice, post, doc({ photo: ours!.id }))).error).toBeNull();
    expect((await save(alice, post, doc({ photo: null }), 2)).error).toBeNull();
  });
});

describe("a design over time", () => {
  it("can still be saved after its chosen photo is deleted, but not switched to a missing one", async () => {
    const ws = await team("Design deleted photo");
    const { posts: ids } = await posts(ws, [{}]);
    const post = ids[0]!;
    const { data: photo } = await db
      .from("assets")
      .insert({ workspace_id: ws, storage_path: `${ws}/${crypto.randomUUID()}/z.png`, kind: "image" })
      .select("id")
      .single();
    expect((await save(editor, post, doc({ photo: photo!.id }))).error).toBeNull();
    await db.from("assets").delete().eq("id", photo!.id);
    // Keeping the photo it already had is fine; the app draws nothing for it.
    expect((await save(editor, post, doc({ photo: photo!.id, frames: { "0:1:1": { layers: { headline: { x: 0.2 } } } } }), 2)).error).toBeNull();
    expect((await save(editor, post, doc({ photo: crypto.randomUUID() }), 3)).error?.message).toBe("invalid_design");
  });

  it("drops claim flags that only the old typed text raised, and keeps checked ones and statements", async () => {
    const ws = await team("Design stale flags");
    const { campaign, posts: ids } = await posts(ws, [{}]);
    const post = ids[0]!;
    const flag = (field: string, status: "open" | "resolved", detail: Record<string, string>) => ({
      workspace_id: ws,
      campaign_id: campaign,
      post_variant_id: post,
      kind: "unverified_claim" as const,
      field,
      status,
      detail,
    });
    await db.from("flags").insert([
      flag("$45", "open", { kind: "amount", part: "graphic" }),
      flag("$40", "resolved", { kind: "amount", part: "caption" }),
      flag("Best in town", "open", { kind: "statement" }),
    ]);
    expect((await save(editor, post, doc({ text: { "0:headline": "Spring sale" } }))).error).toBeNull();
    const { data } = await db.from("flags").select("field, status").eq("post_variant_id", post).order("field");
    expect(data).toEqual([
      { field: "$40", status: "resolved" },
      { field: "Best in town", status: "open" },
    ]);
    await quiet(post);
  });

  it("gets a supplied detail where its typed text has the placeholder, and a new revision", async () => {
    const ws = await team("Design supplied");
    const { campaign, posts: ids } = await posts(ws, [{}]);
    const post = ids[0]!;
    // The post's own copy has no placeholder; only the graphic's typed text does.
    expect((await save(editor, post, doc({ text: { "0:headline": "Ends {{confirm:promo_end_date}}", "0:cta": "Shop" } }))).error).toBeNull();
    await quiet(post);
    const { data: flag } = await db
      .from("flags")
      .insert({ workspace_id: ws, campaign_id: campaign, post_variant_id: post, kind: "missing_fact", field: "promo_end_date" })
      .select("id")
      .single();
    const supplied = await editor.client.rpc("resolve_missing_fact", {
      flag: flag!.id,
      post_texts: { [post]: "March 31, 2027" },
      fact_value_text: "March 31, 2027",
      fact_value_number: null as unknown as number,
      fact_currency: "",
      fact_value_date: "2027-03-31",
      save_fact: false,
    });
    expect(supplied).toMatchObject({ data: 1, error: null });
    const { data } = await db.from("designs").select("scene, revision").eq("post_variant_id", post).single();
    expect(data?.scene).toMatchObject({ text: { "0:headline": "Ends March 31, 2027", "0:cta": "Shop" } });
    expect(data?.revision).toBe(3);
    // An editor still holding revision 2 cannot write the placeholder back.
    expect((await save(editor, post, doc({ text: { "0:headline": "Ends {{confirm:promo_end_date}}" } }), 2)).error?.message).toBe("stale_design");
    await quiet(post);
  });
});
