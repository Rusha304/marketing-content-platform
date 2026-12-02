import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runDueJobs } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

type Role = "fact_source" | "style_reference" | "asset_only";

let owner: TestUser;
let ws: string;
let pageServer: Server;
const db = serviceClient();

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
  await new Promise<void>((resolve) => pageServer.listen(3999, "127.0.0.1", resolve));
});

afterAll(async () => {
  pageServer.closeAllConnections();
  await new Promise((resolve) => pageServer.close(resolve));
  await deleteCreatedUsers();
});

async function upload(name: string, role: Role, bytes: Uint8Array = readFileSync(`tests/fixtures/${name}`), frames = 0) {
  const ext = name.split(".").at(-1)!;
  const { data, error } = await owner.client.rpc("create_file_source", {
    ws,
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
  for (let i = 0; i < frames; i++) {
    const frame = `${ws}/${source_id}/frame-${i}.webp`;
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
    const { data } = await db.from("sources").select("status, error").eq("id", sourceId).single();
    if (data && ["ready", "failed", "needs_model"].includes(data.status)) return data;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Source ${sourceId} did not settle`);
}

const factsOf = async (sourceId: string) =>
  (await db.from("facts").select("attribute, value_text, value_number, currency, value_date, page").eq("source_id", sourceId)).data ?? [];

describe("ingesting files in mock mode", () => {
  it("reads a PDF into page-numbered chunks and facts", async () => {
    const id = await upload("brochure.pdf", "fact_source");
    expect(await settle(id)).toEqual({ status: "ready", error: null });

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
    expect((await settle(id)).status).toBe("ready");
    const { data: assets } = await db.from("assets").select("kind, bucket").eq("source_id", id).order("kind");
    expect(assets?.filter((a) => a.kind === "image")).toHaveLength(2);
    expect(assets?.filter((a) => a.kind === "video")).toHaveLength(1);
    const { data: chunks } = await db.from("source_chunks").select("content").eq("source_id", id);
    expect(chunks?.[0]?.content).toContain("mock transcript");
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
    expect(await settle(id)).toEqual({ status: "failed", error: "This file is already in your library." });
  });

  it("builds the workspace's style profile from a style reference", async () => {
    const { data: id, error } = await owner.client.rpc("create_url_source", {
      ws,
      source_role: "style_reference",
      source_url: "http://127.0.0.1:3999/spring?as=style",
    });
    if (error) throw error;
    expect(await settle(id)).toEqual({ status: "ready", error: null });
    const { data } = await db.from("style_profiles").select("source_ids, tone").eq("workspace_id", ws).single();
    expect(data?.source_ids).toEqual([id]);
    expect(data?.tone).toEqual(expect.objectContaining({ formality: expect.any(String) }));
    // A style reference yields no facts.
    expect(await factsOf(id)).toEqual([]);
  });
});

describe("refusing bad files", () => {
  it("refuses a file that is not what it claims to be", async () => {
    const fake = new TextEncoder().encode("<html><script>alert(1)</script></html>");
    const id = await upload("fake.pdf", "fact_source", fake);
    expect(await settle(id)).toEqual({ status: "failed", error: "This file type is not supported." });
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
    expect(await settle(id)).toEqual({ status: "failed", error: "Videos can be at most 90 seconds." });
  });
});

describe("ingesting a web page", () => {
  it("reads the main text and keeps the preview image", async () => {
    const { data: id, error } = await owner.client.rpc("create_url_source", {
      ws,
      source_role: "fact_source",
      source_url: "http://127.0.0.1:3999/spring",
    });
    if (error) throw error;
    expect(await settle(id)).toEqual({ status: "ready", error: null });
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
    expect(await settle(id ?? "")).toEqual({
      status: "failed",
      error: `This address could not be added: ${reason}.`,
    });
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
