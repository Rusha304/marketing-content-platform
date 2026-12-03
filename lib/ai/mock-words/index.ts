import { EN } from "@/lib/ai/mock-words/en";
import { ES } from "@/lib/ai/mock-words/es";
import { HI } from "@/lib/ai/mock-words/hi";
import { JA } from "@/lib/ai/mock-words/ja";
import { KO } from "@/lib/ai/mock-words/ko";
import type { Words } from "@/lib/ai/mock-words/types";
import { ZH } from "@/lib/ai/mock-words/zh";

export type { Style, Words } from "@/lib/ai/mock-words/types";

const BY_LANGUAGE: Record<string, Words> = { en: EN, ko: KO, es: ES, ja: JA, zh: ZH, hi: HI };

/**
 * The words for a BCP 47 tag, by its primary language. Chinese is written in
 * simplified characters, so a traditional-script tag (zh-Hant, zh-TW, zh-HK)
 * gets English text rather than the wrong script; so does any language the
 * offline writer has no words for, with amounts and dates still formatted
 * for the tag.
 */
export function wordsFor(language: string): Words {
  const [primary = "", ...rest] = language.trim().toLowerCase().split(/[-_]/);
  if (primary === "zh" && rest.some((part) => ["hant", "tw", "hk", "mo"].includes(part))) return EN;
  return BY_LANGUAGE[primary] ?? EN;
}

/** The languages the offline writer writes natively. */
export const NATIVE_LANGUAGES = Object.keys(BY_LANGUAGE);
