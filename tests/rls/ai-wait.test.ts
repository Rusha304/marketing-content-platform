import { readFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { WaitForModelError } from "@/lib/jobs/errors";
import { ingestExtract } from "@/lib/jobs/handlers/extract";
import { settle, type Job } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

// Real AI mode with no provider set up: any AI step waits, with no network
// call. Read when the job runs, after this file's setup.
const previous = { mock: process.env.AI_MOCK, vision: process.env.AI_CHAIN_VISION };
process.env.AI_MOCK = "0";
process.env.AI_CHAIN_VISION = "";

const db = serviceClient();
let owner: TestUser;
let ws: string;

beforeAll(async () => {
  owner = await createUser("ai-wait");
  ws = await createWorkspace(owner, "AI wait");
});

afterAll(async () => {
  process.env.AI_MOCK = previous.mock;
  process.env.AI_CHAIN_VISION = previous.vision;
  await deleteCreatedUsers();
});

it("records an uploaded image, usable as a logo, while AI cannot describe it yet", async () => {
  const bytes = new Uint8Array([...readFileSync("tests/fixtures/photo.png"), ...new TextEncoder().encode(crypto.randomUUID())]);
  const { data, error } = await owner.client.rpc("create_file_source", {
    ws,
    source_role: "asset_only",
    file_name: "logo.png",
    file_mime: "image/png",
    file_size: bytes.byteLength,
  });
  if (error) throw error;
  const { source_id, storage_path } = data[0]!;
  const signed = await owner.client.storage.from("sources").createSignedUploadUrl(storage_path);
  await owner.client.storage.from("sources").uploadToSignedUrl(storage_path, signed.data!.token, new Blob([bytes], { type: "image/png" }));
  await owner.client.rpc("finish_upload", { source: source_id });

  const type: Job["type"] = "ingest_extract";
  const payload: Record<string, unknown> = { source_id };
  const job = { id: crypto.randomUUID(), workspace_id: ws, type, payload, attempts: 1, max_attempts: 5 } as Job;
  const failure = await ingestExtract({ db, job }).catch((caught: unknown) => caught);
  expect(failure).toBeInstanceOf(WaitForModelError);

  const asset = await db.from("assets").select("kind, bucket, width, description").eq("source_id", source_id).single();
  expect(asset.data).toEqual({ kind: "image", bucket: "sources", width: 320, description: null });

  // The job really is waiting, and nothing removed the checked file.
  const { data: jobRow } = await db
    .from("jobs")
    .insert({ workspace_id: ws, type: "ingest_extract", payload: { source_id }, status: "running", locked_at: new Date().toISOString(), attempts: 1 })
    .select("*")
    .single();
  await settle(db, jobRow as Job, failure, { done: 0, retried: 0, failed: 0, waiting: 0 });
  const source = await db.from("sources").select("status").eq("id", source_id).single();
  expect(source.data?.status).toBe("needs_model");
  expect((await db.storage.from("sources").download(storage_path)).error).toBeNull();
  await db.from("jobs").update({ status: "done" }).eq("id", jobRow!.id);
});
