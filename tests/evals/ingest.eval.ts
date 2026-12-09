import { readFileSync } from "node:fs";
import { Client } from "pg";
import { afterAll, beforeAll, expect, it } from "vitest";
import { handlers } from "@/lib/jobs/handlers";
import type { Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "../rls/clients";

/**
 * Ingests real material with the real models, through the job handlers. Run
 * on demand with `pnpm test:evals`; it spends a few free-tier calls.
 */

const db = serviceClient();
let owner: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("eval");
  ws = await createWorkspace(owner, "Ingest eval");
});
afterAll(deleteCreatedUsers);

/**
 * Runs this workspace's queued jobs here, claiming each first, so a dev
 * server's runner (which may be in mock mode) never takes one.
 */
async function drain() {
  for (let round = 0; round < 50; round++) {
    const { data: jobs } = await db.from("jobs").select("*").eq("workspace_id", ws).eq("status", "queued");
    if (!jobs?.length) return;
    for (const job of jobs) {
      const claimed = await db
        .from("jobs")
        .update({ status: "running", locked_at: new Date().toISOString(), attempts: job.attempts + 1 })
        .eq("id", job.id)
        .eq("status", "queued")
        .select("*");
      if (!claimed.data?.length) throw new Error(`Another job runner took ${job.type}`);
      await handlers[job.type]({ db, job: claimed.data[0] as Job });
      await db.from("jobs").update({ status: "done", locked_at: null, finished_at: new Date().toISOString() }).eq("id", job.id);
    }
  }
}

async function ingest(name: string, mime: string, role: "fact_source" | "style_reference" | "asset_only") {
  const bytes = readFileSync(`tests/fixtures/${name}`);
  const { data, error } = await owner.client.rpc("create_file_source", {
    ws,
    source_role: role,
    file_name: name,
    file_mime: mime,
    file_size: bytes.byteLength,
  });
  if (error) throw error;
  const { source_id, storage_path } = data[0]!;
  const signed = await owner.client.storage.from("sources").createSignedUploadUrl(storage_path);
  await owner.client.storage
    .from("sources")
    .uploadToSignedUrl(storage_path, signed.data!.token, new Blob([bytes], { type: mime }));
  await owner.client.rpc("finish_upload", { source: source_id });
  await drain();
  const source = await db.from("sources").select("status, error_code").eq("id", source_id).single();
  expect(source.data).toEqual({ status: "ready", error_code: null });
  return source_id;
}

async function chunksOf(sourceId: string) {
  const pg = new Client({ connectionString: "postgresql://postgres:postgres@127.0.0.1:54322/postgres" });
  await pg.connect();
  try {
    const { rows } = await pg.query<{ content: string; dims: number }>(
      "select content, vector_dims(embedding) as dims from public.source_chunks where source_id = $1 order by ordinal",
      [sourceId],
    );
    return rows;
  } finally {
    await pg.end();
  }
}

const factsOf = async (sourceId: string) =>
  (await db.from("facts").select("attribute, value_number, currency, value_date").eq("source_id", sourceId)).data ?? [];

it("reads two different scans, each on its own, into embedded chunks and facts", async () => {
  const bakery = await ingest("scanned-bakery.pdf", "application/pdf", "fact_source");
  const yoga = await ingest("scanned-yoga.pdf", "application/pdf", "fact_source");

  const [bakeryChunks, yogaChunks] = [await chunksOf(bakery), await chunksOf(yoga)];
  expect(bakeryChunks[0]?.content).toContain("Harbor Bakery");
  // The second scan is read, not answered from the first one's cache.
  expect(yogaChunks[0]?.content).toContain("Pine Ridge Yoga");
  expect([...bakeryChunks, ...yogaChunks].every((chunk) => chunk.dims === 768)).toBe(true);

  expect(await factsOf(bakery)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ attribute: "price", value_number: 7.5, currency: "USD" }),
      expect.objectContaining({ attribute: "promo_end_date", value_date: "2027-02-28" }),
    ]),
  );
  expect(await factsOf(yoga)).toEqual(
    expect.arrayContaining([expect.objectContaining({ attribute: "price", value_number: 89, currency: "USD" })]),
  );
});

it("describes an image and builds a style profile", async () => {
  const photo = await ingest("photo.png", "image/png", "asset_only");
  const asset = await db.from("assets").select("description").eq("source_id", photo).single();
  expect(asset.data?.description?.length).toBeGreaterThan(20);

  await ingest(
    "notes.docx",
    "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "style_reference",
  );
  const style = await db.from("style_profiles").select("tone").eq("workspace_id", ws).single();
  expect(["casual", "neutral", "formal"]).toContain((style.data?.tone as { formality?: string }).formality);
});

it("used real models only", async () => {
  const calls = await db.from("ai_calls").select("task, provider, model, status, error").eq("workspace_id", ws);
  expect(calls.data?.length).toBeGreaterThan(0);
  // Each call that fell back or failed, with its error, so a wrong model id or setting shows by name.
  const failed = (calls.data ?? []).filter((call) => call.model === "mock" || call.status !== "ok");
  expect(failed.map((call) => `${call.task} ${call.provider}:${call.model} ${call.status}: ${String(call.error ?? "").slice(0, 300)}`)).toEqual([]);
});
