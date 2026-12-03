import { Unzip, UnzipInflate, type UnzipFile } from "fflate";

/**
 * Checks a .docx or .pptx before anything parses it. Office files are zip
 * archives, which makes them a carrier for macros, embedded programs, remote
 * templates and zip bombs. Every entry is inflated here with a running count,
 * so sizes the archive declares (which can lie) are never trusted.
 */

export type OfficeThreat =
  | "macros"
  | "embeddedObject"
  | "activeX"
  | "remoteTemplate"
  | "zipBomb"
  | "tooManyEntries"
  | "unreadable";

export type OfficeCheck =
  | { ok: true; links: string[] }
  | { ok: false; threat: OfficeThreat; detail: string };

export const OFFICE_LIMITS = {
  entries: 2_000,
  /** Everything inflated, together. */
  totalBytes: 100 * 1024 * 1024,
  /** Inflated over compressed, per entry, once an entry passes 1 MB. */
  ratio: 100,
  ratioFloorBytes: 1024 * 1024,
  /** XML parts read for relationships and content types. */
  xmlBytes: 2 * 1024 * 1024,
} as const;

class Refused extends Error {
  constructor(
    readonly threat: OfficeThreat,
    readonly detail: string,
  ) {
    super(detail);
  }
}

/** Relationship types that make Word or PowerPoint fetch or run something from elsewhere. */
const DANGEROUS_EXTERNAL = /\/(attachedTemplate|oleObject|subDocument|frame|package)$/i;
const HYPERLINK = /\/hyperlink$/i;

function partThreat(name: string): OfficeThreat | null {
  const lower = name.toLowerCase();
  if (/(^|\/)vbaproject\.bin$/.test(lower) || /(^|\/)vbadata\.xml$/.test(lower)) return "macros";
  if (/(^|\/)activex\//.test(lower)) return "activeX";
  if (/(^|\/)embeddings\/.*\.(bin|exe|dll|js|vbs|bat|cmd|ps1|scr|jar|msi)$/.test(lower) || /oleobject\d*\.bin$/.test(lower)) {
    return "embeddedObject";
  }
  return null;
}

function attribute(tag: string, name: string): string | null {
  const match = new RegExp(`\\b${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, "i").exec(tag);
  return match ? (match[2] ?? match[3] ?? "") : null;
}

/** XML entities and character references (&#97; and &#x61;), so "attachedTempl&#97;te" reads as what Word sees. */
function decodeXml(value: string): string {
  return value
    .replace(/&#x([0-9a-f]{1,6});/gi, (_, hex: string) => String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)))
    .replace(/&#(\d{1,7});/g, (_, digits: string) => String.fromCodePoint(Math.min(Number(digits), 0x10ffff)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

/**
 * An XML part as text in whatever encoding it declares by its first bytes:
 * UTF-16 (either order, with or without a byte-order mark) or UTF-8. Office
 * reads all of them, so the checks must too.
 */
function decodePart(bytes: Uint8Array): string {
  const [a, b] = [bytes[0], bytes[1]];
  if ((a === 0xff && b === 0xfe) || (a === 0x3c && b === 0x00)) return new TextDecoder("utf-16le").decode(bytes);
  if ((a === 0xfe && b === 0xff) || (a === 0x00 && b === 0x3c)) return new TextDecoder("utf-16be").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

/** Inflates every entry with a running count; returns the small XML parts it needs. */
function readArchive(bytes: Uint8Array): Map<string, string> {
  const xml = new Map<string, string>();
  let entries = 0;
  let total = 0;
  // fflate catches what its callbacks throw and reports it as a stream error,
  // so the first refusal is kept here and wins over that error.
  let refusal: Refused | null = null;
  const refuse = (threat: OfficeThreat, detail: string): never => {
    refusal ??= new Refused(threat, detail);
    throw refusal;
  };
  const unzip = new Unzip();
  unzip.register(UnzipInflate);
  unzip.onfile = (file: UnzipFile) => {
    entries += 1;
    if (entries > OFFICE_LIMITS.entries) refuse("tooManyEntries", `more than ${OFFICE_LIMITS.entries} parts`);
    const threat = partThreat(file.name);
    if (threat) refuse(threat, file.name);
    if (file.compression !== 0 && file.compression !== 8) refuse("unreadable", `${file.name} uses compression method ${file.compression}`);
    const wanted = /\.rels$/i.test(file.name) || file.name === "[Content_Types].xml";
    const chunks: Uint8Array[] = [];
    let inflated = 0;
    file.ondata = (error, data, final) => {
      if (error) refuse("unreadable", error.message);
      inflated += data.length;
      total += data.length;
      if (total > OFFICE_LIMITS.totalBytes) refuse("zipBomb", "inflates past the size limit");
      const packed = file.size ?? 0;
      if (packed > 0 && inflated > OFFICE_LIMITS.ratioFloorBytes && inflated > packed * OFFICE_LIMITS.ratio) {
        refuse("zipBomb", `${file.name} inflates more than ${OFFICE_LIMITS.ratio} times`);
      }
      if (wanted) {
        if (inflated > OFFICE_LIMITS.xmlBytes) refuse("zipBomb", `${file.name} is too large`);
        chunks.push(data);
        if (final) xml.set(file.name, decodePart(concat(chunks)));
      }
    };
    file.start();
  };
  try {
    unzip.push(bytes, true);
  } catch (error) {
    throw refusal ?? error;
  }
  if (refusal) throw refusal;
  return xml;
}

function concat(chunks: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

export function inspectOffice(bytes: Uint8Array): OfficeCheck {
  let xml: Map<string, string>;
  try {
    xml = readArchive(bytes);
  } catch (error) {
    if (error instanceof Refused) return { ok: false, threat: error.threat, detail: error.detail };
    return { ok: false, threat: "unreadable", detail: error instanceof Error ? error.message : String(error) };
  }

  const raw = xml.get("[Content_Types].xml");
  if (raw === undefined) return { ok: false, threat: "unreadable", detail: "not an Office document" };
  const types = decodeXml(raw);
  if (/macroEnabled|vbaProject|ms-office\.vbaProject/i.test(types)) return { ok: false, threat: "macros", detail: "[Content_Types].xml" };
  if (/activeX/i.test(types)) return { ok: false, threat: "activeX", detail: "[Content_Types].xml" };

  const links: string[] = [];
  for (const [name, content] of xml) {
    if (!name.endsWith(".rels")) continue;
    for (const tag of content.match(/<Relationship\b[^>]*>/gi) ?? []) {
      const type = decodeXml(attribute(tag, "Type") ?? "").trim();
      const target = decodeXml(attribute(tag, "Target") ?? "").trim();
      const external = decodeXml(attribute(tag, "TargetMode") ?? "").trim().toLowerCase() === "external";
      if (/vbaProject$/i.test(type)) return { ok: false, threat: "macros", detail: name };
      if (/\/(control|activeXControl)$/i.test(type)) return { ok: false, threat: "activeX", detail: name };
      if (/\/oleObject$/i.test(type) && !external) return { ok: false, threat: "embeddedObject", detail: name };
      if (!external) continue;
      if (DANGEROUS_EXTERNAL.test(type)) return { ok: false, threat: "remoteTemplate", detail: `${name}: ${target.slice(0, 200)}` };
      if (HYPERLINK.test(type) && target) links.push(target);
    }
  }
  return { ok: true, links: [...new Set(links)].slice(0, 200) };
}
