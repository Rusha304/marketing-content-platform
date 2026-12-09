import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cutoutKey } from "@/lib/design/cutout-key";
import { designImageLinks, photoLink } from "@/lib/design/photo-links";
import { ensureCutout } from "@/lib/jobs/handlers/cutout";
import { runDueJobs } from "@/lib/jobs/runner";
import { createUser, createWorkspace, deleteCreatedUsers, serviceClient, type TestUser } from "./clients";

let owner: TestUser;
let outsider: TestUser;
let ws: string;
const db = serviceClient();

/** A product shot: a red bottle shape on white, made unique so it is never refused as a duplicate. */
async function productPng(): Promise<Uint8Array> {
  const width = 240;
  const height = 240;
  const data = new Uint8Array(width * height * 4).fill(255);
  for (let y = 40; y < 200; y += 1) for (let x = 90; x < 150; x += 1) data.set([200, 30, 40, 255], (y * width + x) * 4);
  // A few near-white pixels off the subject that differ per call (3 random bits each).
  for (let i = 0; i < 12; i += 1) data.set([255, 255, 248 + Math.floor(Math.random() * 8), 255], (5 * width + 5 + i) * 4);
  return new Uint8Array(await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer());
}

/** A busy picture: no plain edge, so no cutout. */
async function busyPng(): Promise<Uint8Array> {
  const width = 200;
  const height = 200;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i += 1) data.set([(i * 37) % 256, (i * 91) % 256, (i * 13) % 256, 255], i * 4);
  return new Uint8Array(await sharp(data, { raw: { width, height, channels: 4 } }).png().toBuffer());
}

async function upload(name: string, bytes: Uint8Array): Promise<string> {
  const { data, error } = await owner.client.rpc("create_file_source", {
    ws,
    source_role: "asset_only",
    file_name: name,
    file_mime: "image/png",
    file_size: bytes.byteLength,
  });
  if (error) throw error;
  const { source_id, storage_path } = data[0]!;
  const signed = await owner.client.storage.from("sources").createSignedUploadUrl(storage_path);
  if (signed.error) throw signed.error;
  const put = await owner.client.storage.from("sources").uploadToSignedUrl(storage_path, signed.data.token, new Blob([new Uint8Array(bytes)], { type: "image/png" }));
  if (put.error) throw put.error;
  const finished = await owner.client.rpc("finish_upload", { source: source_id });
  if (finished.error) throw finished.error;
  for (let i = 0; i < 60; i++) {
    await runDueJobs(10_000, db);
    const { data: source } = await db.from("sources").select("status").eq("id", source_id).single();
    if (source && ["ready", "failed", "needs_model"].includes(source.status)) return source_id;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Source ${source_id} did not settle`);
}

const assetOf = async (source: string) =>
  (await db.from("assets").select("id, cutout_path, tags").eq("source_id", source).eq("kind", "image").single()).data!;

beforeAll(async () => {
  owner = await createUser("cutouts");
  outsider = await createUser("cutouts-outsider");
  ws = await createWorkspace(owner, "Cutouts");
});

afterAll(async () => {
  await deleteCreatedUsers();
});

describe("product cutouts", () => {
  let product: { id: string; cutout_path: string | null };
  let productSource: string;

  it("the runner cuts a product shot out of its plain background when the image is read", async () => {
    productSource = await upload("product-bottle.png", await productPng());
    product = await assetOf(productSource);
    expect(product.cutout_path).toBe(`${ws}/${productSource}/cutout-${product.id}.png`);
    const file = await db.storage.from("assets").download(product.cutout_path!);
    expect(file.error).toBeNull();
    const meta = await sharp(new Uint8Array(await file.data!.arrayBuffer())).metadata();
    expect(meta.format).toBe("png");
    expect(meta.hasAlpha).toBe(true);
    // Trimmed to the bottle (60 × 160) with a small margin.
    expect(meta.width).toBeLessThan(80);
    expect(meta.height).toBeLessThan(180);
  });

  it("a busy picture gets none, and is not looked at again", async () => {
    const source = await upload("street-scene.png", await busyPng());
    const busy = await assetOf(source);
    expect(busy.cutout_path).toBeNull();
    expect((busy.tags as { cutout?: unknown }).cutout).toBe(false);
    expect(await ensureCutout(db, ws, busy.id)).toBeNull();
  });

  it("a logo never gets one", async () => {
    const source = await upload("logo-mark.png", await productPng());
    const logo = await assetOf(source);
    expect(logo.cutout_path).toBeNull();
  });

  it("members read the column and the file; nobody else does, and only the runner writes it", async () => {
    const seen = await owner.client.from("assets").select("cutout_path").eq("id", product.id).single();
    expect(seen.data?.cutout_path).toBe(product.cutout_path);
    const link = await owner.client.storage.from("assets").createSignedUrl(product.cutout_path!, 600);
    expect(link.error).toBeNull();

    const hidden = await outsider.client.from("assets").select("cutout_path").eq("id", product.id);
    expect(hidden.data).toEqual([]);
    const refused = await outsider.client.storage.from("assets").createSignedUrl(product.cutout_path!, 600);
    expect(refused.data).toBeNull();

    const write = await owner.client.from("assets").update({ cutout_path: `${ws}/elsewhere.png` }).eq("id", product.id);
    expect(write.error).not.toBeNull();
    // A path outside the asset's own workspace is refused even for the runner.
    const foreign = await db.from("assets").update({ cutout_path: `${crypto.randomUUID()}/x.png` }).eq("id", product.id);
    expect(foreign.error).not.toBeNull();
  });

  it("design links carry the photo under its id and its cutout beside it, for members only", async () => {
    const links = await designImageLinks(owner.client, ws, [product.id]);
    expect(Object.keys(links).sort()).toEqual([product.id, cutoutKey(product.id)].sort());
    expect(links[cutoutKey(product.id)]).toContain(encodeURI(`cutout-${product.id}.png`));
    expect(await designImageLinks(outsider.client, ws, [product.id])).toEqual({});
    const preferred = await photoLink(owner.client, ws, product.id);
    expect(preferred?.cutout).toBe(true);
    expect(preferred?.url).toContain(`cutout-${product.id}.png`);
    expect((await photoLink(owner.client, ws, product.id, { cutout: false }))?.cutout).toBe(false);
    expect(await photoLink(outsider.client, ws, product.id)).toBeNull();
  });

  it("the orphan sweep keeps a cutout its asset points to", async () => {
    const orphans = await db.rpc("orphaned_files", { older_than: "0 seconds", max_rows: 200 });
    expect(orphans.error).toBeNull();
    expect(orphans.data).not.toContainEqual({ bucket: "assets", name: product.cutout_path });
  });

  it("an image read before cutouts existed gets one the first time a design picks it", async () => {
    await db.from("assets").update({ cutout_path: null, tags: { role: "product" } }).eq("id", product.id);
    const made = await ensureCutout(db, ws, product.id);
    expect(made).toBe(product.cutout_path);
    expect((await assetOf(productSource)).cutout_path).toBe(product.cutout_path);
    // Another workspace's id is not found.
    expect(await ensureCutout(db, crypto.randomUUID(), product.id)).toBeNull();
  });
});
