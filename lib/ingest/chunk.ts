import { limits } from "@/lib/config";

export interface Page {
  /** From 1, or null for sources without pages. */
  page: number | null;
  text: string;
}

export interface Chunk {
  ordinal: number;
  page: number | null;
  content: string;
  tokenEstimate: number;
}

const CJK = /[ᄀ-ᇿ぀-ヿ㄰-㆏㐀-鿿가-힯豈-﫿]/g;

/**
 * A rough token count without a tokenizer: about four characters per token for
 * Latin text, and about one token per character for Korean, Japanese and
 * Chinese, which tokenizers split much more finely.
 */
export function estimateTokens(text: string): number {
  const cjk = text.match(CJK)?.length ?? 0;
  const rest = text.length - cjk;
  return Math.ceil(cjk + rest / 4);
}

export function normalizeText(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t\f\v ]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Sentences and paragraph breaks, kept with their trailing whitespace. */
function pieces(text: string): string[] {
  return text.match(/[^.!?。！？\n]+(?:[.!?。！？]+|\n+|$)\s*/g) ?? [text];
}

/** Splits one over-long piece at word boundaries, or anywhere if it has none. */
function split(piece: string, maxTokens: number): string[] {
  if (estimateTokens(piece) <= maxTokens) return [piece];
  const parts: string[] = [];
  let current = "";
  for (const word of piece.split(/(?<=\s)/)) {
    if (estimateTokens(word) > maxTokens) {
      if (current) parts.push(current);
      current = "";
      const step = Math.max(1, Math.floor(word.length * (maxTokens / estimateTokens(word))));
      for (let i = 0; i < word.length; i += step) parts.push(word.slice(i, i + step));
      continue;
    }
    if (current && estimateTokens(current + word) > maxTokens) {
      parts.push(current);
      current = "";
    }
    current += word;
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * Chunks of about `targetTokens`, overlapping by about `overlapTokens`. A chunk
 * never spans two pages, so every chunk keeps an exact page number.
 */
export interface ChunkOptions {
  targetTokens?: number;
  overlapTokens?: number;
  maxChunks?: number;
}

export function chunkPages(pages: Page[], options: ChunkOptions = {}): Chunk[] {
  const {
    targetTokens = limits.chunk.targetTokens,
    overlapTokens = limits.chunk.overlapTokens,
    maxChunks = limits.ingest.maxChunks,
  } = options;
  const chunks: Chunk[] = [];

  for (const { page, text } of pages) {
    const units = pieces(normalizeText(text)).flatMap((piece) => split(piece, targetTokens));
    let current: string[] = [];
    let tokens = 0;
    // Units added since the last chunk; the carried overlap alone is not new.
    let fresh = 0;

    const flush = () => {
      const content = current.join("").trim();
      if (content) {
        chunks.push({ ordinal: chunks.length, page, content, tokenEstimate: estimateTokens(content) });
      }
      // Carry the tail of this chunk into the next one.
      const carry: string[] = [];
      let carried = 0;
      for (let i = current.length - 1; i >= 0; i--) {
        const unit = current[i] ?? "";
        const size = estimateTokens(unit);
        if (carried + size > overlapTokens) break;
        carry.unshift(unit);
        carried += size;
      }
      current = carry;
      tokens = carried;
      fresh = 0;
    };

    for (const unit of units) {
      const size = estimateTokens(unit);
      if (tokens + size > targetTokens && tokens > 0) flush();
      current.push(unit);
      tokens += size;
      fresh += 1;
    }
    const content = current.join("").trim();
    if (fresh > 0 && content) {
      chunks.push({ ordinal: chunks.length, page, content, tokenEstimate: estimateTokens(content) });
    }
    if (chunks.length >= maxChunks) break;
  }

  return chunks.slice(0, maxChunks).map((chunk, ordinal) => ({ ...chunk, ordinal }));
}
