import { createHash } from "node:crypto";
import type {
  DocumentReading,
  ExtractedFact,
  ImageDescription,
  StyleProfile,
} from "@/lib/ai/schemas";
import { sourceReading } from "@/lib/facts/crosscheck";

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

const MONTHS_ES: Record<string, number> = {
  enero: 1, febrero: 2, marzo: 3, abril: 4, mayo: 5, junio: 6, julio: 7, agosto: 8, septiembre: 9, setiembre: 9,
  octubre: 10, noviembre: 11, diciembre: 12,
};
// Hindi months as Intl writes them, and the common other spellings.
const MONTHS_HI: Record<string, number> = {
  जनवरी: 1, फ़रवरी: 2, फरवरी: 2, मार्च: 3, अप्रैल: 4, मई: 5, जून: 6, जुलाई: 7, अगस्त: 8, सितंबर: 9, सितम्बर: 9,
  अक्टूबर: 10, अक्तूबर: 10, नवंबर: 11, नवम्बर: 11, दिसंबर: 12, दिसम्बर: 12,
};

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
  // 31 de marzo de 2027
  for (const m of text.matchAll(/(\d{1,2})\s+de\s+([A-Za-zé]+)\s+(?:de|del)\s+(\d{4})/gi)) {
    const month = MONTHS_ES[m[2]!.toLowerCase()];
    if (month) add(m.index, m[0], validDate(+m[3]!, month, +m[1]!));
  }
  // 2027年3月31日, 2027年3月31号
  for (const m of text.matchAll(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/g)) {
    add(m.index, m[0], validDate(+m[1]!, +m[2]!, +m[3]!));
  }
  // 31 मार्च 2027
  for (const m of text.matchAll(/(\d{1,2})\s+([\u0900-\u097F]+)\s+(\d{4})/g)) {
    const month = MONTHS_HI[m[2]!];
    if (month) add(m.index, m[0], validDate(+m[3]!, month, +m[1]!));
  }
  return found.sort((a, b) => a.index - b.index);
}

const CURRENCY_SYMBOLS: Record<string, string> = { "₩": "KRW", $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY", "₹": "INR" };
const CURRENCY_WORDS: Record<string, string> = { 원: "KRW", 円: "JPY", 元: "CNY", रुपये: "INR", रुपए: "INR" };

function findPrices(text: string, spanish: boolean): { index: number; text: string; amount: number; currency: string }[] {
  const out: { index: number; text: string; amount: number; currency: string }[] = [];
  const amount = (raw: string) => Number(raw.replace(/,/g, ""));
  const decimalComma = (raw: string) => Number(raw.replace(/\./g, "").replace(",", "."));
  for (const m of text.matchAll(/([₩$€£¥₹])\s?(\d[\d,]*(?:\.\d+)?)/g)) {
    out.push({ index: m.index, text: m[0], amount: amount(m[2]!), currency: CURRENCY_SYMBOLS[m[1]!]! });
  }
  // A code after the number. A comma before one or two digits (39,99 USD) is always a decimal comma;
  // a dot between thousands (39.000 KRW) only in Spanish text, as the checks read it: elsewhere
  // 1.500 USD is a dollar and a half.
  for (const m of text.matchAll(/(?<![\d.,])(\d(?:[\d,.]*\d)?)\s?(원|KRW|USD|EUR)(?![A-Za-z])/g)) {
    const written = m[1]!;
    const comma = /^(?:\d+|\d{1,3}(?:\.\d{3})+),\d{1,2}$/.test(written) || (spanish && /^\d{1,3}(?:\.\d{3})+$/.test(written));
    out.push({
      index: m.index,
      text: m[0],
      amount: comma ? decimalComma(written) : amount(written),
      currency: m[2] === "원" ? "KRW" : m[2]!,
    });
  }
  // Spanish, with the euro after the number: 25 €, 1.299,99 €.
  for (const m of text.matchAll(/(?<![\d.,])(\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+(?:,\d{1,2})?)\s?€/g)) {
    out.push({ index: m.index, text: m[0], amount: Number(m[1]!.replace(/\./g, "").replace(",", ".")), currency: "EUR" });
  }
  // Yen, yuan and rupees written after the number: 1,299円, 1,299元, 1,299 रुपये; and रु 499 before it.
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(円|元|रुपये|रुपए)/g)) {
    out.push({ index: m.index, text: m[0], amount: amount(m[1]!), currency: CURRENCY_WORDS[m[2]!]! });
  }
  for (const m of text.matchAll(/रु\.?\s?(\d[\d,]*(?:\.\d+)?)/g)) {
    out.push({ index: m.index, text: m[0], amount: amount(m[1]!), currency: "INR" });
  }
  return out.filter((p) => Number.isFinite(p.amount)).sort((a, b) => a.index - b.index);
}

/** The words just before a match, as a best-effort subject. */
function subjectBefore(text: string, index: number): string {
  const line = text.slice(0, index).split(/[\n.!?。！？।]/).at(-1) ?? "";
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

    for (const price of findPrices(content, sourceReading(content).language === "es")) {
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
    // 20%, 12.5%, and 12,5 % as Spanish writes it.
    for (const m of content.matchAll(/(?<![\d.,])(\d{1,2}(?:[.,]\d+)?)\s?%\s*(?:off|discount|할인)?/gi)) {
      facts.push({
        ...base,
        subject: subjectBefore(content, m.index),
        attribute: "discount",
        valueText: m[0].trim(),
        valueNumber: Number(m[1]!.replace(",", ".")),
        confidence: 0.85,
      });
    }
    // 8折 is 20% off, 2割引 is 20% off: the value is what comes off.
    for (const m of content.matchAll(/(?<![\d.])(\d(?:\.\d)?)\s?折/g)) {
      facts.push({ ...base, subject: subjectBefore(content, m.index), attribute: "discount", valueText: m[0], valueNumber: Math.round((10 - Number(m[1])) * 100) / 10, confidence: 0.85 });
    }
    // Only with 引 or オフ: お客様の8割 is 80% of customers, not a discount.
    for (const m of content.matchAll(/(?<![\d.])(\d)\s?割(?:引き?|オフ)/g)) {
      facts.push({ ...base, subject: subjectBefore(content, m.index), attribute: "discount", valueText: m[0], valueNumber: Number(m[1]) * 10, confidence: 0.85 });
    }
    for (const date of findDates(content)) {
      const context = content.slice(Math.max(0, date.index - 40), date.index).toLowerCase();
      const after = content.slice(date.index + date.text.length, date.index + date.text.length + 12);
      // Korean, Japanese, Chinese and Hindi mark a date after it (4月1日から, 3월 31일까지, 31 मार्च तक);
      // the word right after the date decides, so 4月1日から4月30日まで starts on the 1st.
      const startsAfter = /^\s?(부터|から|より|起|से)/.test(after);
      const endsAfter = /^\s?(까지|마감|종료|まで|迄|截止|为止|止|तक)/.test(after);
      const attribute =
        !startsAfter && (endsAfter || /(until|ends?|through|expires?|마감|종료|hasta|termina|截止)/i.test(context))
          ? "promo_end_date"
          : startsAfter || /(from|starts?|begins?|시작|desde)/i.test(context)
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
  // Offline, the file name is the only clue to what an image is.
  const role = /logo|wordmark|emblem/i.test(name)
    ? "logo"
    : /product|bottle|jar|pack|box|tube|serum|cream/i.test(name)
      ? "product"
      : /team|staff|people|person|portrait|customer/i.test(name)
        ? "people"
        : "scene";
  return { description: `Image ${name}${size}.`, visibleText: "", role, focus: { x: 0.5, y: 0.45 }, colors: null, quality: "good" };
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
