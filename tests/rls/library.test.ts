import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  addMember,
  createUser,
  createWorkspace,
  deleteCreatedUsers,
  serviceClient,
  type TestUser,
} from "./clients";

const DENIED = "42501";

let alice: TestUser; // owner of A
let bob: TestUser; // owner of B
let editor: TestUser;
let reviewer: TestUser;
let a: string;
let ids: { source: string; chunk: string; fact: string; asset: string };

beforeAll(async () => {
  [alice, bob, editor, reviewer] = await Promise.all([
    createUser("alice"),
    createUser("bob"),
    createUser("editor"),
    createUser("reviewer"),
  ]);
  a = await createWorkspace(alice, "Workspace A");
  await createWorkspace(bob, "Workspace B");
  await addMember(alice, a, editor, "editor");
  await addMember(alice, a, reviewer, "reviewer");

  const db = serviceClient();
  const source = await db
    .from("sources")
    .insert({ workspace_id: a, kind: "url", role: "fact_source", url: "https://example.test/a", status: "ready" })
    .select("id")
    .single();
  if (source.error) throw source.error;
  const chunk = await db
    .from("source_chunks")
    .insert({ workspace_id: a, source_id: source.data.id, ordinal: 0, content: "Plan ₩10,000" })
    .select("id")
    .single();
  if (chunk.error) throw chunk.error;
  const fact = await db
    .from("facts")
    .insert({
      workspace_id: a,
      source_id: source.data.id,
      chunk_id: chunk.data.id,
      subject: "Plan",
      attribute: "price",
      value_text: "₩10,000",
    })
    .select("id")
    .single();
  if (fact.error) throw fact.error;
  const asset = await db
    .from("assets")
    .insert({ workspace_id: a, source_id: source.data.id, storage_path: `${a}/x/photo.png`, kind: "image" })
    .select("id")
    .single();
  if (asset.error) throw asset.error;
  await db.from("style_profiles").insert({ workspace_id: a, tone: { voice: "calm" } });
  // Already done, so no job runner on this database picks it up mid-test.
  await db
    .from("jobs")
    .insert({ workspace_id: a, type: "ingest_embed", payload: { source_id: source.data.id }, status: "done" });
  await db.from("ai_calls").insert({
    workspace_id: a,
    task: "extract_facts",
    provider: "mock",
    model: "mock",
    status: "ok",
    output: { secret: "cached output" },
  });
  ids = { source: source.data.id, chunk: chunk.data.id, fact: fact.data.id, asset: asset.data.id };
});

afterAll(deleteCreatedUsers);

const TABLES = ["sources", "source_chunks", "facts", "assets", "style_profiles", "ai_calls"] as const;

describe("user B and workspace A's library", () => {
  it.each(TABLES)("sees nothing in %s", async (table) => {
    const { data, error } = await bob.client.from(table).select("id").eq("workspace_id", a);
    expect(error).toBeNull();
    expect(data).toEqual([]);
  });

  it("cannot change or delete A's facts and sources", async () => {
    const update = await bob.client.from("facts").update({ value_text: "₩1" }).eq("id", ids.fact).select("id");
    expect(update.data).toEqual([]);
    const remove = await bob.client.from("sources").delete().eq("id", ids.source).select("id");
    expect(remove.data).toEqual([]);
    const { data } = await serviceClient().from("facts").select("value_text").eq("id", ids.fact).single();
    expect(data?.value_text).toBe("₩10,000");
  });

  it("cannot add or retry sources in A", async () => {
    const calls = await Promise.all([
      bob.client.rpc("create_file_source", {
        ws: a,
        source_role: "fact_source",
        file_name: "x.pdf",
        file_mime: "application/pdf",
        file_size: 10,
      }),
      bob.client.rpc("create_url_source", { ws: a, source_role: "fact_source", source_url: "https://x.test" }),
      bob.client.rpc("finish_upload", { source: ids.source }),
      bob.client.rpc("retry_source", { source: ids.source }),
    ]);
    for (const { error } of calls) expect(error?.code).toBe(DENIED);
  });

  it("does not learn A's storage use", async () => {
    const { data } = await bob.client.rpc("workspace_storage_bytes", { ws: a });
    expect(data).toBeNull();
  });
});

describe("a reviewer in workspace A", () => {
  it("can read the library", async () => {
    const { data } = await reviewer.client.from("facts").select("id").eq("workspace_id", a);
    expect(data).toEqual([{ id: ids.fact }]);
  });

  it("cannot edit facts, add sources or delete them", async () => {
    const update = await reviewer.client
      .from("facts")
      .update({ status: "confirmed" })
      .eq("id", ids.fact)
      .select("id");
    expect(update.data).toEqual([]);
    const add = await reviewer.client.rpc("create_url_source", {
      ws: a,
      source_role: "fact_source",
      source_url: "https://x.test/r",
    });
    expect(add.error?.code).toBe(DENIED);
    const remove = await reviewer.client.from("sources").delete().eq("id", ids.source).select("id");
    expect(remove.data).toEqual([]);
  });
});

describe("an editor in workspace A", () => {
  it("adds a file source whose storage path the database chooses", async () => {
    const { data, error } = await editor.client.rpc("create_file_source", {
      ws: a,
      source_role: "fact_source",
      file_name: "../../Q3 Deck (FINAL).pdf",
      file_mime: "application/pdf",
      file_size: 1234,
    });
    expect(error).toBeNull();
    const row = data?.[0];
    expect(row?.storage_path).toBe(`${a}/${row?.source_id}/..-..-q3-deck-final-.pdf`);

    const finished = await editor.client.rpc("finish_upload", { source: row?.source_id ?? "" });
    expect(finished.error).toBeNull();
    const { data: source } = await editor.client
      .from("sources")
      .select("status")
      .eq("id", row?.source_id ?? "")
      .single();
    expect(source?.status).toBe("pending");
    const { data: jobs } = await serviceClient()
      .from("jobs")
      .select("type, status")
      .eq("dedupe_key", `ingest_extract:${row?.source_id}`);
    expect(jobs).toEqual([{ type: "ingest_extract", status: "queued" }]);
  });

  it("gets the same source back for a URL added twice", async () => {
    const args = { ws: a, source_role: "fact_source" as const, source_url: "https://example.test/twice" };
    const first = await editor.client.rpc("create_url_source", args);
    const second = await editor.client.rpc("create_url_source", args);
    expect(first.error).toBeNull();
    expect(second.data).toBe(first.data);
  });

  it("edits and confirms a fact, which records who and that it was edited", async () => {
    const { data, error } = await editor.client
      .from("facts")
      .update({ value_text: "₩12,000", value_number: 12000, status: "confirmed" })
      .eq("id", ids.fact)
      .select("value_text, status, edited, updated_by");
    expect(error).toBeNull();
    expect(data).toEqual([{ value_text: "₩12,000", status: "confirmed", edited: true, updated_by: editor.id }]);
  });

  it.each([
    ["the workspace", { workspace_id: "00000000-0000-0000-0000-000000000000" }],
    ["the source", { source_id: "00000000-0000-0000-0000-000000000000" }],
    ["the confidence", { confidence: 1 }],
    ["the edited flag", { edited: false }],
  ])("cannot change %s of a fact", async (_label, change) => {
    const { error } = await editor.client.from("facts").update(change).eq("id", ids.fact);
    expect(error?.code).toBe(DENIED);
  });
});

describe("background work", () => {
  it.each([
    ["a signed-in owner", () => alice.client],
    ["an editor", () => editor.client],
  ])("is invisible to %s", async (_label, client) => {
    const jobs = await client().from("jobs").select("id");
    expect(jobs.error?.code).toBe(DENIED);
    const claim = await client().rpc("claim_jobs", { batch: 5 });
    expect(claim.error?.code).toBe(DENIED);
    const enqueue = await client().rpc("enqueue_job", {
      ws: a,
      job: "ingest_extract",
      job_payload: {},
      key: "x",
    });
    expect(enqueue.error?.code).toBe(DENIED);
    const reserve = await client().rpc("reserve_storage", { source: ids.source, file_bytes: 0, extra_bytes: 0 });
    expect(reserve.error?.code).toBe(DENIED);
    const orphans = await client().rpc("orphaned_files", { older_than: "0 seconds", max_rows: 10 });
    expect(orphans.error?.code).toBe(DENIED);
  });

  it("keeps cached AI output out of reach", async () => {
    const hidden = await alice.client.from("ai_calls").select("output");
    expect(hidden.error?.code).toBe(DENIED);
    const visible = await alice.client.from("ai_calls").select("task, status").eq("workspace_id", a);
    expect(visible.data).toEqual([{ task: "extract_facts", status: "ok" }]);
  });

  it("hands each due job to exactly one of two runners claiming at once", async () => {
    const db = serviceClient();
    const keys = Array.from({ length: 6 }, (_, i) => `claim-test-${a}-${i}`);
    for (const key of keys) {
      await db.rpc("enqueue_job", { ws: a, job: "ingest_embed", job_payload: {}, key });
    }
    const [first, second] = await Promise.all([
      db.rpc("claim_jobs", { batch: 20 }),
      db.rpc("claim_jobs", { batch: 20 }),
    ]);
    const claimed = [...(first.data ?? []), ...(second.data ?? [])]
      .filter((job) => keys.includes(job.dedupe_key ?? ""))
      .map((job) => job.id);
    expect(claimed).toHaveLength(keys.length);
    expect(new Set(claimed).size).toBe(keys.length);
  });

  it("claims a job again once its runner has been gone for 10 minutes", async () => {
    const db = serviceClient();
    const key = `stale-${a}`;
    await db.rpc("enqueue_job", { ws: a, job: "ingest_embed", job_payload: {}, key });
    await db
      .from("jobs")
      .update({ status: "running", locked_at: new Date(Date.now() - 11 * 60_000).toISOString(), run_at: new Date(Date.now() - 60_000).toISOString() })
      .eq("dedupe_key", key);
    const { data } = await db.rpc("claim_jobs", { batch: 20 });
    expect(data?.some((job) => job.dedupe_key === key)).toBe(true);
  });
});

describe("deleting a source", () => {
  it("removes its chunks, facts and assets", async () => {
    const { error } = await editor.client.from("sources").delete().eq("id", ids.source);
    expect(error).toBeNull();
    const db = serviceClient();
    const left = await Promise.all([
      db.from("source_chunks").select("id").eq("id", ids.chunk),
      db.from("facts").select("id").eq("id", ids.fact),
      db.from("assets").select("id").eq("id", ids.asset),
    ]);
    for (const { data } of left) expect(data).toEqual([]);
  });
});
