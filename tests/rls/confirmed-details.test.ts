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

describe("a detail confirmed for a campaign fills its posts", () => {
  it("fills every post in every language when the waiting fact is confirmed in Facts", async () => {
    const ws = await createWorkspace(owner, "Terms confirmed in Facts");
    const source = await factSource(ws, [...PIZZA, { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" }]);
    const terms = source.facts.find((fact) => fact.attribute === "terms")!.id;
    const id = await campaign(ws, source.id, ["bluesky", "instagram"]);
    await drain(ws);

    let written = await posts(id);
    expect(written).toHaveLength(4);
    for (const post of written) expect(shown(post)).toContain("{{confirm:terms}}");
    expect((await flags(id)).filter((flag) => flag.kind === "missing_fact" && flag.field === "terms" && flag.status === "open")).toHaveLength(4);

    // "Confirm" on the Facts page, or "Yes" in the form's key details: the same update.
    const confirmed = await owner.client.from("facts").update({ status: "confirmed" }).eq("id", terms).select("id");
    expect(confirmed.data).toHaveLength(1);
    await drain(ws);

    written = await posts(id);
    for (const post of written) {
      expect(shown(post), `${post.language} ${post.channel}`).not.toContain("{{confirm:terms}}");
      expect(post.caption + JSON.stringify(post.image_text), `${post.language} ${post.channel}`).toContain(TERMS);
    }
    const after = await flags(id);
    expect(after.filter((flag) => flag.kind === "missing_fact" && flag.field === "terms" && flag.status === "open")).toEqual([]);
    // Nothing left says a fact waits for a person, and the filled value is backed.
    expect(after.filter((flag) => flag.status === "open" && (flag.detail as { reason?: string }).reason)).toEqual([]);
    expect(after.filter((flag) => flag.kind === "unverified_claim" && flag.status === "open")).toEqual([]);
  });

  it("fills designed posts too: their copy, the words for the graphic and the design's own text", async () => {
    const ws = await createWorkspace(owner, "Terms after design");
    const source = await factSource(ws, [...PIZZA, { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" }]);
    const terms = source.facts.find((fact) => fact.attribute === "terms")!.id;
    const id = await campaign(ws, source.id, ["instagram", "facebook"]);
    await drain(ws, true);
    const designed = await posts(id);
    expect(designed).toHaveLength(4);
    const { data: designs } = await db.from("designs").select("post_variant_id").in("post_variant_id", designed.map((post) => post.id));
    expect(designs!.length).toBeGreaterThan(0);
    // A person typed the placeholder into one graphic as well.
    const typedInto = designs![0]!.post_variant_id;
    const { data: scene } = await db.from("designs").select("scene").eq("post_variant_id", typedInto).single();
    await db
      .from("designs")
      .update({ scene: { ...(scene!.scene as object), text: { "0:subhead": "Terms: {{confirm:terms}}" } } })
      .eq("post_variant_id", typedInto);

    expect((await owner.client.from("facts").update({ status: "confirmed" }).eq("id", terms).select("id")).data).toHaveLength(1);
    await drain(ws, true);

    for (const post of await posts(id)) expect(shown(post), `${post.language} ${post.channel}`).not.toContain("{{confirm:");
    const after = await db.from("designs").select("scene").eq("post_variant_id", typedInto).single();
    expect(JSON.stringify((after.data!.scene as { text?: unknown }).text)).toContain(`Terms: ${TERMS}`);
    expect((await flags(id)).filter((flag) => flag.kind === "missing_fact" && flag.status === "open")).toEqual([]);
  });

  it("fills an end date chosen in a conflict in each language's own format", async () => {
    const ws = await createWorkspace(owner, "Date confirmed");
    const source = await factSource(ws, [
      ...PIZZA.filter((fact) => fact.attribute !== "promo_end_date"),
      { attribute: "terms", subject: "Pizza week", value_text: TERMS },
      { attribute: "promo_end_date", subject: "Pizza week", value_text: "Dec 9, 2026", value_date: "2026-12-09", status: "extracted" },
    ]);
    const end = source.facts.find((fact) => fact.attribute === "promo_end_date")!.id;
    const id = await campaign(ws, source.id, ["facebook"]);
    await drain(ws);
    for (const post of await posts(id)) expect(shown(post)).toContain("{{confirm:promo_end_date}}");

    // A person corrects the date and confirms it (the form's "Change", or "Use this value").
    const changed = await owner.client
      .from("facts")
      .update({ status: "confirmed", value_text: "December 18, 2026", value_date: "2026-12-18" })
      .eq("id", end)
      .select("id");
    expect(changed.data).toHaveLength(1);
    await drain(ws);

    const byLanguage = new Map((await posts(id)).map((post) => [post.language, post]));
    expect(shown(byLanguage.get("en")!)).toContain("December 18, 2026");
    expect(shown(byLanguage.get("hi")!)).toContain(new Intl.DateTimeFormat("hi", { dateStyle: "long", timeZone: "UTC" }).format(new Date("2026-12-18T00:00:00Z")));
    for (const post of byLanguage.values()) expect(shown(post)).not.toContain("{{confirm:");
    expect((await flags(id)).filter((flag) => flag.kind === "missing_fact" && flag.status === "open")).toEqual([]);
  });

  it("fills the words for the graphic when supplied, and posts written later from the saved value", async () => {
    const ws = await createWorkspace(owner, "Terms supplied");
    const source = await factSource(ws, PIZZA);
    const id = await campaign(ws, source.id, ["instagram"]);
    await drain(ws);
    let written = await posts(id);
    const english = written.find((post) => post.language === "en")!;
    const hindi = written.find((post) => post.language === "hi")!;
    // The placeholder sits in the words for the graphic only.
    await db
      .from("post_variants")
      .update({
        caption: english.caption.replaceAll("{{confirm:terms}}", ""),
        image_text: { ...(english.image_text as object), subline: "Terms: {{confirm:terms}}" },
      })
      .eq("id", english.id);

    const open = (await flags(id)).filter((flag) => flag.kind === "missing_fact" && flag.field === "terms" && flag.status === "open");
    const { data: flag } = await db.from("flags").select("id").eq("post_variant_id", english.id).eq("field", "terms").eq("status", "open").single();
    const supplied = await owner.client.rpc("resolve_missing_fact", {
      flag: flag!.id,
      post_texts: Object.fromEntries(open.map((row) => [row.post_variant_id, TERMS])),
      fact_value_text: TERMS,
      fact_value_number: null as unknown as number,
      fact_currency: "",
      fact_value_date: null as unknown as string,
      save_fact: true,
    });
    expect(supplied.error).toBeNull();
    await drain(ws);
    written = await posts(id);
    for (const post of written) expect(shown(post)).not.toContain("{{confirm:terms}}");
    expect(JSON.stringify(written.find((post) => post.id === english.id)!.image_text)).toContain(`Terms: ${TERMS}`);

    // The Hindi post is written again (a rewrite, a later language) with the placeholder back.
    const { data: again } = await db.from("post_variants").select("caption").eq("id", hindi.id).single();
    await db.from("post_variants").update({ caption: `${again!.caption}\n{{confirm:terms}}` }).eq("id", hindi.id);
    await checkAgain(ws, hindi);
    const rewritten = (await posts(id)).find((post) => post.id === hindi.id)!;
    expect(rewritten.caption).not.toContain("{{confirm:terms}}");
    expect(rewritten.caption).toContain(TERMS);
    expect((await flags(id)).filter((row) => row.kind === "missing_fact" && row.field === "terms" && row.status === "open")).toEqual([]);
  });
});

describe("only what a post waited for fills it", () => {
  it("does not fill a business file's terms while the campaign's own flyer still waits on its own", async () => {
    const ws = await createWorkspace(owner, "Menu and flyer");
    const menu = await factSource(ws, [...PIZZA, { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" }]);
    const flyer = await factSource(ws, [{ attribute: "terms", subject: "Pizza week", value_text: "Takeout only", status: "extracted" }], {
      title: "Pizza week flyer",
      pending_campaign: true,
      created_by: owner.id,
    });
    const menuTerms = menu.facts.find((fact) => fact.attribute === "terms")!.id;
    const flyerTerms = flyer.facts[0]!.id;
    const id = await campaign(ws, menu.id, ["bluesky"], [flyer.id]);
    // Writing waits for the files to be cross-checked; that check is not what this is about.
    await db.from("jobs").update({ status: "done" }).eq("workspace_id", ws).eq("type", "crosscheck_facts").eq("status", "queued");
    await drain(ws);
    let written = await posts(id);
    expect(written.length).toBeGreaterThan(0);
    for (const post of written) expect(shown(post)).toContain("{{confirm:terms}}");

    // The menu's terms are confirmed: the flyer's, this campaign's own, are still undecided.
    expect((await owner.client.from("facts").update({ status: "confirmed" }).eq("id", menuTerms).select("id")).data).toHaveLength(1);
    await drain(ws);
    // Checked again later (any change queues it): still nothing chosen for the person.
    await checkAgain(ws, written[0]!);
    written = await posts(id);
    for (const post of written) {
      expect(shown(post), `${post.language}`).toContain("{{confirm:terms}}");
      expect(shown(post), `${post.language}`).not.toContain(TERMS);
    }
    expect((await flags(id)).filter((flag) => flag.kind === "missing_fact" && flag.field === "terms" && flag.status === "open")).toHaveLength(
      written.length,
    );

    // The flyer's terms are confirmed too, and say otherwise: a person chooses, nothing is filled.
    expect((await owner.client.from("facts").update({ status: "confirmed" }).eq("id", flyerTerms).select("id")).data).toHaveLength(1);
    await drain(ws);
    await checkAgain(ws, written[0]!);
    for (const post of await posts(id)) {
      expect(shown(post), `${post.language}`).toContain("{{confirm:terms}}");
      expect(shown(post), `${post.language}`).not.toContain(TERMS);
      expect(shown(post), `${post.language}`).not.toContain("Takeout only");
    }

    // The menu's terms turn out not to apply here: the one value left is filled.
    expect((await owner.client.from("facts").update({ status: "rejected" }).eq("id", menuTerms).select("id")).data).toHaveLength(1);
    await drain(ws);
    for (const post of await posts(id)) {
      expect(shown(post), `${post.language}`).not.toContain("{{confirm:terms}}");
      expect(post.caption + JSON.stringify(post.image_text), `${post.language}`).toContain("Takeout only");
      expect(shown(post), `${post.language}`).not.toContain(TERMS);
    }
  });

  it("never fills in a confirmed fact the post did not wait for", async () => {
    const ws = await createWorkspace(owner, "Unrelated terms");
    const source = await factSource(ws, PIZZA);
    const id = await campaign(ws, source.id, ["bluesky"]);
    await drain(ws);
    const written = await posts(id);
    for (const post of written) expect(shown(post)).toContain("{{confirm:terms}}");

    // A confirmed fact of the same kind about something else in the same file, which the posts were
    // not written from (beyond the facts generation read, say): changing it checks the posts again.
    const other = await db
      .from("facts")
      .insert({ workspace_id: ws, source_id: source.id, subject: "Catering orders", attribute: "terms", value_text: "48 hours notice", status: "confirmed" })
      .select("id")
      .single();
    expect(other.error).toBeNull();
    expect((await owner.client.from("facts").update({ value_text: "72 hours notice" }).eq("id", other.data!.id).select("id")).data).toHaveLength(1);
    await drain(ws);
    for (const post of written) await checkAgain(ws, post);

    for (const post of await posts(id)) {
      expect(shown(post), `${post.language}`).toContain("{{confirm:terms}}");
      expect(shown(post), `${post.language}`).not.toContain("hours notice");
    }
    expect((await flags(id)).filter((flag) => flag.kind === "missing_fact" && flag.field === "terms" && flag.status === "open")).toHaveLength(
      written.length,
    );
  });
});

describe("a filled value stays tied to its fact", () => {
  it("cites the fact it filled, and flags the old value once the fact is corrected", async () => {
    const ws = await createWorkspace(owner, "Terms corrected");
    const source = await factSource(ws, [...PIZZA, { attribute: "terms", subject: "Pizza week", value_text: TERMS, status: "extracted" }]);
    const terms = source.facts.find((fact) => fact.attribute === "terms")!.id;
    const id = await campaign(ws, source.id, ["bluesky"]);
    await drain(ws);
    expect((await owner.client.from("facts").update({ status: "confirmed" }).eq("id", terms).select("id")).data).toHaveLength(1);
    await drain(ws);

    const filled = await posts(id);
    for (const post of filled) {
      expect(post.caption + JSON.stringify(post.image_text), `${post.language}`).toContain(TERMS);
      expect(post.claims as unknown[], `${post.language}`).toContainEqual({ text: TERMS, factId: terms });
    }
    const closed = (await flags(id)).filter((flag) => flag.kind === "missing_fact" && flag.field === "terms");
    expect(closed.map((flag) => [flag.status, (flag.detail as { filled_from?: string }).filled_from])).toEqual(
      filled.map(() => ["resolved", terms]),
    );
    // Checked again while the fact still says so: nothing to flag.
    await checkAgain(ws, filled[0]!);
    expect((await flags(id)).filter((flag) => flag.status === "open")).toEqual([]);

    // The person corrects the fact: every post that says the old value is caught.
    expect((await owner.client.from("facts").update({ value_text: "Takeout only" }).eq("id", terms).select("id")).data).toHaveLength(1);
    await drain(ws);
    const after = await flags(id);
    for (const post of await posts(id)) {
      expect(shown(post)).toContain(TERMS);
      expect(
        after.filter((flag) => flag.post_variant_id === post.id && flag.kind === "unverified_claim" && flag.status === "open").map((flag) => flag.field),
        `${post.language}`,
      ).toContain(TERMS);
    }
  });

  it("flags a filled date once its fact is rejected", async () => {
    const ws = await createWorkspace(owner, "Date rejected");
    const source = await factSource(ws, [
      ...PIZZA.filter((fact) => fact.attribute !== "promo_end_date"),
      { attribute: "terms", subject: "Pizza week", value_text: TERMS },
      { attribute: "promo_end_date", subject: "Pizza week", value_text: "December 18, 2026", value_date: "2026-12-18", status: "extracted" },
    ]);
    const end = source.facts.find((fact) => fact.attribute === "promo_end_date")!.id;
    const id = await campaign(ws, source.id, ["facebook"]);
    await drain(ws);
    expect((await owner.client.from("facts").update({ status: "confirmed" }).eq("id", end).select("id")).data).toHaveLength(1);
    await drain(ws);
    const filled = await posts(id);
    const values = new Map(filled.map((post) => [post.id, post.language === "en" ? "December 18, 2026" : new Intl.DateTimeFormat("hi", { dateStyle: "long", timeZone: "UTC" }).format(new Date("2026-12-18T00:00:00Z"))]));
    for (const post of filled) expect(shown(post), `${post.language}`).toContain(values.get(post.id));
    // The filled date is backed on a later check too, in both languages, and through design and review.
    for (const post of filled) await checkAgain(ws, post);
    expect((await flags(id)).filter((flag) => flag.status === "open")).toEqual([]);
    await drain(ws, true);
    expect((await flags(id)).filter((flag) => flag.status === "open")).toEqual([]);

    expect((await owner.client.from("facts").update({ status: "rejected" }).eq("id", end).select("id")).data).toHaveLength(1);
    await drain(ws);
    const after = await flags(id);
    for (const post of filled) {
      const open = after.filter((flag) => flag.post_variant_id === post.id && flag.status === "open");
      expect(open.some((flag) => flag.kind === "unverified_claim" && values.get(post.id)!.includes(flag.field)), `${post.language}`).toBe(true);
    }
  });
});
