import { createHash } from "node:crypto";
import { judgeInjection, suggestLabel } from "@/lib/ai/brand";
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
import { exceedsImageLimits, imageDimensions, IMAGE_LIMITS } from "@/lib/ingest/image";
import { mediaDurationSeconds } from "@/lib/ingest/media";
import { readOffice } from "@/lib/ingest/office";
import { inspectOffice } from "@/lib/ingest/office-safety";
import { readPdf } from "@/lib/ingest/pdf";
import { containsEicar, inspectPdf } from "@/lib/ingest/pdf-safety";
import { PermanentJobError, type FailureCode } from "@/lib/jobs/errors";
import type { JobContext } from "@/lib/jobs/runner";
import {
  hiddenText,
  INJECTION_THRESHOLD,
  isQuarantined,
  pageLinks,
  scoreInjection,
  stripInvisible,
  type InjectionScore,
  type InjectionSignal,
} from "@/lib/security/injection";
import { localExceptions, safeFetch, SsrfError } from "@/lib/security/ssrf";
import { checkUrl, ownDomainsFrom, type UrlVerdict } from "@/lib/security/url-check";
import { cutoutOnIngest } from "@/lib/jobs/handlers/cutout";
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

/** Threats severe enough to tell owners at once. */
const SEVERE = new Set(["malware", "macros", "embeddedObject", "activeX", "remoteTemplate", "javascript", "launch", "embeddedFile", "polyglot"]);

/** Refuses a file that failed a safety check, and logs it for the owners. */
async function blockFile(db: ServiceClient, source: Source, threat: string, detail: string): Promise<never> {
  await db.rpc("record_security_event", {
    ws: source.workspace_id,
    what: "file_blocked",
    level: SEVERE.has(threat) ? "high" : "medium",
    action_name: "upload",
    why: threat,
    entity_kind: "source",
    entity: source.id,
    details: { file: fileName(source).slice(0, 200), detail: detail.slice(0, 300) },
  });
  return reject(db, source, "unsafeFile", `Blocked: ${threat} (${detail})`, { reason: threat });
}

/**
 * The business's own sites: where its campaigns send people. Imitations of
 * them are blocked. Pages added as sources are not counted: they may be anyone's.
 */
async function ownDomains(db: ServiceClient, workspace: string): Promise<string[]> {
  const campaigns = await db.from("campaigns").select("target_url").eq("workspace_id", workspace).not("target_url", "is", null).limit(100);
  return ownDomainsFrom((campaigns.data ?? []).map((row) => row.target_url));
}

/** Checks the links a document or page carries; blocked ones are logged and listed on the source. */
async function checkLinks(db: ServiceClient, source: Source, links: string[]): Promise<{ blocked: UrlVerdict[]; warned: UrlVerdict[] }> {
  if (links.length === 0) return { blocked: [], warned: [] };
  const own = await ownDomains(db, source.workspace_id);
  const verdicts = links.slice(0, 200).map((link) => checkUrl(link, own));
  const blocked = verdicts.filter((verdict) => verdict.verdict === "block");
  if (blocked.length > 0) {
    await db.rpc("record_security_event", {
      ws: source.workspace_id,
      what: "url_blocked",
      level: blocked.some((verdict) => verdict.reasons.includes("knownBad") || verdict.reasons.includes("lookalike")) ? "high" : "medium",
      action_name: "source_links",
      why: blocked[0]!.reasons[0]!,
      entity_kind: "source",
      entity: source.id,
      details: { links: blocked.slice(0, 5).map((verdict) => ({ url: verdict.url.slice(0, 300), reasons: verdict.reasons })) },
    });
  }
  return { blocked, warned: verdicts.filter((verdict) => verdict.verdict === "warn") };
}

/** Scores from here up to the quarantine line get an AI second opinion. */
const BORDERLINE = 0.25;

/**
 * Time an optional AI step (a second opinion, a label suggestion) may take:
 * a task's whole budget and a margin. Without that much left before the
 * job's deadline the step is skipped, as it is offline, so reading a long
 * document never runs the tick past the platform's limit.
 */
const OPTIONAL_STEP_MS = 125_000;
const optionalStepFits = ({ deadline }: Pick<JobContext, "deadline">) => deadline === undefined || deadline - Date.now() > OPTIONAL_STEP_MS;

/**
 * Asks a model about passages the patterns found suspicious but not enough
 * to quarantine. It can only add to the quarantine: a passage over the line
 * stays quarantined whatever the model says, and offline the patterns decide.
 */
async function secondOpinion(
  db: ServiceClient,
  source: Source,
  texts: string[],
  scores: InjectionScore[],
  ctx: Pick<JobContext, "deadline">,
): Promise<InjectionScore[]> {
  const borderline = scores
    .map((score, index) => ({ score, index }))
    .filter(({ score }) => score.score >= BORDERLINE && score.score < INJECTION_THRESHOLD)
    .slice(0, 20);
  if (borderline.length === 0) return scores;
  if (!optionalStepFits(ctx)) {
    console.warn(`Second opinion on ${source.id} skipped: not enough time left in this run`);
    return scores;
  }
  try {
    const verdicts = await judgeInjection(
      {
        workspaceId: source.workspace_id,
        passages: borderline.map(({ score, index }) => ({ index, text: texts[index] ?? "", score: score.score })),
      },
      { db },
    );
    return scores.map((score, index) => (verdicts.get(index) ? { ...score, score: Math.max(score.score, INJECTION_THRESHOLD) } : score));
  } catch (error) {
    // The patterns already decided; a model that cannot answer changes nothing.
    console.warn(`Second opinion on ${source.id} skipped: ${error instanceof Error ? error.message : error}`);
    return scores;
  }
}

async function saveChunks(db: ServiceClient, source: Source, pages: Page[], ctx: Pick<JobContext, "deadline">) {
  const chunks = chunkPages(pages);
  const scores = await secondOpinion(
    db,
    source,
    chunks.map((chunk) => chunk.content),
    chunks.map((chunk) => scoreInjection(chunk.content)),
    ctx,
  );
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
        // Invisible characters and tag letters are dropped: they say nothing to a reader.
        content: stripInvisible(chunk.content),
        token_estimate: chunk.tokenEstimate,
        injection_score: scores[chunk.ordinal]?.score ?? 0,
        quarantined: scores[chunk.ordinal] ? isQuarantined(scores[chunk.ordinal]!) : false,
      })),
    );
    if (inserted.error) throw new Error(`Could not save chunks: ${inserted.error.message}`);
  }
  const quarantined = scores.filter(isQuarantined);
  const signals = [...new Set(quarantined.flatMap((score) => score.signals))] as InjectionSignal[];
  return { count: chunks.length, quarantined: quarantined.length, signals };
}

async function addAsset(
  db: ServiceClient,
  source: Source,
  asset: {
    bucket: "sources" | "assets";
    path: string;
    kind: "image" | "video";
    mime: string;
    bytes: number;
    width?: number;
    height?: number;
    description?: string | null;
    tags?: Record<string, unknown>;
  },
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
      ...(asset.tags !== undefined ? { tags: asset.tags as never } : {}),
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
    const size = bytes ? imageDimensions(bytes) : null;
    if (bytes && detected?.mime === "image/webp" && bytes.byteLength <= limits.upload.imageBytes && size && !exceedsImageLimits(size)) {
      frames.push({ path, bytes: bytes.byteLength });
    } else {
      // Not a real keyframe; left for nobody to use, so removed now.
      await db.storage.from("assets").remove([path]);
    }
  }
  return frames;
}

async function extractFile(
  db: ServiceClient,
  source: Source,
): Promise<{ pages: Page[]; title?: string; pageCount?: number; summary?: string; links?: string[] }> {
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
  // Before anything parses it: known malware, then what each format can smuggle.
  if (containsEicar(bytes)) return blockFile(db, source, "malware", "the EICAR test signature");
  let links: string[] = [];
  if (detected.mime === "application/pdf") {
    const check = inspectPdf(bytes);
    if (!check.ok) return blockFile(db, source, check.threat, check.detail);
    links = check.links;
  } else if (detected.kind === "document") {
    const check = inspectOffice(bytes);
    if (!check.ok) return blockFile(db, source, check.threat, check.detail);
    links = check.links;
  } else if (detected.kind === "image") {
    const size = imageDimensions(bytes);
    // A header that cannot be read is not trusted to be small.
    if (!size) return reject(db, source, "unsupportedType", "This image's size could not be read.");
    if (exceedsImageLimits(size)) {
      return reject(db, source, "imageTooLarge", "This image's dimensions are too large.", { side: IMAGE_LIMITS.side, megapixels: IMAGE_LIMITS.pixels / 1_000_000 });
    }
  }

  const sha256 = createHash("sha256").update(bytes).digest("hex");
  // The same file in the same place (business files, one campaign's, or one person's waiting for
  // their campaign; see sources_one_per_hash_idx). Elsewhere it is that place's own copy.
  const same = db
    .from("sources")
    .select("id")
    .eq("workspace_id", source.workspace_id)
    .eq("sha256", sha256)
    .neq("id", source.id)
    .neq("status", "failed");
  const duplicate = await (source.campaign_id
    ? same.eq("campaign_id", source.campaign_id)
    : source.pending_campaign
      ? same.eq("pending_campaign", true).eq("created_by", source.created_by ?? "")
      : same.eq("business", true)
  ).maybeSingle();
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
      if (!pdf.looksScanned) return { pages: pdf.pages, pageCount: pdf.pageCount, links };
      if (bytes.byteLength > INLINE_MODEL_BYTES) {
        return reject(db, source, "scanTooLarge", "This looks like a scan, and it is too large to read. Upload a smaller file or one with selectable text.");
      }
      const reading = await readWithModel(db, source, bytes, detected.mime, sha256);
      return { pages: reading.pages, title: reading.title, pageCount: pdf.pageCount, summary: reading.summary, links };
    }
    case "application/vnd.openxmlformats-officedocument.presentationml.presentation":
    case "application/vnd.openxmlformats-officedocument.wordprocessingml.document": {
      const office = await readOffice(bytes);
      return { pages: office.pages, pageCount: office.kind === "pptx" ? office.pages.length : undefined, links };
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
      // What the image is (a logo is never used as a post's photo), where to crop it and its colours.
      const tags = {
        ...(description.role ? { role: description.role } : {}),
        ...(description.focus ? { focus: description.focus } : {}),
        ...(description.colors?.length ? { colors: description.colors.map((color) => color.toLowerCase()) } : {}),
        ...(description.quality ? { quality: description.quality } : {}),
      };
      await addAsset(db, source, { ...image, description: description.description, tags });
      // A product shot on a plain background also gets a copy without it; never fails the file.
      await cutoutOnIngest(db, { bucket: image.bucket, path }, bytes);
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
  // Addresses and ports are the SSRF guard's job (it knows the local test exceptions);
  // this check adds the disguises: lookalikes, known-bad hosts, hidden user names.
  // checkUrl compares hosts, so the business's own site itself is never a lookalike.
  const checked = checkUrl(source.url ?? "", await ownDomains(db, source.workspace_id));
  const reasons = checked.reasons.filter((reason) => reason !== "ipLiteral" && reason !== "port");
  const verdict = { ...checked, reasons, verdict: reasons.some((reason) => !["punycode", "shortener"].includes(reason)) ? "block" : "ok" };
  if (verdict.verdict === "block") {
    await db.rpc("record_security_event", {
      ws: source.workspace_id,
      what: "url_blocked",
      level: verdict.reasons.includes("knownBad") || verdict.reasons.includes("lookalike") ? "high" : "medium",
      action_name: "add_url",
      why: verdict.reasons[0]!,
      entity_kind: "source",
      entity: source.id,
      details: { url: verdict.url.slice(0, 300), reasons: verdict.reasons },
    });
    throw new PermanentJobError(`URL refused: ${verdict.reasons.join(", ")}`, "unsafeLink", "This address looks unsafe.", { reason: verdict.reasons[0]! });
  }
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
  // Instructions a visitor cannot see but a model reading the page might.
  const hidden = page.contentType === "text/plain" ? null : scoreInjection(hiddenText(text), { hidden: true });
  const read = page.contentType === "text/plain"
    ? { title: "", pages: [{ page: null, text }], imageUrl: null }
    : readHtml(text, page.url);

  // The page's preview image, if it has one. Not worth failing the page over.
  if (read.imageUrl) {
    try {
      const image = await safeFetch(read.imageUrl, { allowLocal, allowedTypes: PREVIEW_TYPES, maxBytes: limits.upload.imageBytes });
      const detected = await detectFileType(new Uint8Array(image.body));
      const size = imageDimensions(new Uint8Array(image.body));
      const fits =
        detected?.kind === "image" &&
        size !== null &&
        !exceedsImageLimits(size) &&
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
  const links = page.contentType === "text/plain" ? [] : pageLinks(text, page.url);
  return { pages: read.pages, title: read.title, links, hidden: hidden && isQuarantined(hidden) ? hidden.signals : [] };
}

export async function ingestExtract({ db, job, deadline }: JobContext) {
  const { source_id } = SourcePayload.parse(job.payload);
  const source = await loadSource(db, job.workspace_id, source_id);
  if (!source) return; // deleted meanwhile
  await setSource(db, source, { status: "processing", error: null, error_code: null, error_params: {} });

  const result = source.kind === "url" ? await extractUrl(db, source) : await extractFile(db, source);
  const saved = await saveChunks(db, source, result.pages, { deadline });
  const count = saved.count;
  const links = await checkLinks(db, source, result.links ?? []);
  const hiddenSignals = "hidden" in result ? result.hidden : [];
  if (saved.quarantined > 0 || hiddenSignals.length > 0) {
    await db.rpc("record_security_event", {
      ws: source.workspace_id,
      what: "injection_suspected",
      level: "high",
      action_name: "ingest",
      why: saved.quarantined > 0 ? "quarantined" : "hidden_instructions",
      entity_kind: "source",
      entity: source.id,
      details: { chunks: saved.quarantined, signals: [...new Set([...saved.signals, ...hiddenSignals])] },
    });
  }
  await setSource(db, source, {
    security: {
      checked_at: new Date().toISOString(),
      quarantined: saved.quarantined,
      signals: [...new Set([...saved.signals, ...hiddenSignals])],
      hidden_instructions: hiddenSignals.length > 0,
      links_blocked: links.blocked.slice(0, 20).map((verdict) => ({ url: verdict.url.slice(0, 300), reasons: verdict.reasons })),
      links_warned: links.warned.slice(0, 20).map((verdict) => ({ url: verdict.url.slice(0, 300), reasons: verdict.reasons })),
    },
  });

  await setSource(db, source, {
    title: source.title || result.title?.slice(0, 300) || source.title,
    page_count: "pageCount" in result && result.pageCount !== undefined ? result.pageCount : source.page_count,
    summary: "summary" in result ? (result.summary ?? source.summary) : source.summary,
    ...(source.kind === "url" && result.title ? { title: result.title.slice(0, 300) } : {}),
  });

  // A suggestion is a nicety: skipped when this run has no time left for it.
  if (optionalStepFits({ deadline })) await suggestRole(db, source, result.pages);
  await rereadBrandFor(db, source);

  if (count === 0) {
    await setSource(db, source, { status: "ready" });
    return;
  }
  await afterChunks(db, source);
}

/** The label the AI would give this upload, kept when it differs from the one chosen, for a person to apply. */
async function suggestRole(db: ServiceClient, source: Source, pages: Page[]) {
  try {
    const label = await suggestLabel(
      {
        workspaceId: source.workspace_id,
        name: fileName(source),
        kind: source.kind === "url" ? "web page" : (source.mime ?? "file").startsWith("image/") ? "image" : "document",
        text: pages.map((page) => page.text).join("\n").slice(0, 3000),
      },
      { db },
    );
    await db.from("sources").update({ suggested_role: label.role === source.role ? null : label.role }).eq("id", source.id);
  } catch (error) {
    // A suggestion is a nicety: the upload goes on without one.
    console.warn(`No label suggestion for ${source.id}: ${error instanceof Error ? error.message : error}`);
  }
}

/** A new logo or style reference changes the brand's look: the AI reads it again. */
async function rereadBrandFor(db: ServiceClient, source: Source) {
  const kit = await db.from("brand_kits").select("logo_source_id").eq("workspace_id", source.workspace_id).maybeSingle();
  if (kit.data?.logo_source_id !== source.id && source.role !== "style_reference") return;
  await db.rpc("enqueue_job", {
    ws: source.workspace_id,
    job: "analyze_brand",
    job_payload: {},
    key: `analyze_brand:${source.workspace_id}`,
  });
}
