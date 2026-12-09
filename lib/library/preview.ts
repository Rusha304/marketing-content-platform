/**
 * How a library file is shown on its own page, and what its links do. Pure, so
 * it is unit tested and shared by the page, the file routes and the queries.
 */

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export type PreviewKind = "pdf" | "image" | "video" | "text" | "none";

/**
 * What the file's page shows: the PDF's pages, the picture, the video, or for
 * PowerPoint and Word the text that was read from it.
 */
export function previewKind(mime: string | null | undefined): PreviewKind {
  switch (mime) {
    case "application/pdf":
      return "pdf";
    case "image/png":
    case "image/jpeg":
    case "image/webp":
      return "image";
    case "video/mp4":
    case "video/quicktime":
      return "video";
    case PPTX:
    case DOCX:
      return "text";
    default:
      return "none";
  }
}

/** Whether the extracted text is a deck's, so its pages are slides. */
export const isSlides = (mime: string | null | undefined) => mime === PPTX;

/** Shown by the browser in a tab of its own; anything else (Word, PowerPoint, QuickTime) is downloaded. */
const SHOWN_IN_TAB = new Set(["application/pdf", "image/png", "image/jpeg", "image/webp", "video/mp4"]);

export function opensInTab(mime: string | null | undefined): boolean {
  return mime != null && SHOWN_IN_TAB.has(mime);
}

/** The file's bytes passed the safety checks: ready, or read and waiting for an AI model. */
export function passedChecks(status: string | null | undefined): boolean {
  return status === "ready" || status === "needs_model";
}

/**
 * Whether the uploaded file itself can be opened. Only once its bytes have
 * passed the safety checks; a blocked file fails, and its bytes are deleted.
 */
export function canOpenFile(source: { kind: string; status: string }): boolean {
  return source.kind === "file" && passedChecks(source.status);
}

/** A link asks for the file to be saved, not shown: `?download=1`. */
export function wantsDownload(params: URLSearchParams): boolean {
  return params.get("download") === "1";
}

const EXTENSIONS: Record<string, string[]> = {
  "application/pdf": ["pdf"],
  [PPTX]: ["pptx"],
  [DOCX]: ["docx"],
  "image/png": ["png"],
  "image/jpeg": ["jpg", "jpeg"],
  "image/webp": ["webp"],
  "video/mp4": ["mp4"],
  "video/quicktime": ["mov"],
};

/** The last part of a storage path: the stored file's own name. */
export const baseName = (path: string) => path.split("/").at(-1) ?? "";

function clean(name: string | null | undefined): string {
  return (
    (name ?? "")
      // Control characters, and the separators a saved name cannot hold.
      .replace(/[\u0000-\u001f\u007f]/g, "")
      .replace(/[\\/]/g, "-")
      // Trailing dots and spaces, which some systems drop or refuse.
      .replace(/[.\s]+$/, "")
      .trim()
  );
}

/**
 * The name a download is saved under: the file's original name, with its
 * extension put back when the name lost it (a name cut at 300 characters).
 */
export function downloadName(title: string | null | undefined, mime: string | null | undefined, fallback = "file"): string {
  const name = clean(title) || clean(fallback) || "file";
  const extensions = mime ? EXTENSIONS[mime] : undefined;
  if (!extensions) return name;
  const lower = name.toLowerCase();
  return extensions.some((extension) => lower.endsWith(`.${extension}`)) ? name : `${name}.${extensions[0]}`;
}

/**
 * The name a link to an uploaded file saves it under, or null when the
 * browser shows the file instead.
 */
export function savedName({
  mime,
  title,
  storagePath,
  download,
}: {
  mime: string | null;
  title: string | null;
  storagePath: string;
  download: boolean;
}): string | null {
  if (!download && opensInTab(mime)) return null;
  return downloadName(title, mime, baseName(storagePath));
}

/**
 * A signed storage link that saves the file under `name`. Added here rather
 * than through createSignedUrl's `download` option, which encodes the name
 * twice: Korean names, "&", "#" and "+" came out as percent codes.
 */
export function withDownload(signedUrl: string, name: string): string {
  return `${signedUrl}${signedUrl.includes("?") ? "&" : "?"}download=${encodeURIComponent(name)}`;
}

/**
 * The name an image or video from the library is saved under. The uploaded
 * file keeps its own name; a picture taken from it (a video's frame) is named
 * after it ("Spring promo-frame-0.webp").
 */
export function assetDownloadName({
  bucket,
  storagePath,
  mime,
  sourceTitle,
}: {
  bucket: string;
  storagePath: string;
  mime: string | null;
  sourceTitle: string | null;
}): string {
  const own = baseName(storagePath);
  if (bucket === "sources") return downloadName(sourceTitle, mime, own);
  const stem = clean(sourceTitle).replace(/\.[a-z0-9]{1,5}$/i, "");
  return downloadName(stem ? `${stem}-${own}` : own, mime, own);
}

export interface TextChunk {
  page: number | null;
  content: string;
}

export interface TextSection {
  /** The page or slide the text is on; null for files without pages (Word). */
  page: number | null;
  text: string;
}

/** The most text read from a file that its page shows, in chunks. */
export const PREVIEW_CHUNKS = 60;

/** Overlaps are short (about 100 tokens), so only this much of each side is compared. */
const OVERLAP_WINDOW = 2000;

const isSpace = (char: string | undefined) => char === undefined || /\s/.test(char);
/** Where the chunker may cut with no space: right after a sentence's end ("$3." | "50", "다。" | "봄"). */
const endsSentence = (char: string | undefined) => char !== undefined && /[.!?。！？]/u.test(char);

/**
 * How many leading characters of `next` repeat the end of `previous`, counting
 * only whole runs of text (whitespace or an end on both sides), so a word that
 * merely starts the same is never cut.
 */
export function overlapLength(previous: string, next: string): number {
  const head = next.slice(0, OVERLAP_WINDOW);
  const tail = previous.slice(-OVERLAP_WINDOW);
  // Prefix function of head + separator + tail: its last value is the longest
  // prefix of `head` that is also a suffix of `tail`; shorter ones follow the chain.
  const text = `${head}\u0000${tail}`;
  const prefix = new Array<number>(text.length).fill(0);
  for (let i = 1; i < text.length; i++) {
    let k = prefix[i - 1] ?? 0;
    while (k > 0 && text[i] !== text[k]) k = prefix[k - 1] ?? 0;
    if (text[i] === text[k]) k += 1;
    prefix[i] = k;
  }
  let length = prefix[text.length - 1] ?? 0;
  while (length > 0) {
    const endsWhole = isSpace(next[length]) || endsSentence(next[length - 1]);
    const before = previous[previous.length - length - 1];
    const startsWhole = length === previous.length || isSpace(before) || endsSentence(before);
    if (endsWhole && startsWhole) return length;
    length = prefix[length - 1] ?? 0;
  }
  return 0;
}

/**
 * The text read from a file, put back together from its chunks. Chunks on one
 * page overlap by a sentence or two, so the repeat is dropped; each page or
 * slide becomes one section.
 */
export function stitchChunks(chunks: TextChunk[]): TextSection[] {
  const sections: TextSection[] = [];
  for (const chunk of chunks) {
    const content = chunk.content.trim();
    if (!content) continue;
    const last = sections.at(-1);
    if (!last || last.page !== chunk.page) {
      sections.push({ page: chunk.page, text: content });
      continue;
    }
    const overlap = overlapLength(last.text, content);
    const rest = content.slice(overlap);
    if (overlap > 0) last.text += rest.trimEnd();
    else last.text += `\n${content}`;
  }
  return sections;
}

/**
 * When a storage link runs out (its token's `exp`, in milliseconds), or null
 * when it cannot be read: such a link is treated as fresh.
 */
export function linkExpiry(url: string): number | null {
  try {
    const token = new URL(url).searchParams.get("token");
    const payload = token?.split(".")[1];
    if (!payload) return null;
    const json: unknown = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    const exp = json && typeof json === "object" && "exp" in json ? (json as { exp: unknown }).exp : null;
    return typeof exp === "number" ? exp * 1000 : null;
  } catch {
    return null;
  }
}
