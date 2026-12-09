import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentInput, EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { mockEmbedding } from "@/lib/ai/mock";
import { RetryLaterError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// A detail confirmed for a campaign fills the {{confirm:...}} placeholders of
// its posts, in every language, however it was confirmed. Before, only Supply
// filled them, and only in the posts that had an open flag at that moment and
// only in their copy: a fact confirmed in Facts (or in the form, or chosen in
// a conflict) left "To confirm: terms" in every post, a saved value never
// reached posts written since, and words for the graphic kept the token.

const db = serviceClient();
let owner: TestUser;

beforeAll(async () => {
  owner = await createUser("confirmed-details");
});
afterAll(deleteCreatedUsers);

type Seed = { attribute: string; subject: string; value_text: string; value_number?: number; currency?: string; value_date?: string; status?: string };

async function factSource(ws: string, facts: Seed[], extra: { title?: string; pending_campaign?: boolean; created_by?: string } = {}) {
  const text = facts.map((fact) => `${fact.subject}: ${fact.value_text}`).join("\n");
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title: "Pizza menu", status: "ready", ...extra })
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
      embedding: JSON.stringify(mockEmbedding(documentInput("Pizza menu", text), EMBEDDING_DIMENSIONS)),
    })
    .select("id")
    .single();
  if (chunk.error) throw chunk.error;
  const inserted = await db
    .from("facts")
    .insert(facts.map((fact) => ({ workspace_id: ws, source_id: source.data.id, chunk_id: chunk.data.id, status: "confirmed", ...fact }) as never))
    .select("id, attribute");
  if (inserted.error) throw inserted.error;
  return { id: source.data.id, facts: inserted.data };
}

const PIZZA: Seed[] = [
  { attribute: "price", subject: "Large pizza", value_text: "$18", value_number: 18, currency: "USD" },
  { attribute: "discount", subject: "Pizza week", value_text: "20% off", value_number: 20 },
  { attribute: "promo_end_date", subject: "Pizza week", value_text: "December 18, 2026", value_date: "2026-12-18" },
];
const TERMS = "Dine-in only";

/** Writing and the rule checks only: what the posts say before design. */
const WRITE_AND_CHECK = ["generate_campaign", "transcreate_campaign", "check_post", "check_copy", "rewrite_post"];

/** Runs the queued writing and check jobs here; with `everything`, the design and review pipeline too. */
async function drain(ws: string, everything = false) {
  for (let round = 0; round < 80; round++) {
    const { data: queued } = await db.from("jobs").select("*").eq("workspace_id", ws).eq("status", "queued").order("created_at");
    const jobs = (queued ?? []).filter((job) => everything || WRITE_AND_CHECK.includes(job.type));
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

async function campaign(ws: string, source: string, channels: string[], files: string[] = []) {
  const { data, error } = await owner.client.rpc("create_campaign", {
    ws,
    campaign_name: "Pizza week",
    campaign_audience: "Families nearby",
    campaign_objective: "promotion",
    campaign_objective_details: "",
    campaign_languages: ["en", "hi"],
    campaign_channels: channels,
    campaign_action: "learn_more",
    campaign_link: "https://example.test/pizza",
    campaign_message: "Pizza week is here",
    source_ids: [source],
    campaign_files: files,
  } as never);
  if (error) throw error;
  return data as string;
}

async function posts(id: string) {
  const { data } = await db.from("post_variants").select("*").eq("campaign_id", id);
  return data ?? [];
}

async function flags(id: string) {
  const { data } = await db.from("flags").select("id, post_variant_id, kind, field, status, detail, resolution_value").eq("campaign_id", id);
  return data ?? [];
}

/** Everything a post shows: copy, slides and the words for its graphic. */
const shown = (post: Awaited<ReturnType<typeof posts>>[number]) =>
  [post.headline, post.caption, post.cta, JSON.stringify(post.slides), JSON.stringify(post.image_text)].join("\n");

async function checkAgain(ws: string, post: { id: string; campaign_id: string }) {
  const { error } = await db.rpc("enqueue_job", {
    ws,
    job: "check_post",
    job_payload: { post_id: post.id, campaign_id: post.campaign_id },
    key: `check_post:${post.id}`,
  });
  if (error) throw error;
  await drain(ws);
}


async function state(id: string) {
  const ps = await posts(id);
  const fl = await flags(id);
  const out = ps.map((post) => ({
    lang: post.language,
    placeholder: shown(post).includes("{{confirm:terms}}"),
    dineIn: shown(post).includes(TERMS),
    takeout: shown(post).includes("Takeout only"),
    termsFlag: fl.filter((f) => f.post_variant_id === post.id && f.kind === "missing_fact" && f.field === "terms").map((f) => ({ status: f.status, detail: f.detail })),
    openClaims: fl.filter((f) => f.post_variant_id === post.id && f.kind === "unverified_claim" && f.status === "open").map((f) => [f.field, (f.detail as { kind?: string }).kind]),
  }));
  return out;
}

async function menuAndFlyer(name: string) {
  const ws = await createWorkspace(owner, name);
  const menu = await factSource(ws, [...PIZZA, { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" }]);
  const flyer = await factSource(ws, [{ attribute: "terms", subject: "Pizza week", value_text: "Takeout only", status: "extracted" }], {
    title: "Pizza week flyer",
    pending_campaign: true,
    created_by: owner.id,
  });
  const menuTerms = menu.facts.find((fact) => fact.attribute === "terms")!.id;
  const flyerTerms = flyer.facts[0]!.id;
  const id = await campaign(ws, menu.id, ["bluesky"], [flyer.id]);
  await db.from("jobs").update({ status: "done" }).eq("workspace_id", ws).eq("type", "crosscheck_facts").eq("status", "queued");
  await drain(ws);
  return { ws, id, menuTerms, flyerTerms };
}

describe("one waited fact confirmed, the other rejected or deleted", () => {
  for (const everything of [false, true]) {
    it(`fills the confirmed one once the other is rejected (with the conflict check ${everything ? "run" : "not run"})`, async () => {
      const { ws, id, menuTerms, flyerTerms } = await menuAndFlyer(`S1 reject ${everything}`);
      await state(id);
      await owner.client.from("facts").update({ status: "confirmed" }).eq("id", menuTerms);
      await drain(ws, everything);
      await state(id);
      await owner.client.from("facts").update({ status: "rejected" }).eq("id", flyerTerms);
      await drain(ws, everything);
      const after = await state(id);
      expect(after.every((post) => !post.placeholder && post.dineIn)).toBe(true);
    });
  }
  it("fills the confirmed one once the other is deleted", async () => {
    const { ws, id, menuTerms, flyerTerms } = await menuAndFlyer("S1 delete");
    await owner.client.from("facts").update({ status: "confirmed" }).eq("id", menuTerms);
    await drain(ws);
    const del = await db.from("facts").delete().eq("id", flyerTerms);
    expect(del.error).toBeNull();
    await drain(ws);
    const after = await state(id);
    expect(after.every((post) => !post.placeholder && post.dineIn)).toBe(true);
  });
});

describe("a file moved into the campaign after its posts were written", () => {
  it("does not fill a business value while the moved file's own value still waits", async () => {
    const ws = await createWorkspace(owner, "S2 moved waits");
    const menu = await factSource(ws, [...PIZZA, { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" }]);
    const menuTerms = menu.facts.find((fact) => fact.attribute === "terms")!.id;
    const id = await campaign(ws, menu.id, ["bluesky"]);
    await drain(ws);
    await state(id);
    const flyer = await factSource(ws, [{ attribute: "terms", subject: "Pizza week", value_text: "Takeout only", status: "extracted" }], { title: "Pizza week flyer" });
    const moved = await owner.client.rpc("move_source_to_campaign", { source: flyer.id, campaign: id } as never);
    expect(moved.error).toBeNull();
    await drain(ws, true);
    await state(id);
    await owner.client.from("facts").update({ status: "confirmed" }).eq("id", menuTerms);
    await drain(ws);
    const after = await state(id);
    // The campaign's own (moved) file still waits: the business value must not stand in for it.
    expect(after.some((post) => post.dineIn)).toBe(false);
  });

  it("fills the moved file's value once it is confirmed", async () => {
    const ws = await createWorkspace(owner, "S2 moved only");
    const menu = await factSource(ws, PIZZA);
    const id = await campaign(ws, menu.id, ["bluesky"]);
    await drain(ws);
    await state(id);
    const flyer = await factSource(ws, [{ attribute: "terms", subject: "Pizza week", value_text: "Takeout only", status: "extracted" }], { title: "Pizza week flyer" });
    const moved = await owner.client.rpc("move_source_to_campaign", { source: flyer.id, campaign: id } as never);
    expect(moved.error).toBeNull();
    await drain(ws, true);
    await owner.client.from("facts").update({ status: "confirmed" }).eq("id", flyer.facts[0]!.id);
    await drain(ws, true);
    for (const post of await posts(id)) await checkAgain(ws, post);
    const after = await state(id);
    expect(after.every((post) => !post.placeholder && post.takeout)).toBe(true);
  });
});

describe("a waited fact the checks made usable without a person", () => {
  it("does not block a confirmed fact that agrees with it", async () => {
    const { ws, id, menuTerms, flyerTerms } = await menuAndFlyer("S4 auto usable");
    // The flyer's terms agree with the menu's, and the checks agree: usable without a person, still extracted.
    await db.from("facts").update({ value_text: TERMS }).eq("id", flyerTerms);
    await db.from("facts").update({ check_status: "agreed", states_money_or_date: false } as never).eq("id", flyerTerms);
    // Still extracted, but the checks agree and it no longer needs a person.
    expect((await db.from("facts").select("status, needs_person").eq("id", flyerTerms).single()).data).toMatchObject({ status: "extracted", needs_person: false });
    await owner.client.from("facts").update({ status: "confirmed" }).eq("id", menuTerms);
    await drain(ws);
    for (const post of await posts(id)) await checkAgain(ws, post);
    const after = await state(id);
    expect(after.every((post) => !post.placeholder && post.dineIn)).toBe(true);
  });
});

describe("two true facts of one kind about different subjects", () => {
  it("confirming the relevant one fills; confirming both does not leave it stuck forever", async () => {
    const ws = await createWorkspace(owner, "U subjects");
    const menu = await factSource(ws, [
      ...PIZZA,
      { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" },
      { attribute: "terms", subject: "Catering orders", value_text: "48 hours notice", status: "extracted" },
    ]);
    const pizzaTerms = menu.facts.filter((fact) => fact.attribute === "terms")[0]!.id;
    const ids = menu.facts.filter((fact) => fact.attribute === "terms").map((f) => f.id);
    const id = await campaign(ws, menu.id, ["bluesky"]);
    await drain(ws);
    await state(id);
    const which = await db.from("facts").select("id, subject").in("id", ids);
    const pizza = which.data!.find((f) => f.subject === "Pizza week")!.id;
    const catering = which.data!.find((f) => f.subject === "Catering orders")!.id;
    void pizzaTerms;
    await owner.client.from("facts").update({ status: "confirmed" }).eq("id", pizza);
    await drain(ws);
    for (const post of await posts(id)) await checkAgain(ws, post);
    const one = await state(id);
    await owner.client.from("facts").update({ status: "confirmed" }).eq("id", catering);
    await drain(ws);
    for (const post of await posts(id)) await checkAgain(ws, post);
    await state(id);
    expect(one.every((post) => !post.placeholder && post.dineIn)).toBe(true);
  });
});

describe("a filled value with no claim citing its fact", () => {
  for (const change of ["correct", "delete"] as const) {
    it(`flags the old value on ${change} even with no claim citing the fact`, async () => {
      const ws = await createWorkspace(owner, `F ${change}`);
      const source = await factSource(ws, [...PIZZA, { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" }]);
      const terms = source.facts.find((fact) => fact.attribute === "terms")!.id;
      const id = await campaign(ws, source.id, ["bluesky"]);
      await drain(ws);
      await owner.client.from("facts").update({ status: "confirmed" }).eq("id", terms);
      await drain(ws);
      for (const post of await posts(id)) {
        expect((post.claims as { factId?: string }[]).some((c) => c.factId === terms)).toBe(true);
        await db.from("post_variants").update({ claims: (post.claims as { factId?: string }[]).filter((c) => c.factId !== terms) }).eq("id", post.id);
      }
      await db.from("jobs").update({ status: "done" }).eq("workspace_id", ws).eq("status", "queued");
      if (change === "correct") await owner.client.from("facts").update({ value_text: "Takeout only" }).eq("id", terms);
      else expect((await db.from("facts").delete().eq("id", terms)).error).toBeNull();
      const queued = await db.from("jobs").select("type").eq("workspace_id", ws).eq("type", "check_post").eq("status", "queued");
      expect(queued.data?.length ?? 0).toBeGreaterThan(0);
      await drain(ws);
      const after = await state(id);
      expect(after.every((post) => post.openClaims.some(([field]) => field === TERMS))).toBe(true);
    });
  }
});
