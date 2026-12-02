import { createHash } from "node:crypto";
import type {
  DocumentReading,
  ExtractedFact,
  ImageDescription,
  StyleProfile,
} from "@/lib/ai/schemas";

/**
 * Offline stand-ins for the AI tasks, used when AI_MOCK=1. They are rule-based
 * and deterministic, so tests can assert exact results and nothing touches the
 * network.
 */

const MONTHS: Record<string, number> = {
  january: 1, february: 2, march: 3, april: 4, may: 5, june: 6, july: 7,
  august: 8, september: 9, october: 10, november: 11, december: 12,
  jan: 1, feb: 2, mar: 3, apr: 4, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12,
};

const iso = (y: number, m: number, d: number) =>
  `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

function validDate(y: number, m: number, d: number): string | null {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d
    ? iso(y, m, d)
    : null;
}

interface Found {
  index: number;
  text: string;
  date: string;
}

function findDates(text: string): Found[] {
  const found: Found[] = [];
  const add = (index: number, raw: string, date: string | null) => {
    if (date) found.push({ index, text: raw, date });
  };
  for (const m of text.matchAll(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g)) {
    add(m.index, m[0], validDate(+m[1]!, +m[2]!, +m[3]!));
  }
  for (const m of text.matchAll(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/g)) {
    add(m.index, m[0], validDate(+m[1]!, +m[2]!, +m[3]!));
  }
  for (const m of text.matchAll(/\b([A-Za-z]{3,9})\.?\s+(\d{1,2}),?\s+(\d{4})\b/g)) {
    const month = MONTHS[m[1]!.toLowerCase()];
    if (month) add(m.index, m[0], validDate(+m[3]!, month, +m[2]!));
  }
  for (const m of text.matchAll(/\b(\d{1,2})\s+([A-Za-z]{3,9})\.?\s+(\d{4})\b/g)) {
    const month = MONTHS[m[2]!.toLowerCase()];
    if (month) add(m.index, m[0], validDate(+m[3]!, month, +m[1]!));
  }
  return found.sort((a, b) => a.index - b.index);
}

const CURRENCY_SYMBOLS: Record<string, string> = { "₩": "KRW", $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY" };

function findPrices(text: string): { index: number; text: string; amount: number; currency: string }[] {
  const out: { index: number; text: string; amount: number; currency: string }[] = [];
  const amount = (raw: string) => Number(raw.replace(/,/g, ""));
  for (const m of text.matchAll(/([₩$€£¥])\s?(\d[\d,]*(?:\.\d+)?)/g)) {
    out.push({ index: m.index, text: m[0], amount: amount(m[2]!), currency: CURRENCY_SYMBOLS[m[1]!]! });
  }
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(원|KRW|USD|EUR)(?![A-Za-z])/g)) {
    out.push({
      index: m.index,
      text: m[0],
      amount: amount(m[1]!),
      currency: m[2] === "원" ? "KRW" : m[2]!,
    });
  }
  return out.filter((p) => Number.isFinite(p.amount)).sort((a, b) => a.index - b.index);
}

/** The words just before a match, as a best-effort subject. */
function subjectBefore(text: string, index: number): string {
  const line = text.slice(0, index).split(/[\n.!?。]/).at(-1) ?? "";
  const words = line
    .replace(/[:\-–—|]+\s*$/, "")
    .trim()
    .split(/\s+/)
    .slice(-5)
    .join(" ");
  return words || "Offer";
}

export function mockExtractFacts(chunks: { ordinal: number; content: string }[]): ExtractedFact[] {
  const facts: ExtractedFact[] = [];
  for (const { ordinal, content } of chunks) {
    const base = { chunkOrdinal: ordinal, valueNumber: null, currency: null, valueDate: null };

    for (const price of findPrices(content)) {
      facts.push({
        ...base,
        subject: subjectBefore(content, price.index),
        attribute: "price",
        valueText: price.text.trim(),
        valueNumber: price.amount,
        currency: price.currency,
        confidence: 0.9,
      });
    }
    for (const m of content.matchAll(/(\d{1,2}(?:\.\d+)?)\s?%\s*(?:off|discount|할인)?/gi)) {
      facts.push({
        ...base,
        subject: subjectBefore(content, m.index),
        attribute: "discount",
        valueText: m[0].trim(),
        valueNumber: Number(m[1]),
        confidence: 0.85,
      });
    }
    for (const date of findDates(content)) {
      const context = content.slice(Math.max(0, date.index - 40), date.index).toLowerCase();
      const attribute = /(until|ends?|through|expires?|까지|마감|종료)/.test(
        context + content.slice(date.index + date.text.length, date.index + date.text.length + 12),
      )
        ? "promo_end_date"
        : /(from|starts?|begins?|부터|시작)/.test(context)
          ? "promo_start_date"
          : "other";
      facts.push({
        ...base,
        subject: subjectBefore(content, date.index),
        attribute,
        valueText: date.text,
        valueDate: date.date,
        confidence: 0.8,
      });
    }
    for (const m of content.matchAll(/[\w.+-]+@[\w-]+\.[\w.-]+|\+?\d[\d -]{7,}\d/g)) {
      facts.push({ ...base, subject: "Contact", attribute: "contact", valueText: m[0], confidence: 0.9 });
    }
  }
  return facts.slice(0, 60);
}

export function mockDescribeImage(name: string, width?: number, height?: number): ImageDescription {
  const size = width && height ? ` (${width}×${height})` : "";
  return { description: `Image ${name}${size}.`, visibleText: "" };
}

export function mockReadDocument(name: string): DocumentReading {
  return {
    title: name,
    summary: `Contents of ${name}, read without a model in mock mode.`,
    pages: [{ page: 1, text: `This is the mock transcript of ${name}.` }],
  };
}

export function mockStyleProfile(texts: string[]): StyleProfile {
  const all = texts.join(" ");
  const exclamations = (all.match(/!/g) ?? []).length;
  const formal = /\b(we are pleased|kindly|regards)\b|습니다/.test(all);
  return {
    tone: {
      voice: formal ? "Measured and courteous" : "Friendly and direct",
      formality: formal ? "formal" : exclamations > 3 ? "casual" : "neutral",
      traits: exclamations > 3 ? ["energetic"] : ["clear"],
      avoid: [],
    },
    visual: { palette: [], imagery: "", layout: "" },
  };
}

/** A unit vector derived from the text, so equal texts embed identically. */
export function mockEmbedding(text: string, dimensions: number): number[] {
  const values: number[] = [];
  let counter = 0;
  while (values.length < dimensions) {
    const digest = createHash("sha256").update(`${counter++}:${text}`).digest();
    for (let i = 0; i + 1 < digest.length && values.length < dimensions; i += 2) {
      values.push(digest.readInt16BE(i) / 32768);
    }
  }
  const norm = Math.hypot(...values) || 1;
  return values.map((v) => v / norm);
}
