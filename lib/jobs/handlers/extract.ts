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
import { PermanentJobError } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";
import { localExceptions, safeFetch, SsrfError } from "@/lib/security/ssrf";
import { afterChunks, loadSource, setSource, SourcePayload, type Source } from "@/lib/jobs/handlers/shared";

/** Larger files cannot be sent to a model inline; they are read without AI. */
const INLINE_MODEL_BYTES = 18 * 1024 * 1024;
const PREVIEW_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);

function fileName(source: Source) {
  return source.title || source.storage_path?.split("/").at(-1) || "file";
}

async function readWithModel(db: ServiceClient, source: Source, bytes: Uint8Array, mediaType: string) {
  return runTask(
    {
      task: "read_document",
      workspaceId: source.workspace_id,
      schema: DocumentReading,
      instructions: READ_DOCUMENT_INSTRUCTIONS,
      messages: [{ role: "user", content: [{ type: "file", data: bytes, mediaType, filename: fileName(source) }] }],
      media: "document",
      cacheInput: { sha256: source.sha256, mediaType },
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
  asset: { bucket: "sources" | "assets"; path: string; kind: "image" | "video"; mime: string; bytes: number; width?: number; height?: number; description?: string },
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
      description: asset.description ?? null,
    },
    { onConflict: "bucket,storage_path" },
  );
  if (error) throw new Error(`Could not save the asset: ${error.message}`);
}

async function extractFile(db: ServiceClient, source: Source): Promise<{ pages: Page[]; title?: string; pageCount?: number; summary?: string }> {
  const path = source.storage_path;
  if (!path) throw new PermanentJobError("The source has no file");
  const download = await db.storage.from("sources").download(path);
  if (download.error || !download.data) {
    throw new PermanentJobError(`File missing: ${download.error?.message}`, "The upload did not arrive. Try uploading again.");
  }
  const bytes = new Uint8Array(await download.data.arrayBuffer());

  // Never trust what the browser said: check the stored bytes.
  const detected = await detectFileType(bytes);
  if (!detected) throw new PermanentJobError("Unsupported file", "This file type is not supported.");
  if (bytes.byteLength > maxUploadBytes(detected.kind)) {
    throw new PermanentJobError("File too large", "This file is larger than allowed for its type.");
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
    await db.storage.from("sources").remove([path]);
    throw new PermanentJobError("Duplicate file", "This file is already in your library.");
  }
  await setSource(db, source, { sha256, size_bytes: bytes.byteLength, mime: detected.mime });

  const name = fileName(source);
  switch (detected.mime) {
    case "application/pdf": {
      const pdf = await readPdf(bytes);
      if (!pdf.looksScanned) return { pages: pdf.pages, pageCount: pdf.pageCount };
      if (bytes.byteLength > INLINE_MODEL_BYTES) {
        throw new PermanentJobError("Scanned PDF too large to read", "This looks like a scan, and it is too large to read. Upload a smaller file or one with selectable text.");
      }
      const reading = await readWithModel(db, source, bytes, detected.mime);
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
      await addAsset(db, source, {
        bucket: "sources",
        path,
        kind: "image",
        mime: detected.mime,
        bytes: bytes.byteLength,
        ...size,
        description: description.description,
      });
      const text = [description.description, description.visibleText].filter(Boolean).join("\n");
      return { pages: [{ page: null, text }], summary: description.description };
    }
    case "video/mp4":
    case "video/quicktime": {
      const seconds = mediaDurationSeconds(bytes);
      if (seconds === null) throw new PermanentJobError("Unreadable video", "This video could not be read.");
      if (seconds > limits.upload.videoSeconds) {
        throw new PermanentJobError("Video too long", `Videos can be at most ${limits.upload.videoSeconds} seconds.`);
      }
      await addAsset(db, source, { bucket: "sources", path, kind: "video", mime: detected.mime, bytes: bytes.byteLength });
      // Keyframes the browser captured before uploading become image assets.
      const folder = `${source.workspace_id}/${source.id}`;
      const frames = await db.storage.from("assets").list(folder);
      for (const frame of frames.data ?? []) {
        if (!/^frame-\d\.webp$/.test(frame.name)) continue;
        await addAsset(db, source, {
          bucket: "assets",
          path: `${folder}/${frame.name}`,
          kind: "image",
          mime: "image/webp",
          bytes: Number(frame.metadata?.size ?? 0),
          description: `Frame from ${name}`,
        });
      }
      if (bytes.byteLength > INLINE_MODEL_BYTES) {
        return { pages: [], summary: "The video is too large to transcribe; its frames are in the library." };
      }
      const reading = await readWithModel(db, source, bytes, "video/mp4");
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
      throw new PermanentJobError(`URL refused: ${error.message}`, `This address could not be added: ${error.message}.`);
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
      if (detected?.kind === "image") {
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
            description: `Preview image of ${read.title || source.url}`,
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
  await setSource(db, source, { status: "processing", error: null });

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
