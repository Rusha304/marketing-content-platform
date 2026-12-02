import { createHash } from "node:crypto";
import { mockDescribeImage, mockReadDocument } from "@/lib/ai/mock";
import { DESCRIBE_IMAGE_INSTRUCTIONS, READ_DOCUMENT_INSTRUCTIONS } from "@/lib/ai/prompts";
import { runTask } from "@/lib/ai/router";
import { DocumentReading, ImageDescription } from "@/lib/ai/schemas";
import { limits, maxUploadBytes } from "@/lib/config";
import type { ServiceClient } from "@/lib/db/service";
import { env } from "@/lib/env";
import { chunkPages, type Page } from "@/lib/ingest/chunk";
import { detectFileType } from "@/lib/ingest/detect";
import { readHtml } from "@/lib/ingest/html";
import { imageDimensions } from "@/lib/ingest/image";
import { mediaDurationSeconds } from "@/lib/ingest/media";
import { readOffice } from "@/lib/ingest/office";
import { readPdf } from "@/lib/ingest/pdf";
import { PermanentJobError, type FailureCode } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";
import { localExceptions, safeFetch, SsrfError } from "@/lib/security/ssrf";
import { afterChunks, loadSource, setSource, SourcePayload, type Source } from "@/lib/jobs/handlers/shared";

/** Larger files cannot be sent to a model inline; they are read without AI. */
const INLINE_MODEL_BYTES = 18 * 1024 * 1024;
const PREVIEW_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function fileName(source: Source) {
  return source.title || source.storage_path?.split("/").at(-1) || "file";
}

async function readWithModel(db: ServiceClient, source: Source, bytes: Uint8Array, mediaType: string, sha256: string) {
  return runTask(
    {
      task: "read_document",
      workspaceId: source.workspace_id,
      schema: DocumentReading,
      instructions: READ_DOCUMENT_INSTRUCTIONS,
      messages: [{ role: "user", content: [{ type: "file", data: bytes, mediaType, filename: fileName(source) }] }],
      media: "document",
      // The hash of the bytes being read, never the row's (it is not set yet).
      cacheInput: { sha256, mediaType },
      mock: () => mockReadDocument(fileName(source)),
    },
    { db },
  );
}

async function saveChunks(db: ServiceClient, source: Source, pages: Page[]) {
  const chunks = chunkPages(pages);
  // Replacing rather than adding makes a repeated run harmless.
  const removed = await db.from("source_chunks").delete().eq("source_id", source.id);
  if (removed.error) throw new Error(`Could not clear old chunks: ${removed.error.message}`);
  if (chunks.length > 0) {
    const inserted = await db.from("source_chunks").insert(
      chunks.map((chunk) => ({
        workspace_id: source.workspace_id,
        source_id: source.id,
        ordinal: chunk.ordinal,
        page: chunk.page,
        content: chunk.content,
        token_estimate: chunk.tokenEstimate,
      })),
    );
    if (inserted.error) throw new Error(`Could not save chunks: ${inserted.error.message}`);
  }
  return chunks.length;
}

async function addAsset(
  db: ServiceClient,
  source: Source,
  asset: { bucket: "sources" | "assets"; path: string; kind: "image" | "video"; mime: string; bytes: number; width?: number; height?: number; description?: string | null },
) {
  const { error } = await db.from("assets").upsert(
    {
      workspace_id: source.workspace_id,
      source_id: source.id,
      bucket: asset.bucket,
      storage_path: asset.path,
      kind: asset.kind,
      mime: asset.mime,
      size_bytes: asset.bytes,
      width: asset.width ?? null,
      height: asset.height ?? null,
      // Left out when not known yet, so an existing description stays.
      ...(asset.description !== undefined ? { description: asset.description } : {}),
    },
    { onConflict: "bucket,storage_path" },
  );
  if (error) throw new Error(`Could not save the asset: ${error.message}`);
}

const FRAME = /^frame-[0-4]\.webp$/;

/**
 * Refuses a source's file for good: removes it and any keyframes, and zeroes
 * its size so it stops counting against the quota.
 */
async function reject(
  db: ServiceClient,
  source: Source,
  code: FailureCode,
  message: string,
  params: Record<string, string | number> = {},
): Promise<never> {
  if (source.storage_path) await db.storage.from("sources").remove([source.storage_path]);
  const folder = `${source.workspace_id}/${source.id}`;
  const frames = await db.storage.from("assets").list(folder);
  const paths = (frames.data ?? []).map((frame) => `${folder}/${frame.name}`);
  if (paths.length) await db.storage.from("assets").remove(paths);
  await setSource(db, source, { size_bytes: 0 });
  throw new PermanentJobError(`${code}: ${message}`, code, message, params);
}

/** Keyframes the browser uploaded, each checked to really be a small WebP. */
async function validFrames(db: ServiceClient, source: Source) {
  const folder = `${source.workspace_id}/${source.id}`;
  const listed = await db.storage.from("assets").list(folder);
  const frames: { path: string; bytes: number }[] = [];
  for (const entry of listed.data ?? []) {
    if (!FRAME.test(entry.name)) continue;
    const path = `${folder}/${entry.name}`;
    const download = await db.storage.from("assets").download(path);
    const bytes = download.data ? new Uint8Array(await download.data.arrayBuffer()) : null;
    const detected = bytes ? await detectFileType(bytes) : null;
    if (bytes && detected?.mime === "image/webp" && bytes.byteLength <= limits.upload.imageBytes) {
      frames.push({ path, bytes: bytes.byteLength });
    } else {
      // Not a real keyframe; left for nobody to use, so removed now.
      await db.storage.from("assets").remove([path]);
    }
  }
  return frames;
}

async function extractFile(db: ServiceClient, source: Source): Promise<{ pages: Page[]; title?: string; pageCount?: number; summary?: string }> {
  const path = source.storage_path;
  if (!path) throw new PermanentJobError("The source has no file", "uploadMissing", "The upload did not arrive. Try uploading again.");
  const download = await db.storage.from("sources").download(path);
  if (download.error || !download.data) {
    throw new PermanentJobError(`File missing: ${download.error?.message}`, "uploadMissing", "The upload did not arrive. Try uploading again.");
  }
  const bytes = new Uint8Array(await download.data.arrayBuffer());

  // Never trust what the browser said: check the stored bytes.
  const detected = await detectFileType(bytes);
  if (!detected) return reject(db, source, "unsupportedType", "This file type is not supported.");
  if (bytes.byteLength > maxUploadBytes(detected.kind)) {
    return reject(db, source, "tooLarge", "This file is larger than allowed for its type.");
  }
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const duplicate = await db
    .from("sources")
    .select("id")
    .eq("workspace_id", source.workspace_id)
    .eq("sha256", sha256)
    .neq("id", source.id)
    .neq("status", "failed")
    .maybeSingle();
  if (duplicate.data) {
    // Uploaded as the logo while the same file was still being checked: the
    // logo becomes that first copy.
    const repointed = await db
      .from("brand_kits")
      .update({ logo_source_id: duplicate.data.id })
      .eq("workspace_id", source.workspace_id)
      .eq("logo_source_id", source.id);
    if (repointed.error) throw new Error(`Could not move the logo: ${repointed.error.message}`);
    return reject(db, source, "duplicate", "This file is already in your library.");
  }

  let seconds: number | null = null;
  if (detected.kind === "video") {
    seconds = mediaDurationSeconds(bytes);
    if (seconds === null) return reject(db, source, "videoUnreadable", "This video could not be read.");
    if (seconds > limits.upload.videoSeconds) {
      return reject(db, source, "videoTooLong", `Videos can be at most ${limits.upload.videoSeconds} seconds.`, {
        seconds: limits.upload.videoSeconds,
      });
    }
  }
  const frames = detected.kind === "video" ? await validFrames(db, source) : [];

  // The measured size, not the declared one, is what counts against the quota.
  const reserved = await db.rpc("reserve_storage", {
    source: source.id,
    file_bytes: bytes.byteLength,
    extra_bytes: frames.reduce((total, frame) => total + frame.bytes, 0),
  });
  if (reserved.error) throw new Error(`Could not check the storage quota: ${reserved.error.message}`);
  if (!reserved.data) return reject(db, source, "quota", "Your workspace is out of storage space.");
  await setSource(db, source, { sha256, size_bytes: bytes.byteLength, mime: detected.mime });

  const name = fileName(source);
  switch (detected.mime) {
    case "application/pdf": {
      const pdf = await readPdf(bytes);
      if (!pdf.looksScanned) return { pages: pdf.pages, pageCount: pdf.pageCount };
      if (bytes.byteLength > INLINE_MODEL_BYTES) {
        return reject(db, source, "scanTooLarge", "This looks like a scan, and it is too large to read. Upload a smaller file or one with selectable text.");
      }
      const reading = await readWithModel(db, source, bytes, detected.mime, sha256);
      return { pages: reading.pages, title: reading.title, pageCount: pdf.pageCount, summary: reading.summary };
    }
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
      const office = await readOffice(bytes);
      return { pages: office.pages, pageCount: office.kind === "pptx" ? office.pages.length : undefined };
    }
    case "image/png":
    case "image/jpeg":
    case "image/webp": {
      const size = imageDimensions(bytes);
      // The bytes are checked, so the image is usable now (as a logo, say),
      // whether or not an AI model can describe it yet.
      const image = { bucket: "sources" as const, path, kind: "image" as const, mime: detected.mime, bytes: bytes.byteLength, ...size };
      await addAsset(db, source, image);
      const description = await runTask(
        {
          task: "describe_image",
          workspaceId: source.workspace_id,
          schema: ImageDescription,
          instructions: DESCRIBE_IMAGE_INSTRUCTIONS,
          messages: [{ role: "user", content: [{ type: "file", data: bytes, mediaType: detected.mime }] }],
          media: "image",
          cacheInput: { sha256 },
          mock: () => mockDescribeImage(name, size?.width, size?.height),
        },
        { db },
      );
      await addAsset(db, source, { ...image, description: description.description });
      const text = [description.description, description.visibleText].filter(Boolean).join("\n");
      return { pages: [{ page: null, text }], summary: description.description };
    }
    case "video/mp4":
    case "video/quicktime": {
      await addAsset(db, source, { bucket: "sources", path, kind: "video", mime: detected.mime, bytes: bytes.byteLength });
      for (const frame of frames) {
        await addAsset(db, source, { bucket: "assets", path: frame.path, kind: "image", mime: "image/webp", bytes: frame.bytes });
      }
      if (bytes.byteLength > INLINE_MODEL_BYTES) {
        // Too large to send to a model; its frames are still in the library.
        return { pages: [] };
      }
      const reading = await readWithModel(db, source, bytes, "video/mp4", sha256);
      return { pages: reading.pages.map((p) => ({ page: null, text: p.text })), summary: reading.summary };
    }
  }
}

async function extractUrl(db: ServiceClient, source: Source) {
  const e = env();
  const allowLocal = localExceptions(e.URL_FETCH_ALLOW_LOCAL, e.APP_URL);
  let page;
  try {
    page = await safeFetch(source.url ?? "", { allowLocal });
  } catch (error) {
    if (error instanceof SsrfError) {
      throw new PermanentJobError(`URL refused: ${error.message}`, "urlRefused", `This address could not be added: ${error.message}.`, {
        reason: error.code,
      });
    }
    throw error;
  }
  const text = page.body.toString("utf8");
  const read = page.contentType === "text/plain"
    ? { title: "", pages: [{ page: null, text }], imageUrl: null }
    : readHtml(text, page.url);

  // The page's preview image, if it has one. Not worth failing the page over.
  if (read.imageUrl) {
    try {
      const image = await safeFetch(read.imageUrl, { allowLocal, allowedTypes: PREVIEW_TYPES, maxBytes: limits.upload.imageBytes });
      const detected = await detectFileType(new Uint8Array(image.body));
      const fits =
        detected?.kind === "image" &&
        (await db.rpc("reserve_storage", { source: source.id, file_bytes: 0, extra_bytes: image.body.byteLength })).data;
      if (detected && fits) {
        const extension = detected.mime.split("/")[1];
        const path = `${source.workspace_id}/${source.id}/preview.${extension}`;
        const upload = await db.storage.from("assets").upload(path, image.body, { contentType: detected.mime, upsert: true });
        if (!upload.error) {
          await addAsset(db, source, {
            bucket: "assets",
            path,
            kind: "image",
            mime: detected.mime,
            bytes: image.body.byteLength,
            ...imageDimensions(new Uint8Array(image.body)),
            description: null,
          });
        }
      }
    } catch (error) {
      console.error("Preview image skipped:", error instanceof Error ? error.message : error);
    }
  }
  return { pages: read.pages, title: read.title };
}

export async function ingestExtract({ db, job }: JobContext) {
  const { source_id } = SourcePayload.parse(job.payload);
  const source = await loadSource(db, job.workspace_id, source_id);
  if (!source) return; // deleted meanwhile
  await setSource(db, source, { status: "processing", error: null, error_code: null, error_params: {} });

  const result = source.kind === "url" ? await extractUrl(db, source) : await extractFile(db, source);
  const count = await saveChunks(db, source, result.pages);

  await setSource(db, source, {
    title: source.title || result.title?.slice(0, 300) || source.title,
    page_count: "pageCount" in result && result.pageCount !== undefined ? result.pageCount : source.page_count,
    summary: "summary" in result ? (result.summary ?? source.summary) : source.summary,
    ...(source.kind === "url" && result.title ? { title: result.title.slice(0, 300) } : {}),
  });

  if (count === 0) {
    await setSource(db, source, { status: "ready" });
    return;
  }
  await afterChunks(db, source);
}
