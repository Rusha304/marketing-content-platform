import { MockLanguageModelV4 } from "ai/test";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { documentInput, EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { mockEmbedding } from "@/lib/ai/mock";
import { handlers } from "@/lib/jobs/handlers";
import { setCrosscheckDepsForTests } from "@/lib/jobs/handlers/crosscheck";
import { RetryLaterError } from "@/lib/jobs/errors";
import type { Job } from "@/lib/jobs/runner";
import { addMember, anonClient, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Independent fact checks: grounding, a second reading and conflicts between
// sources, then the gate that keeps unconfirmed prices, discounts and dates
// (and anything the checks did not agree on) away from the AI.

const db = serviceClient();
let owner: TestUser;
let editor: TestUser;
let reviewer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  [owner, editor, reviewer, stranger] = await Promise.all([
    createUser("facts-owner"),
    createUser("facts-editor"),
    createUser("facts-reviewer"),
    createUser("facts-stranger"),
  ]);
});
afterAll(deleteCreatedUsers);
afterEach(() => setCrosscheckDepsForTests({}));

async function team(name: string) {
  const ws = await createWorkspace(owner, name);
  await addMember(owner, ws, editor, "editor");
  await addMember(owner, ws, reviewer, "reviewer");
  return ws;
}

/** A ready fact source holding `text` as one embedded chunk, its facts read by the mock extractor as the job would. */
async function readSource(ws: string, title: string, text: string) {
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title, status: "processing" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const chunk = await db.from("source_chunks").insert({
    workspace_id: ws,
    source_id: source.data.id,
    ordinal: 0,
    content: text,
    embedding: JSON.stringify(mockEmbedding(documentInput(title, text), EMBEDDING_DIMENSIONS)),
  });
  if (chunk.error) throw chunk.error;
  const queued = await db.rpc("enqueue_job", {
    ws,
    job: "ingest_facts",
    job_payload: { source_id: source.data.id, after: -1 },
    key: `ingest_facts:${source.data.id}:-1`,
  });
  if (queued.error) throw queued.error;
  return source.data.id;
}

/** Runs this workspace's queued jobs here, in order, until none are left. */
async function drain(ws: string) {
  for (let round = 0; round < 40; round++) {
    const { data: jobs } = await db.from("jobs").select("*").eq("workspace_id", ws).eq("status", "queued").order("created_at");
    if (!jobs?.length) return;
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
        // Holding on purpose (drafting while facts are checked): run it again later, as the runner does.
        if (!(error instanceof RetryLaterError)) throw error;
        await db.from("jobs").update({ status: "queued", locked_at: null }).eq("id", job.id);
        continue;
      }
      // Asked for again while it ran (a person's change, say): run it once more.
      await db.rpc("finish_job", { job: job.id });
    }
  }
  throw new Error("Jobs kept coming");
}

async function factsOf(source: string) {
  const { data, error } = await db
    .from("facts")
    .select("id, attribute, value_text, status, check_status, checks, needs_person, conflict_id")
    .eq("source_id", source)
    .order("value_text");
  if (error) throw error;
  return data;
}

const BROCHURE =
  "Pro plan: KRW 49,000 per month, shown as $39 abroad.\nSpring sale: 20% off until March 31, 2027.\nCall +82 2 1234 5678 to book a consultation.";

describe("checking a source's facts", () => {
  it("runs after the facts are read, and finds what agrees, what does not, and what waits for a person", async () => {
    const ws = await team("Checks");
    const source = await readSource(ws, "Brochure", BROCHURE);
    await drain(ws);

    const facts = await factsOf(source);
    const by = (value: string) => facts.find((fact) => fact.value_text === value)!;
    // The sentence gives the plan two prices, so a second reading cannot tell which one the fact means.
    expect(by("$39")).toMatchObject({ check_status: "disagreed", needs_person: true });
    expect((by("$39").checks as { second: { value: string } }).second.value).toBe("KRW 49,000");
    // Agreed, but a discount and a date always wait for a person.
    expect(by("20% off")).toMatchObject({ check_status: "agreed", needs_person: true });
    expect(by("March 31, 2027")).toMatchObject({ check_status: "agreed", needs_person: true });
    // Agreed and not sensitive: the AI may use it, and it stays listed for review.
    expect(by("+82 2 1234 5678")).toMatchObject({ check_status: "agreed", needs_person: false, status: "extracted" });
    // Every check says where the value is written.
    const grounding = (by("20% off").checks as { grounding: { ok: boolean; start: number; end: number } }).grounding;
    expect(BROCHURE.slice(grounding.start, grounding.end)).toBe("20% off");
  });

  it("does not trust a model's second reading quoted from words that are not there", async () => {
    const ws = await team("Model reading");
    const source = await readSource(ws, "Brochure", BROCHURE);
    const reply = (facts: unknown[]) => ({
      content: [{ type: "text" as const, text: JSON.stringify({ facts }) }],
      finishReason: { unified: "stop" as const, raw: undefined },
      usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
      warnings: [],
    });
    const base = { valueNumber: null, currency: null, valueDate: null, chunkOrdinal: 0 };
    const model = new MockLanguageModelV4({
      doGenerate: async () =>
        reply([
          { ...base, subject: "Spring sale", attribute: "discount", valueText: "20%", valueNumber: 20, evidence: "Spring sale: 20% off until March 31, 2027." },
          // Made-up evidence: ignored, so the contact is not agreed.
          { ...base, subject: "Contact", attribute: "contact", valueText: "+82 2 1234 5678", evidence: "Call us any time on +82 2 1234 5678" },
        ]),
    });
    setCrosscheckDepsForTests({ chain: [{ provider: "google", model: "second" }], model: () => model, mockMode: false });
    // An answer kept from an earlier run of this test would be reused without calling (or logging) the model.
    await db.from("ai_calls").delete().eq("task", "crosscheck_facts").eq("model", "second");
    await drain(ws);

    const facts = await factsOf(source);
    expect(facts.find((fact) => fact.value_text === "20% off")).toMatchObject({ check_status: "agreed" });
    expect(facts.find((fact) => fact.value_text === "+82 2 1234 5678")).toMatchObject({ check_status: "disagreed", needs_person: true });
    const { data: calls } = await db.from("ai_calls").select("task, status").eq("workspace_id", ws).eq("task", "crosscheck_facts");
    expect(calls).toEqual([{ task: "crosscheck_facts", status: "ok" }]);
  });

  it("falls back to the rules when the model cannot answer, rather than waiting", async () => {
    const ws = await team("Model down");
    const source = await readSource(ws, "Brochure", BROCHURE);
    const model = new MockLanguageModelV4({
      doGenerate: async () => {
        throw new Error("provider down");
      },
    });
    setCrosscheckDepsForTests({ chain: [{ provider: "google", model: "down" }], model: () => model, mockMode: false });
    await drain(ws);
    const facts = await factsOf(source);
    expect(facts.find((fact) => fact.value_text === "20% off")).toMatchObject({ check_status: "agreed" });
    expect((facts[0]!.checks as { second: { by: string } }).second.by).toBe("rules");
  });
});

describe("conflicts between sources", () => {
  it("are found, shown to members only, and settled by choosing a value", async () => {
    const ws = await team("Conflicts");
    const brochure = await readSource(ws, "Brochure", BROCHURE);
    const flyer = await readSource(ws, "Flyer", "Spring sale: 25% off for everyone.");
    await drain(ws);

    const twenty = (await factsOf(brochure)).find((fact) => fact.value_text === "20% off")!;
    const [twentyFive] = await factsOf(flyer);
    expect(twenty).toMatchObject({ check_status: "conflict", needs_person: true });
    expect(twentyFive).toMatchObject({ check_status: "conflict", conflict_id: twenty.conflict_id });

    // Members read it; nobody else does, and nobody writes it directly.
    const read = async (user: TestUser) => (await user.client.from("fact_conflicts").select("id, attribute, subject, status").eq("workspace_id", ws)).data;
    expect(await read(reviewer)).toEqual([{ id: twenty.conflict_id, attribute: "discount", subject: "Spring sale", status: "open" }]);
    expect(await read(stranger)).toEqual([]);
    expect((await anonClient().from("fact_conflicts").select("id")).data ?? []).toEqual([]);
    const forged = await owner.client.from("fact_conflicts").insert({ workspace_id: ws, attribute: "price", subject: "Forged" });
    expect(forged.error?.code).toBe("42501");
    const moved = await owner.client.from("fact_conflicts").update({ status: "resolved" }).eq("id", twenty.conflict_id!).select("id");
    expect(moved.error?.code ?? moved.data).toEqual("42501");

    // Only owners and editors choose; a value outside the conflict is refused.
    const shown = [twenty.id, twentyFive!.id];
    const choose = (user: TestUser, fact: string, seen = shown) => user.client.rpc("resolve_fact_conflict", { conflict: twenty.conflict_id!, fact, seen });
    expect((await choose(reviewer, twenty.id)).error?.message).toBe("not_allowed");
    expect((await choose(stranger, twenty.id)).error?.message).toBe("not_allowed");
    const other = (await factsOf(brochure)).find((fact) => fact.value_text === "$39")!;
    expect((await choose(editor, other.id)).error?.message).toBe("invalid_value");
    // Shown only one side (the conflict changed since): nothing is decided.
    expect((await choose(editor, twenty.id, [twenty.id])).error?.message).toBe("conflict_changed");

    expect((await choose(editor, twenty.id)).error).toBeNull();
    expect((await choose(editor, twenty.id)).error?.message).toBe("conflict_closed");
    await drain(ws);
    expect((await factsOf(brochure)).find((fact) => fact.value_text === "20% off")).toMatchObject({ status: "confirmed" });
    expect((await factsOf(flyer))[0]).toMatchObject({ status: "rejected", conflict_id: twenty.conflict_id });
    const { data: conflict } = await db.from("fact_conflicts").select("status, chosen_fact_id, resolved_by").eq("id", twenty.conflict_id!).single();
    expect(conflict).toEqual({ status: "resolved", chosen_fact_id: twenty.id, resolved_by: editor.id });
    const { data: audit } = await db.from("audit_log").select("action, actor_id, entity_id").eq("workspace_id", ws).eq("action", "fact.conflict_resolved");
    expect(audit).toEqual([{ action: "fact.conflict_resolved", actor_id: editor.id, entity_id: twenty.id }]);

    // A third source with yet another value opens a new conflict.
    const poster = await readSource(ws, "Poster", "Spring sale: 30% off today.");
    await drain(ws);
    const [thirty] = await factsOf(poster);
    expect(thirty).toMatchObject({ check_status: "conflict" });
    expect(thirty!.conflict_id).not.toBe(twenty.conflict_id);

    // A rejected value sent back to review is not silently usable: it is in conflict again.
    expect((await editor.client.from("facts").update({ status: "extracted" }).eq("id", twentyFive!.id)).error).toBeNull();
    await drain(ws);
    expect((await factsOf(flyer))[0]).toMatchObject({ status: "extracted", check_status: "conflict", needs_person: true });
  });

  it("confirm every fact stating the chosen value, and reject only the others", async () => {
    const ws = await team("Same value");
    const a = await readSource(ws, "Shop A", "Gift box: $20 each.");
    const b = await readSource(ws, "Shop B", "Gift box: $20 each, wrapped.");
    const c = await readSource(ws, "Shop C", "Gift box: $25 each.");
    await drain(ws);
    const [fromA] = await factsOf(a);
    const [fromB] = await factsOf(b);
    const [fromC] = await factsOf(c);
    expect(fromA!.conflict_id).toBeTruthy();
    expect([fromB!.conflict_id, fromC!.conflict_id]).toEqual([fromA!.conflict_id, fromA!.conflict_id]);
    const seen = [fromA!.id, fromB!.id, fromC!.id];
    expect((await owner.client.rpc("resolve_fact_conflict", { conflict: fromA!.conflict_id!, fact: fromA!.id, seen })).error).toBeNull();
    await drain(ws);
    expect([(await factsOf(a))[0]!.status, (await factsOf(b))[0]!.status, (await factsOf(c))[0]!.status]).toEqual(["confirmed", "confirmed", "rejected"]);
  });

  it("can be kept when the facts are about different things, and close when a source goes", async () => {
    const ws = await team("Keep both");
    const a = await readSource(ws, "Shop A", "Gift box: $20 each.");
    const b = await readSource(ws, "Shop B", "Gift box: $25 each.");
    await drain(ws);
    const [first] = await factsOf(a);
    expect(first).toMatchObject({ check_status: "conflict" });

    const [second] = await factsOf(b);
    const keep = (seen: string[]) => owner.client.rpc("resolve_fact_conflict", { conflict: first!.conflict_id!, seen });
    // Keeping both needs to know what was shown; a value nobody saw is never kept with it.
    expect((await owner.client.rpc("resolve_fact_conflict", { conflict: first!.conflict_id! })).error?.message).toBe("conflict_changed");
    expect((await keep([first!.id])).error?.message).toBe("conflict_changed");
    expect((await keep([first!.id, second!.id])).error).toBeNull();
    await drain(ws);
    // Kept: nobody's status changed, and the same two values do not open it again.
    expect((await factsOf(a))[0]).toMatchObject({ status: "extracted", check_status: "agreed" });
    expect((await factsOf(b))[0]).toMatchObject({ status: "extracted", check_status: "agreed" });
    expect((await db.from("fact_conflicts").select("status").eq("workspace_id", ws)).data).toEqual([{ status: "resolved" }]);

    // A fresh disagreement, then one side's source is deleted: the conflict goes with it.
    const c = await readSource(ws, "Shop C", "Gift box: $30 each.");
    await drain(ws);
    expect((await factsOf(c))[0]).toMatchObject({ check_status: "conflict" });
    expect((await owner.client.from("sources").delete().eq("id", c).select("id")).data).toHaveLength(1);
    await drain(ws);
    expect((await db.from("fact_conflicts").select("status").eq("workspace_id", ws)).data).toEqual([{ status: "resolved" }]);
    expect((await factsOf(b))[0]).toMatchObject({ check_status: "agreed" });
  });
});

describe("what people may change", () => {
  it("never the check results, and a changed value is checked again from scratch", async () => {
    const ws = await team("Grants");
    const source = await readSource(ws, "Brochure", BROCHURE);
    await drain(ws);
    const phone = (await factsOf(source)).find((fact) => fact.value_text === "+82 2 1234 5678")!;

    for (const change of [{ check_status: "agreed" }, { checks: {} }, { conflict_id: null }] as const) {
      const { error } = await editor.client.from("facts").update(change as never).eq("id", phone.id);
      expect(error?.code).toBe("42501");
    }
    // A corrected value has not been checked: it waits for a person until it is.
    expect((await editor.client.from("facts").update({ value_text: "+82 2 9999 0000" }).eq("id", phone.id)).error).toBeNull();
    expect((await factsOf(source)).find((fact) => fact.id === phone.id)).toMatchObject({
      check_status: "unchecked",
      checks: {},
      needs_person: true,
    });
  });

  it("a workspace with checked facts and conflicts can still be deleted", async () => {
    const ws = await createWorkspace(owner, "Delete me");
    await readSource(ws, "A", "Spring sale: 20% off.");
    await readSource(ws, "B", "Spring sale: 25% off.");
    await drain(ws);
    expect((await db.from("fact_conflicts").select("id").eq("workspace_id", ws)).data).toHaveLength(1);
    const { error } = await db.from("workspaces").delete().eq("id", ws);
    expect(error).toBeNull();
    expect((await db.from("jobs").select("id").eq("workspace_id", ws)).data).toEqual([]);
  });
});

async function campaign(ws: string, sources: string[]) {
  const { data, error } = await owner.client.rpc("create_campaign", {
    ws,
    campaign_name: "Spring sale",
    campaign_audience: "Studio owners in Seoul",
    campaign_objective: "promotion",
    campaign_objective_details: "",
    campaign_languages: ["en"],
    campaign_channels: ["bluesky", "facebook"],
    campaign_action: "contact",
    campaign_link: "",
    campaign_message: "",
    source_ids: sources,
  } as never);
  if (error) throw error;
  return data as string;
}

async function missingFlags(id: string) {
  const { data } = await db
    .from("flags")
    .select("field, detail, status")
    .eq("campaign_id", id)
    .eq("kind", "missing_fact")
    .order("field");
  return data ?? [];
}

describe("the gate on what the AI may use", () => {
  it("leaves facts waiting for a person out, says so on the flag, and uses them once confirmed", async () => {
    const ws = await team("Gate");
    const source = await readSource(ws, "Brochure", BROCHURE);
    await drain(ws);
    const facts = await factsOf(source);
    const discount = facts.find((fact) => fact.value_text === "20% off")!;
    const phone = facts.find((fact) => fact.value_text === "+82 2 1234 5678")!;

    const id = await campaign(ws, [source]);
    await drain(ws);
    const { data: posts } = await db.from("post_variants").select("id, caption, claims").eq("campaign_id", id);
    const cited = new Set(posts!.flatMap((post) => (post.claims as { factId: string | null }[]).map((claim) => claim.factId)));
    // The agreed contact is used; the discount, prices and dates wait for a person.
    expect(cited.has(phone.id)).toBe(true);
    expect([...cited].filter((fact) => fact && fact !== phone.id)).toEqual([]);
    const price = (await missingFlags(id)).filter((flag) => flag.field === "price");
    expect(price).toHaveLength(2);
    for (const flag of price) {
      expect(flag).toMatchObject({ status: "open", detail: { reason: "awaiting_confirmation" } });
      expect((flag.detail as { facts: string[] }).facts).toContain(discount.id);
    }

    // Confirming the discount checks the posts again: the flag now says it was confirmed since.
    expect((await editor.client.from("facts").update({ status: "confirmed" }).eq("id", discount.id)).error).toBeNull();
    await drain(ws);
    for (const flag of (await missingFlags(id)).filter((f) => f.field === "price")) {
      expect(flag).toMatchObject({ status: "open", detail: { reason: "confirmed_since", facts: [discount.id] } });
    }

    // Writing the posts again uses it.
    expect((await reviewer.client.rpc("write_campaign_again", { campaign: id })).error?.message).toBe("not_allowed");
    expect((await editor.client.rpc("write_campaign_again", { campaign: id })).error).toBeNull();
    expect((await editor.client.rpc("write_campaign_again", { campaign: id })).error?.message).toBe("campaign_busy");
    // The posts are busy until they are replaced, so none can go to review or be approved meanwhile.
    expect((await db.from("post_variants").select("busy").eq("campaign_id", id)).data!.every((post) => post.busy)).toBe(true);
    expect((await owner.client.rpc("transition_post", { post: posts![0]!.id, to_status: "in_review" })).error?.message).toBe("post_busy");
    await drain(ws);
    const { data: again } = await db.from("post_variants").select("id, caption, claims").eq("campaign_id", id);
    expect(again!.every((post) => (post.claims as { factId: string | null }[]).some((claim) => claim.factId === discount.id))).toBe(true);
    expect((await missingFlags(id)).filter((flag) => flag.field === "price")).toEqual([]);
    expect((await db.from("flags").select("id").eq("campaign_id", id).eq("kind", "unverified_claim")).data).toEqual([]);

    // Once a post has gone to review, writing every post again is refused.
    expect((await owner.client.rpc("transition_post", { post: again![0]!.id, to_status: "in_review" })).error).toBeNull();
    expect((await editor.client.rpc("write_campaign_again", { campaign: id })).error?.message).toBe("post_locked");
  });

  it("never writes over a post that went past draft", async () => {
    const ws = await team("Past draft");
    const source = await readSource(ws, "Brochure", BROCHURE);
    await drain(ws);
    const id = await campaign(ws, [source]);
    await drain(ws);
    const { data: posts } = await db.from("post_variants").select("id").eq("campaign_id", id).order("id");

    // Asked-for changes are a reviewer's work too: writing every post again is refused.
    await db.from("post_variants").update({ status: "changes_requested" }).eq("id", posts![0]!.id);
    expect((await editor.client.rpc("write_campaign_again", { campaign: id })).error?.message).toBe("post_locked");

    // A post that got past draft by a path that missed the busy mark is never deleted: the campaign is handed back.
    await db.from("post_variants").update({ status: "draft" }).eq("id", posts![0]!.id);
    expect((await editor.client.rpc("write_campaign_again", { campaign: id })).error).toBeNull();
    await db.from("post_variants").update({ status: "in_review", busy: false }).eq("id", posts![0]!.id);
    await drain(ws);
    expect((await db.from("campaigns").select("status").eq("id", id).single()).data).toEqual({ status: "ready" });
    const { data: after } = await db.from("post_variants").select("id, busy").eq("campaign_id", id).order("id");
    expect(after!.map((post) => post.id)).toEqual(posts!.map((post) => post.id));
    expect(after!.every((post) => !post.busy)).toBe(true);
  });

  it("holds a value that states money or a date for a person, whatever its attribute", async () => {
    const ws = await team("Money in words");
    const text = "Spring sale: 20% off.\nStudio hours: 10:00 to 19:00.";
    const source = await db
      .from("sources")
      .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: `https://example.test/${crypto.randomUUID()}`, title: "Notes", status: "ready" })
      .select("id")
      .single();
    const chunk = await db.from("source_chunks").insert({ workspace_id: ws, source_id: source.data!.id, ordinal: 0, content: text }).select("id").single();
    await db.from("facts").insert([
      { workspace_id: ws, source_id: source.data!.id, chunk_id: chunk.data!.id, subject: "Spring sale", attribute: "other", value_text: "20% off" },
      { workspace_id: ws, source_id: source.data!.id, chunk_id: chunk.data!.id, subject: "Studio hours", attribute: "hours", value_text: "10:00 to 19:00" },
    ]);
    // A model whose second reading agrees on both.
    const facts = [
      { subject: "Spring sale", attribute: "other", valueText: "20% off", evidence: "Spring sale: 20% off." },
      { subject: "Studio hours", attribute: "hours", valueText: "10:00 to 19:00", evidence: "Studio hours: 10:00 to 19:00." },
    ].map((fact) => ({ ...fact, valueNumber: null, currency: null, valueDate: null, chunkOrdinal: 0 }));
    const model = new MockLanguageModelV4({
      doGenerate: async () => ({
        content: [{ type: "text" as const, text: JSON.stringify({ facts }) }],
        finishReason: { unified: "stop" as const, raw: undefined },
        usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } },
        warnings: [],
      }),
    });
    setCrosscheckDepsForTests({ chain: [{ provider: "google", model: "second" }], model: () => model, mockMode: false });
    await db.rpc("enqueue_job", { ws, job: "crosscheck_facts", job_payload: { source: source.data!.id, after: -1 }, key: `crosscheck_facts:${source.data!.id}:-1` });
    await drain(ws);
    expect(await factsOf(source.data!.id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ value_text: "20% off", check_status: "agreed", needs_person: true }),
        expect.objectContaining({ value_text: "10:00 to 19:00", check_status: "agreed", needs_person: false }),
      ]),
    );
  });

  it("checks posts again when a fact they cite falls into a conflict", async () => {
    const ws = await team("Cited conflict");
    const first = await readSource(ws, "Card", "Questions: 02-111-1111");
    await drain(ws);
    const id = await campaign(ws, [first]);
    await drain(ws);
    const [phone] = await factsOf(first);
    const { data: posts } = await db.from("post_variants").select("claims").eq("campaign_id", id);
    expect(posts!.some((post) => (post.claims as { factId: string | null }[]).some((claim) => claim.factId === phone!.id))).toBe(true);
    expect((await db.from("flags").select("id").eq("campaign_id", id).eq("kind", "unverified_claim")).data).toEqual([]);

    // Another source gives another number for the same thing: the posts that cite the first are checked again.
    await readSource(ws, "Flyer", "Questions: 02-222-2222");
    await drain(ws);
    expect((await factsOf(first))[0]).toMatchObject({ check_status: "conflict", needs_person: true });
    const { data: flags } = await db.from("flags").select("field").eq("campaign_id", id).eq("kind", "unverified_claim").eq("status", "open");
    expect(flags!.map((flag) => flag.field)).toContain("02-111-1111");
  });

  it("checks posts again when a person rejects a fact they cite", async () => {
    const ws = await team("Cited rejection");
    const card = await readSource(ws, "Card", "Questions: 02-111-1111");
    await drain(ws);
    const id = await campaign(ws, [card]);
    await drain(ws);
    const [phone] = await factsOf(card);
    expect((await db.from("flags").select("id").eq("campaign_id", id).eq("kind", "unverified_claim")).data).toEqual([]);
    expect((await editor.client.from("facts").update({ status: "rejected" }).eq("id", phone!.id)).error).toBeNull();
    await drain(ws);
    const { data: flags } = await db.from("flags").select("field").eq("campaign_id", id).eq("kind", "unverified_claim").eq("status", "open");
    expect(flags!.map((flag) => flag.field)).toContain("02-111-1111");
  });

  it("drafts only once the campaign's facts have been checked", async () => {
    const ws = await team("Hold");
    const source = await readSource(ws, "Brochure", BROCHURE);
    // Read the facts (two steps: the batch, then finding no more), leaving their check queued.
    for (const key of [`ingest_facts:${source}:-1`, `ingest_facts:${source}:0`]) {
      const { data: step } = await db.from("jobs").select("*").eq("dedupe_key", key).single();
      await handlers.ingest_facts({ db, job: step as Job });
      await db.from("jobs").update({ status: "done" }).eq("id", step!.id);
    }
    expect((await db.from("jobs").select("status").eq("dedupe_key", `crosscheck_facts:${source}:-1`).single()).data).toEqual({ status: "queued" });
    const id = await campaign(ws, [source]);
    const { data: job } = await db.from("jobs").select("*").eq("dedupe_key", `generate_campaign:${id}`).single();
    // The source is ready, but its facts are still being checked.
    await expect(handlers.generate_campaign({ db, job: job as Job })).rejects.toBeInstanceOf(RetryLaterError);
    await drain(ws);
    expect((await db.from("campaigns").select("status").eq("id", id).single()).data).toEqual({ status: "ready" });
  });
});
