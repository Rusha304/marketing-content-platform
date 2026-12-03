import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { limits } from "@/lib/config";
import { ingestExtract } from "@/lib/jobs/handlers/extract";
import { ingestFacts } from "@/lib/jobs/handlers/facts";
import { ingestStyle } from "@/lib/jobs/handlers/style";
import { runDueJobs, type Job } from "@/lib/jobs/runner";
import { sweepOrphanedFiles } from "@/lib/jobs/sweep";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

type Role = "fact_source" | "style_reference" | "asset_only";

let owner: TestUser;
let ws: string;
let pageServer: Server;
let brochure: string;
let video: string;
const db = serviceClient();
// The test page server, on TEST_PAGE_PORT when other test runs share this machine.
const PAGE_PORT = Number(process.env.TEST_PAGE_PORT ?? 3999);

const MIME: Record<string, string> = {
  pdf: "application/pdf",
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  png: "image/png",
  jpg: "image/jpeg",
  webp: "image/webp",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

beforeAll(async () => {
  owner = await createUser("ingest");
  ws = await createWorkspace(owner, "Ingest");
  pageServer = createServer((req, res) => {
    const path = new URL(req.url ?? "/", "http://x").pathname;
    if (path === "/spring") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(`<html><head><title>Spring sale</title><meta property="og:image" content="/hero.png"></head>
        <body><article><h1>Spring sale</h1><p>Everything is 15% off until 2027-04-30.</p>
        <p>Gift cards from ₩30,000.</p></article></body></html>`);
    } else if (path === "/hero.png") {
      res.writeHead(200, { "content-type": "image/png" });
      res.end(readFileSync("tests/fixtures/photo.png"));
    } else {
      res.writeHead(404).end();
    }
  });
  // A busy port (Playwright's page server, say) fails here at once.
  await new Promise<void>((resolve, reject) => {
    pageServer.once("error", reject);
    pageServer.listen(PAGE_PORT, "127.0.0.1", resolve);
  });
});

afterAll(async () => {
  pageServer.closeAllConnections();
  await new Promise((resolve) => pageServer.close(resolve));
  await deleteCreatedUsers();
});

/** Each upload's path and token, to try reusing a token later. */
const tokens = new Map<string, { path: string; token: string }>();

async function upload(
  name: string,
  role: Role,
  bytes: Uint8Array = readFileSync(`tests/fixtures/${name}`),
  frames = 0,
  workspace = ws,
) {
  const ext = name.split(".").at(-1)!;
  const { data, error } = await owner.client.rpc("create_file_source", {
    ws: workspace,
    source_role: role,
    file_name: name,
    file_mime: MIME[ext]!,
    file_size: bytes.byteLength,
  });
  if (error) throw error;
  const { source_id, storage_path } = data[0]!;
  const signed = await owner.client.storage.from("sources").createSignedUploadUrl(storage_path);
  if (signed.error) throw signed.error;
  const put = await owner.client.storage
    .from("sources")
    .uploadToSignedUrl(storage_path, signed.data.token, new Blob([new Uint8Array(bytes)], { type: MIME[ext] }));
  if (put.error) throw put.error;
  tokens.set(source_id, { path: storage_path, token: signed.data.token });
  for (let i = 0; i < frames; i++) {
    const frame = `${workspace}/${source_id}/frame-${i}.webp`;
    const s = await owner.client.storage.from("assets").createSignedUploadUrl(frame);
    if (s.error) throw s.error;
    await owner.client.storage
      .from("assets")
      .uploadToSignedUrl(frame, s.data.token, new Blob([readFileSync("tests/fixtures/photo.webp")], { type: "image/webp" }));
  }
  const finished = await owner.client.rpc("finish_upload", { source: source_id });
  if (finished.error) throw finished.error;
  return source_id;
}

/** Runs jobs until the source settles. The dev server's scheduler may help. */
async function settle(sourceId: string) {
  for (let i = 0; i < 60; i++) {
    await runDueJobs(10_000, db);
    const { data } = await db.from("sources").select("status, error_code, error_params").eq("id", sourceId).single();
    if (data && ["ready", "failed", "needs_model"].includes(data.status)) return data;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Source ${sourceId} did not settle`);
}

const READY = { status: "ready", error_code: null, error_params: {} };
const failed = (code: string, params = {}) => ({ status: "failed", error_code: code, error_params: params });

/** The file a source's upload put in storage, or null once it is gone. */
const stored = async (sourceId: string) => {
  const { path } = tokens.get(sourceId)!;
  const download = await db.storage.from("sources").download(path);
  return download.data ? new Uint8Array(await download.data.arrayBuffer()) : null;
};

/** A unique copy of a fixture, so it is not refused as a duplicate. */
const unique = (name: string) =>
  new Uint8Array([...readFileSync(`tests/fixtures/${name}`), ...new TextEncoder().encode(crypto.randomUUID())]);

/** A job for calling a handler directly, without claiming anything. */
const fakeJob = (type: Job["type"], payload: Record<string, unknown>) =>
  ({ id: crypto.randomUUID(), workspace_id: ws, type, payload, attempts: 1, max_attempts: 5 }) as Job;

const factsOf = async (sourceId: string) =>
  (await db.from("facts").select("attribute, value_text, value_number, currency, value_date, page").eq("source_id", sourceId)).data ?? [];

describe("ingesting files in mock mode", () => {
  it("reads a PDF into page-numbered chunks and facts", async () => {
    const id = await upload("brochure.pdf", "fact_source");
    brochure = id;
    expect(await settle(id)).toEqual(READY);

    const { data: source } = await db.from("sources").select("page_count, sha256, size_bytes").eq("id", id).single();
    expect(source?.page_count).toBe(3);
    expect(source?.sha256).toMatch(/^[0-9a-f]{64}$/);

    const { data: chunks } = await db.from("source_chunks").select("page, embedding").eq("source_id", id).order("ordinal");
    expect(chunks?.map((c) => c.page)).toEqual([1, 2, 3]);
    expect(chunks?.every((c) => c.embedding)).toBe(true);

    const facts = await factsOf(id);
    expect(facts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attribute: "price", value_number: 39, currency: "USD", page: 2 }),
        expect.objectContaining({ attribute: "discount", value_number: 20, page: 2 }),
        expect.objectContaining({ attribute: "promo_end_date", value_date: "2027-03-31", page: 2 }),
        expect.objectContaining({ attribute: "contact", page: 2 }),
      ]),
    );
  });

  it("reads slides with their numbers and speaker notes", async () => {
    const id = await upload("deck.pptx", "fact_source");
    expect((await settle(id)).status).toBe("ready");
    expect(await factsOf(id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attribute: "price", value_number: 19, currency: "USD", page: 2 }),
        expect.objectContaining({ attribute: "promo_end_date", value_date: "2026-12-31", page: 2 }),
      ]),
    );
  });

  it("reads a Word document, whose facts have no page", async () => {
    const id = await upload("notes.docx", "fact_source");
    expect((await settle(id)).status).toBe("ready");
    const facts = await factsOf(id);
    expect(facts).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attribute: "price", value_number: 50000, currency: "KRW", page: null }),
        expect.objectContaining({ attribute: "price", value_number: 39000, currency: "KRW", page: null }),
        expect.objectContaining({ attribute: "contact", value_text: "hello@example.test" }),
      ]),
    );
  });

  it.each(["photo.png", "photo.jpg", "photo.webp"])("describes %s and keeps it as an asset", async (name) => {
    const id = await upload(name, "asset_only");
    expect((await settle(id)).status).toBe("ready");
    const { data } = await db.from("assets").select("kind, width, height, description, bucket").eq("source_id", id);
    expect(data).toEqual([
      { kind: "image", width: 320, height: 200, description: `Image ${name} (320×200).`, bucket: "sources" },
    ]);
  });

  it("keeps a video's frames and transcript", async () => {
    const id = await upload("clip.mp4", "fact_source", undefined, 2);
    video = id;
    expect((await settle(id)).status).toBe("ready");
    const { data: assets } = await db.from("assets").select("kind, bucket").eq("source_id", id).order("kind");
    expect(assets?.filter((a) => a.kind === "image")).toHaveLength(2);
    expect(assets?.filter((a) => a.kind === "video")).toHaveLength(1);
    const { data: chunks } = await db.from("source_chunks").select("content").eq("source_id", id);
    expect(chunks?.[0]?.content).toContain("mock transcript");
  });

  it("keeps only keyframes that really are small WebP images", async () => {
    const other = await createWorkspace(owner, "Keyframes");
    const bytes = readFileSync("tests/fixtures/clip.mp4");
    const { data, error } = await owner.client.rpc("create_file_source", {
      ws: other,
      source_role: "asset_only",
      file_name: "clip.mp4",
      file_mime: "video/mp4",
      file_size: bytes.byteLength,
    });
    if (error) throw error;
    const { source_id, storage_path } = data[0]!;
    const put = async (bucket: string, path: string, body: Uint8Array, type: string) => {
      const signed = await owner.client.storage.from(bucket).createSignedUploadUrl(path);
      if (signed.error) throw signed.error;
      const uploaded = await owner.client.storage
        .from(bucket)
        .uploadToSignedUrl(path, signed.data.token, new Blob([new Uint8Array(body)], { type }));
      if (uploaded.error) throw uploaded.error;
    };
    await put("sources", storage_path, bytes, "video/mp4");
    const folder = `${other}/${source_id}`;
    // Storage checks only the declared type, so anything can arrive as a frame.
    await put("assets", `${folder}/frame-0.webp`, readFileSync("tests/fixtures/photo.webp"), "image/webp");
    await put("assets", `${folder}/frame-1.webp`, readFileSync("tests/fixtures/photo.png"), "image/webp");
    await put("assets", `${folder}/frame-2.webp`, new TextEncoder().encode("<svg onload=alert(1)>"), "image/webp");
    await owner.client.rpc("finish_upload", { source: source_id });

    expect(await settle(source_id)).toEqual(READY);
    const { data: assets } = await db.from("assets").select("kind, storage_path").eq("source_id", source_id).order("kind");
    expect(assets).toEqual([
      { kind: "image", storage_path: `${folder}/frame-0.webp` },
      { kind: "video", storage_path },
    ]);
    const left = await db.storage.from("assets").list(folder);
    expect(left.data?.map((file) => file.name)).toEqual(["frame-0.webp"]);
  });

  it("accepts a QuickTime video", async () => {
    const id = await upload("clip.mov", "asset_only");
    expect((await settle(id)).status).toBe("ready");
  });

  it("reads a scanned PDF with a model", async () => {
    const id = await upload("scanned.pdf", "fact_source");
    expect((await settle(id)).status).toBe("ready");
    const { data: chunks } = await db.from("source_chunks").select("content").eq("source_id", id);
    expect(chunks?.[0]?.content).toContain("mock transcript of scanned.pdf");
  });

  it("refuses the same file twice, whatever it is used for", async () => {
    // notes.docx is already in the library as a fact source.
    const id = await upload("notes.docx", "style_reference");
    expect(await settle(id)).toEqual(failed("duplicate"));
  });

  it("builds the workspace's style profile from a style reference", async () => {
    const { data: id, error } = await owner.client.rpc("create_url_source", {
      ws,
      source_role: "style_reference",
      source_url: `http://127.0.0.1:${PAGE_PORT}/spring?as=style`,
    });
    if (error) throw error;
    expect(await settle(id)).toEqual(READY);
    const { data } = await db.from("style_profiles").select("source_ids, tone").eq("workspace_id", ws).single();
    expect(data?.source_ids).toEqual([id]);
    expect(data?.tone).toEqual(expect.objectContaining({ formality: expect.any(String) }));
    // A style reference yields no facts.
    expect(await factsOf(id)).toEqual([]);

    // One that waited for an AI model counts once its step runs again.
    await db.from("sources").update({ status: "needs_model" }).eq("id", id);
    await db.from("style_profiles").update({ source_ids: [] }).eq("workspace_id", ws);
    await ingestStyle({ db, job: fakeJob("ingest_style", { source_id: id }) });
    const rebuilt = await db.from("style_profiles").select("source_ids").eq("workspace_id", ws).single();
    expect(rebuilt.data?.source_ids).toEqual([id]);
    expect((await db.from("sources").select("status").eq("id", id).single()).data?.status).toBe("ready");
  });
});

describe("refusing bad files", () => {
  it("refuses a file that is not what it claims to be", async () => {
    const fake = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const id = await upload("fake.pdf", "fact_source", fake);
    expect(await settle(id)).toEqual(failed("unsupportedType"));
    // The refused file is removed and stops counting against the quota.
    expect(await stored(id)).toBeNull();
    const { data } = await db.from("sources").select("size_bytes").eq("id", id).single();
    expect(data?.size_bytes).toBe(0);

    // An upload token outlives the upload, and Storage accepts it again once
    // the path is empty. Nothing uses those bytes, and the job runner removes
    // them.
    const { path, token } = tokens.get(id)!;
    const again = await owner.client.storage
      .from("sources")
      .uploadToSignedUrl(path, token, new Blob([fake], { type: "application/pdf" }));
    expect(again.error).toBeNull();
    const orphans = await db.rpc("orphaned_files", { older_than: "0 seconds", max_rows: 200 });
    expect(orphans.data).toContainEqual({ bucket: "sources", name: path });
    await sweepOrphanedFiles(db, "0 seconds");
    expect(await stored(id)).toBeNull();
  });

  it("refuses a file over its type's size cap", async () => {
    // A PNG signature padded past the 10 MB image cap, inside the bucket's 50 MB.
    const big = new Uint8Array(limits.upload.imageBytes + 1);
    big.set(readFileSync("tests/fixtures/photo.png").subarray(0, 64));
    const id = await upload("big.png", "asset_only", big);
    expect(await settle(id)).toEqual(failed("tooLarge"));
    expect(await stored(id)).toBeNull();
  });

  it("keeps a checked file: its old upload token cannot replace it", async () => {
    const original = unique("photo.png");
    const id = await upload("checked.png", "asset_only", original);
    expect(await settle(id)).toEqual(READY);
    const { path, token } = tokens.get(id)!;
    const replaced = await owner.client.storage
      .from("sources")
      .uploadToSignedUrl(path, token, new Blob([unique("photo.png")], { type: "image/png" }));
    expect(replaced.error).not.toBeNull();
    expect(await stored(id)).toEqual(original);
  });

  it("refuses a video longer than 90 seconds", async () => {
    const box = (type: string, body: Uint8Array) => {
      const out = new Uint8Array(8 + body.length);
      new DataView(out.buffer).setUint32(0, out.length);
      out.set(new TextEncoder().encode(type), 4);
      out.set(body, 8);
      return out;
    };
    const mvhd = new Uint8Array(20);
    new DataView(mvhd.buffer).setUint32(12, 1000);
    new DataView(mvhd.buffer).setUint32(16, 120_000);
    const file = new Uint8Array([
      ...box("ftyp", new TextEncoder().encode("isom\0\0\0\0isommp41")),
      ...box("moov", box("mvhd", mvhd)),
      ...box("mdat", new Uint8Array(64)),
    ]);
    const id = await upload("long.mp4", "asset_only", file);
    expect(await settle(id)).toEqual(failed("videoTooLong", { seconds: 90 }));
  });
});

describe("ingesting a web page", () => {
  it("reads the main text and keeps the preview image", async () => {
    const { data: id, error } = await owner.client.rpc("create_url_source", {
      ws,
      source_role: "fact_source",
      source_url: `http://127.0.0.1:${PAGE_PORT}/spring`,
    });
    if (error) throw error;
    expect(await settle(id)).toEqual(READY);
    const { data: source } = await db.from("sources").select("title").eq("id", id).single();
    expect(source?.title).toBe("Spring sale");
    expect(await factsOf(id)).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ attribute: "discount", value_number: 15, page: null }),
        expect.objectContaining({ attribute: "promo_end_date", value_date: "2027-04-30" }),
        expect.objectContaining({ attribute: "price", value_number: 30000, currency: "KRW" }),
      ]),
    );
    const { data: assets } = await db.from("assets").select("bucket, kind, width").eq("source_id", id);
    expect(assets).toEqual([{ bucket: "assets", kind: "image", width: 320 }]);
  });

  it.each([
    ["an address on this machine", "http://127.0.0.1/admin", "127.0.0.1 is not a public address"],
    ["a port other than 80 or 443", "http://127.0.0.1:54321/rest/v1/", "Port 54321 is not allowed"],
  ])("refuses %s before making any request", async (_label, url, reason) => {
    const { data: id } = await owner.client.rpc("create_url_source", {
      ws,
      source_role: "fact_source",
      source_url: url,
    });
    expect(await settle(id ?? "")).toEqual(failed("urlRefused", { reason: "blocked" }));
    // The log keeps the exact reason, which shows which check refused it.
    const { data: job } = await db.from("jobs").select("last_error").eq("dedupe_key", `ingest_extract:${id}`).single();
    expect(job?.last_error).toBe(`URL refused: ${reason}`);
  });
});

describe("abandoned uploads", () => {
  it("are removed with their files after an hour, while recent ones stay", async () => {
    const { sweepAbandonedUploads } = await import("@/lib/jobs/sweep");
    const make = async (name: string) => {
      const { data, error } = await owner.client.rpc("create_file_source", {
        ws,
        source_role: "fact_source",
        file_name: name,
        file_mime: "application/pdf",
        file_size: 10,
      });
      if (error) throw error;
      const { source_id, storage_path } = data[0]!;
      const signed = await owner.client.storage.from("sources").createSignedUploadUrl(storage_path);
      await owner.client.storage
        .from("sources")
        .uploadToSignedUrl(storage_path, signed.data!.token, new Blob(["%PDF-1.4"], { type: "application/pdf" }));
      return { source_id, storage_path };
    };
    const old = await make("old.pdf");
    const recent = await make("recent.pdf");
    await db
      .from("sources")
      .update({ created_at: new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString() })
      .eq("id", old.source_id);

    expect(await sweepAbandonedUploads(db)).toBeGreaterThanOrEqual(1);

    const { data: left } = await db.from("sources").select("id").in("id", [old.source_id, recent.source_id]);
    expect(left).toEqual([{ id: recent.source_id }]);
    const gone = await db.storage.from("sources").download(old.storage_path);
    expect(gone.error).not.toBeNull();
    const kept = await db.storage.from("sources").download(recent.storage_path);
    expect(kept.error).toBeNull();
  });
});

describe("the storage quota", () => {
  let quota: string;

  beforeAll(async () => {
    quota = await createWorkspace(owner, "Quota");
    // Fill the workspace to within 1,000 bytes of its limit.
    const filler = await db.from("sources").insert({
      workspace_id: quota,
      kind: "file",
      role: "asset_only",
      title: "filler.pdf",
      storage_path: `${quota}/filler/filler.pdf`,
      size_bytes: limits.workspaceStorageBytes - 1000,
      status: "ready",
    });
    if (filler.error) throw filler.error;
  });

  it("refuses to start an upload that would not fit", async () => {
    const refused = await owner.client.rpc("create_file_source", {
      ws: quota,
      source_role: "asset_only",
      file_name: "too-big.pdf",
      file_mime: "application/pdf",
      file_size: 2000,
    });
    expect(refused.error?.message).toContain("quota_exceeded");
  });

  it("refuses a file whose real size does not fit, whatever size was declared", async () => {
    const bytes = unique("photo.png");
    expect(bytes.byteLength).toBeGreaterThan(1000);
    const { data, error } = await owner.client.rpc("create_file_source", {
      ws: quota,
      source_role: "asset_only",
      file_name: "small-lie.png",
      file_mime: "image/png",
      file_size: 10,
    });
    if (error) throw error;
    const { source_id, storage_path } = data[0]!;
    const signed = await owner.client.storage.from("sources").createSignedUploadUrl(storage_path);
    await owner.client.storage
      .from("sources")
      .uploadToSignedUrl(storage_path, signed.data!.token, new Blob([bytes], { type: "image/png" }));
    tokens.set(source_id, { path: storage_path, token: signed.data!.token });
    await owner.client.rpc("finish_upload", { source: source_id });

    expect(await settle(source_id)).toEqual(failed("quota"));
    expect(await stored(source_id)).toBeNull();
    const used = await owner.client.rpc("workspace_storage_bytes", { ws: quota });
    expect(used.data).toBe(limits.workspaceStorageBytes - 1000);
  });
});

describe("running a step twice", () => {
  it("changes nothing, and keeps facts someone reviewed", async () => {
    const reviewed = await db.from("facts").select("id, attribute").eq("source_id", brochure).order("attribute");
    const price = reviewed.data!.find((fact) => fact.attribute === "price")!;
    const discount = reviewed.data!.find((fact) => fact.attribute === "discount")!;
    // Someone corrects the price and rejects the discount.
    await owner.client.from("facts").update({ value_text: "$35", status: "confirmed" }).eq("id", price.id);
    await owner.client.from("facts").update({ status: "rejected" }).eq("id", discount.id);
    const before = await db.from("source_chunks").select("ordinal, content").eq("source_id", brochure).order("ordinal");

    // Called directly, not through claim_jobs, so no other test's jobs run.
    for (let run = 0; run < 2; run++) {
      await ingestExtract({ db, job: fakeJob("ingest_extract", { source_id: brochure }) });
      await ingestFacts({ db, job: fakeJob("ingest_facts", { source_id: brochure, after: -1 }) });
    }
    expect(await settle(brochure)).toEqual(READY);

    const after = await db.from("source_chunks").select("ordinal, content").eq("source_id", brochure).order("ordinal");
    expect(after.data).toEqual(before.data);
    const facts = await db.from("facts").select("id, attribute, status").eq("source_id", brochure);
    expect(facts.data).toContainEqual({ id: price.id, attribute: "price", status: "confirmed" });
    expect(facts.data).toContainEqual({ id: discount.id, attribute: "discount", status: "rejected" });
    // No fresh copies of the reviewed facts (the corrected price's original
    // "$39" included), and no doubled extracted ones.
    const byAttribute = (name: string) => facts.data!.filter((fact) => fact.attribute === name);
    expect(byAttribute("price")).toHaveLength(1);
    expect(byAttribute("discount")).toHaveLength(1);
    expect(byAttribute("promo_end_date")).toHaveLength(1);
  });
});

describe("describing an asset by hand", () => {
  it("survives the file being read again", async () => {
    const id = await upload("described.png", "asset_only", unique("photo.png"));
    expect(await settle(id)).toEqual(READY);
    const asset = await db.from("assets").select("id").eq("source_id", id).single();
    await owner.client.from("assets").update({ description: "Red sale banner for the autumn campaign" }).eq("id", asset.data!.id);

    await ingestExtract({ db, job: fakeJob("ingest_extract", { source_id: id }) });
    await settle(id);
    const after = await db.from("assets").select("description, description_edited").eq("id", asset.data!.id).single();
    expect(after.data).toEqual({ description: "Red sale banner for the autumn campaign", description_edited: true });
  });
});

describe("a logo uploaded while the same file is being checked", () => {
  it("becomes that first copy instead of failing as a duplicate", async () => {
    const bytes = unique("photo.png");
    const first = await upload("first.png", "asset_only", bytes);
    const second = await upload("second.png", "asset_only", bytes);
    const logo = await owner.client.rpc("set_brand_logo", {
      ws,
      logo: second,
      default_colors: { primary: "#1e3a5f", secondary: "#5b6b7f", accent: "#c2410c", background: "#ffffff", text: "#111827" },
      default_fonts: { heading: "noto-sans-kr", body: "noto-sans-kr" },
    });
    expect(logo.error).toBeNull();

    // Claimed jobs run in no fixed order, so the first copy is checked here,
    // before the queue runs.
    await ingestExtract({ db, job: fakeJob("ingest_extract", { source_id: first }) });
    expect(await settle(first)).toEqual(READY);
    expect(await settle(second)).toEqual(failed("duplicate"));
    const kit = await db.from("brand_kits").select("logo_source_id").eq("workspace_id", ws).single();
    expect(kit.data?.logo_source_id).toBe(first);
  });
});

describe("orphaned files", () => {
  it("are removed once their source is deleted, keyframes included", async () => {
    const folder = `${ws}/${video}`;
    expect((await db.storage.from("assets").list(folder)).data).toHaveLength(2);
    const { path } = tokens.get(video)!;
    const removed = await owner.client.from("sources").delete().eq("id", video).select("id");
    expect(removed.data).toHaveLength(1);

    await sweepOrphanedFiles(db, "0 seconds");
    expect((await db.storage.from("assets").list(folder)).data).toEqual([]);
    expect((await db.storage.from("sources").download(path)).error).not.toBeNull();
    // Files that rows still point to stay.
    expect(await stored(brochure)).not.toBeNull();
  });

  it("are left alone while younger than any upload token", async () => {
    const id = await upload("young.png", "asset_only", unique("photo.png"));
    const { path } = tokens.get(id)!;
    await owner.client.from("sources").delete().eq("id", id);
    await sweepOrphanedFiles(db);
    expect((await db.storage.from("sources").download(path)).error).toBeNull();
    await sweepOrphanedFiles(db, "0 seconds");
  });
});
