import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { documentInput, EMBEDDING_DIMENSIONS } from "@/lib/ai/embed";
import { mockEmbedding } from "@/lib/ai/mock";
import { readHtml } from "@/lib/ingest/html";
import { RetryLaterError } from "@/lib/jobs/errors";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { addMember, anonClient, createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// A campaign written from a Spanish source in Spanish, Japanese and Hindi, in
// mock mode: facts read and checked offline, confirmed by a person, posts
// written natively in each language with nothing the claim check flags, and
// each language's adaptation notes stored for members to read.

const db = serviceClient();
let owner: TestUser;
let reviewer: TestUser;
let stranger: TestUser;

beforeAll(async () => {
  [owner, reviewer, stranger] = await Promise.all([createUser("lang-owner"), createUser("lang-reviewer"), createUser("lang-stranger")]);
});
afterAll(deleteCreatedUsers);

async function drain(ws: string) {
  for (let round = 0; round < 60; round++) {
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
        if (!(error instanceof RetryLaterError)) throw error;
        await db.from("jobs").update({ status: "queued", locked_at: null }).eq("id", job.id);
        continue;
      }
      await db.rpc("finish_job", { job: job.id });
    }
  }
  throw new Error("Jobs kept coming");
}

/** The Spanish fixture page as a ready source, its facts read by the mock extractor and checked. */
async function spanishSource(ws: string) {
  const page = readHtml(readFileSync("tests/fixtures/primavera.html", "utf8"), "https://estudio.example.test/primavera");
  const text = page.pages.map((part) => part.text).join("\n");
  const source = await db
    .from("sources")
    .insert({ workspace_id: ws, kind: "url", role: "fact_source", url: "https://estudio.example.test/primavera", title: page.title, status: "processing" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const chunk = await db.from("source_chunks").insert({
    workspace_id: ws,
    source_id: source.data.id,
    ordinal: 0,
    content: text,
    embedding: JSON.stringify(mockEmbedding(documentInput(page.title, text), EMBEDDING_DIMENSIONS)),
  });
  if (chunk.error) throw chunk.error;
  await db.rpc("enqueue_job", { ws, job: "ingest_facts", job_payload: { source_id: source.data.id, after: -1 }, key: `ingest_facts:${source.data.id}:-1` });
  await drain(ws);
  return source.data.id;
}

describe("a campaign in Spanish, Japanese and Hindi", () => {
  let ws: string;
  let campaign: string;

  beforeAll(async () => {
    ws = await createWorkspace(owner, "Estudio");
    await addMember(owner, ws, reviewer, "reviewer");
    const source = await spanishSource(ws);
    // A person confirms what the checks agreed on, as the Facts page lets them.
    const { data: facts } = await db.from("facts").select("id, check_status, value_text").eq("source_id", source);
    expect(facts!.filter((fact) => fact.check_status === "agreed").map((fact) => fact.value_text).sort()).toEqual(
      ["199,90 €", "20 %", "25 €", "31 de octubre de 2027", "hola@estudio.example.test"].sort(),
    );
    const confirmed = await owner.client.from("facts").update({ status: "confirmed" }).in("id", facts!.map((fact) => fact.id)).select("id");
    expect(confirmed.data).toHaveLength(facts!.length);

    const created = await owner.client.rpc("create_campaign", {
      ws,
      campaign_name: "Primavera",
      campaign_audience: "Alumnos del estudio",
      campaign_objective: "promotion",
      campaign_objective_details: "",
      campaign_languages: ["es", "ja", "hi"],
      campaign_channels: ["bluesky", "instagram"],
      campaign_action: "learn_more",
      campaign_link: "https://estudio.example.test/primavera",
      campaign_message: "",
      source_ids: [source],
    } as never);
    if (created.error) throw created.error;
    campaign = created.data as string;
    await drain(ws);
  });

  it("is written natively in each language, with nothing the claim check flags", async () => {
    expect((await db.from("campaigns").select("status").eq("id", campaign).single()).data).toEqual({ status: "ready" });
    const { data: posts } = await db.from("post_variants").select("language, channel, caption").eq("campaign_id", campaign).order("language");
    expect(posts!.map((post) => post.language).sort()).toEqual(["es", "es", "hi", "hi", "ja", "ja"]);
    const caption = (language: string) => posts!.find((post) => post.language === language && post.channel === "instagram")!.caption;
    expect(caption("es")).toMatch(/20 % de descuento/);
    expect(caption("es")).toContain("31 de octubre de 2027");
    expect(caption("ja")).toContain("20%オフ");
    expect(caption("ja")).toContain("2027年10月31日");
    expect(caption("hi")).toContain("20% की छूट");
    expect(caption("hi")).toContain("31 अक्टूबर 2027");
    const { data: flags } = await db.from("flags").select("kind, field, status").eq("campaign_id", campaign).eq("status", "open");
    expect(flags!.filter((flag) => flag.kind === "unverified_claim")).toEqual([]);
  });

  it("stores how each language was adapted, for members only", async () => {
    const read = async (user: TestUser) =>
      (await user.client.from("campaign_language_notes").select("language, formality, notes").eq("campaign_id", campaign).order("language")).data;
    const notes = await read(reviewer);
    expect(notes!.map((row) => [row.language, row.formality])).toEqual([
      ["es", "casual"],
      ["hi", "polite"],
      ["ja", "polite"],
    ]);
    for (const row of notes!) {
      expect((row.notes as { aspect: string; template: string }[]).every((note) => note.template.startsWith(`${row.language}.`))).toBe(true);
    }
    expect(await read(stranger)).toEqual([]);
    expect((await anonClient().from("campaign_language_notes").select("id")).data ?? []).toEqual([]);
    const forged = await owner.client.from("campaign_language_notes").insert({ workspace_id: ws, campaign_id: campaign, language: "fr", formality: "formal" });
    expect(forged.error?.code).toBe("42501");
  });

  it("writes a language's notes again with its posts, and drops them with the campaign", async () => {
    expect((await owner.client.rpc("write_campaign_again", { campaign })).error).toBeNull();
    await drain(ws);
    expect((await db.from("campaign_language_notes").select("language").eq("campaign_id", campaign)).data).toHaveLength(3);
    await db.from("campaigns").delete().eq("id", campaign);
    expect((await db.from("campaign_language_notes").select("id").eq("campaign_id", campaign)).data).toEqual([]);
  });
});
