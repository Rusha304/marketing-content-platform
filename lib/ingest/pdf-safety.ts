import { Inflate } from "fflate";

/**
 * Checks a PDF before anything parses it. PDFs can carry JavaScript, launch
 * programs, embed other files, submit forms or pull in rich media. Those
 * features have no place in a brochure, so their presence refuses the file.
 * Names are decoded (`/J#61vaScript` is `/JavaScript`), and compressed object
 * streams, where such keys can hide, are inflated with a size limit and read
 * too.
 */

export type PdfThreat = "javascript" | "launch" | "embeddedFile" | "richMedia" | "xfa" | "submitForm" | "polyglot" | "tooComplex";

export type PdfCheck = { ok: true; links: string[] } | { ok: false; threat: PdfThreat; detail: string };

export const PDF_LIMITS = {
  /** Everything inflated from object streams, together. */
  inflatedBytes: 64 * 1024 * 1024,
  objectStreams: 5_000,
} as const;

const BANNED: [RegExp, PdfThreat][] = [
  [/\/(JavaScript|JS)\b/, "javascript"],
  [/\/(Launch|ImportData)\b/, "launch"],
  [/\/(EmbeddedFiles?|FileAttachment)\b/, "embeddedFile"],
  [/\/(RichMedia\w*|Movie|Sound|Rendition)\b/, "richMedia"],
  [/\/XFA\b/, "xfa"],
  [/\/(SubmitForm|ResetForm)\b/, "submitForm"],
];

class Refused extends Error {
  constructor(
    readonly threat: PdfThreat,
    readonly detail: string,
  ) {
    super(detail);
  }
}

/** PDF names may spell any byte as #xx. */
function decodeNames(text: string): string {
  return text.replace(/\/[^\s/<>[\]()%{}]+/g, (name) => name.replace(/#([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16))));
}

function scan(text: string, where: string) {
  const decoded = decodeNames(text);
  for (const [pattern, threat] of BANNED) {
    const match = pattern.exec(decoded);
    if (match) throw new Refused(threat, `${match[0]} in ${where}`);
  }
}

function latin1(bytes: Uint8Array): string {
  let out = "";
  for (let at = 0; at < bytes.length; at += 0x8000) out += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return out;
}

/** Inflates one stream, counting toward the shared limit; null when it is not valid deflate data. */
function inflate(data: Uint8Array, budget: { left: number }): Uint8Array | null {
  const chunks: Uint8Array[] = [];
  let failed = false;
  const stream = new Inflate((chunk) => {
    budget.left -= chunk.length;
    if (budget.left < 0) throw new Refused("tooComplex", "object streams inflate past the size limit");
    chunks.push(chunk);
  });
  try {
    // Skip the two-byte zlib header that FlateDecode streams carry.
    const body = data[0] === 0x78 ? data.subarray(2) : data;
    stream.push(body, true);
  } catch (error) {
    if (error instanceof Refused) throw error;
    failed = true;
  }
  if (failed) return null;
  const out = new Uint8Array(chunks.reduce((sum, chunk) => sum + chunk.length, 0));
  let at = 0;
  for (const chunk of chunks) {
    out.set(chunk, at);
    at += chunk.length;
  }
  return out;
}

/** Link targets written as literal (…) or hex <…> strings. */
function linksIn(text: string): string[] {
  const literal = [...text.matchAll(/\/URI\s*\(([^)]{1,2048})\)/g)].map((match) => (match[1] ?? "").replace(/\\(.)/g, "$1"));
  const hex = [...text.matchAll(/\/URI\s*<([0-9A-Fa-f\s]{2,4096})>/g)].map((match) => {
    const digits = (match[1] ?? "").replace(/\s+/g, "");
    let out = "";
    for (let at = 0; at + 1 < digits.length; at += 2) out += String.fromCharCode(parseInt(digits.slice(at, at + 2), 16));
    return out;
  });
  return [...literal, ...hex];
}

/** The filter names on a stream's dictionary, in order: "/Filter /FlateDecode" or "/Filter [/A /B]". */
function filtersOf(dictionary: string): string[] {
  const match = /\/Filter\s*(\[[^\]]*\]|\/[^\s/<>[\]()]+)/.exec(dictionary);
  if (!match) return [];
  return [...(match[1] ?? "").matchAll(/\/([^\s/<>[\]()]+)/g)].map((name) => name[1] ?? "");
}

export function inspectPdf(bytes: Uint8Array): PdfCheck {
  const text = latin1(bytes);
  const links: string[] = [];
  try {
    // A PDF that is also a zip (or carries one at its end) is a disguise.
    const tail = text.slice(-65_557);
    if (tail.includes("PK\u0005\u0006") || text.startsWith("PK\u0003\u0004")) throw new Refused("polyglot", "zip archive inside the PDF");

    scan(text, "the file");
    links.push(...linksIn(text));

    // Object streams pack many objects into one compressed stream, where the
    // keys above could hide. Each stream's dictionary is everything since its
    // "obj" keyword, so nested dictionaries do not matter. One the scan cannot
    // decode completely is refused rather than trusted.
    const budget = { left: PDF_LIMITS.inflatedBytes };
    let count = 0;
    for (const match of text.matchAll(/stream\r?\n/g)) {
      const at = match.index ?? 0;
      if (text.slice(Math.max(0, at - 3), at) === "end") continue;
      const object = text.lastIndexOf(" obj", at);
      if (object < 0) continue;
      const dictionary = decodeNames(text.slice(object, at));
      if (!/\/Type\s*\/ObjStm\b/.test(dictionary)) continue;
      count += 1;
      if (count > PDF_LIMITS.objectStreams) throw new Refused("tooComplex", "too many object streams");
      const startOfData = at + match[0].length;
      const end = text.indexOf("endstream", startOfData);
      if (end < 0) throw new Refused("tooComplex", "an object stream never ends");
      const filters = filtersOf(dictionary);
      let decoded: Uint8Array | null;
      if (filters.length === 0) decoded = bytes.subarray(startOfData, end);
      else if (filters.length === 1 && filters[0] === "FlateDecode" && !/\/Predictor\s*[2-9]/.test(dictionary)) decoded = inflate(bytes.subarray(startOfData, end), budget);
      else throw new Refused("tooComplex", `an object stream encoded with ${filters.join(", ") || "a predictor"}`);
      if (!decoded) throw new Refused("tooComplex", "an object stream that does not decode");
      const inner = latin1(decoded);
      scan(inner, "a compressed object stream");
      links.push(...linksIn(inner));
    }
  } catch (error) {
    if (error instanceof Refused) return { ok: false, threat: error.threat, detail: error.detail };
    throw error;
  }
  return { ok: true, links: [...new Set(links)].slice(0, 200) };
}

/** The EICAR anti-virus test string, which scanners treat as malware wherever it appears. */
// Assembled from pieces so this source file never carries the whole signature itself.
const EICAR = ["X5O!P%@AP[4\\PZX54(P^)7CC)7}$", "EICAR-STANDARD-", "ANTIVIRUS-TEST-FILE!$H+H*"].join("");

export function containsEicar(bytes: Uint8Array): boolean {
  if (bytes.length < EICAR.length) return false;
  return latin1(bytes.subarray(0, Math.min(bytes.length, 64 * 1024 * 1024))).includes(EICAR);
}
