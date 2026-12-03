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
 * The language the offline writer writes a BCP 47 tag in natively, by its
 * primary language, or null when it has no words for it. Chinese is written
 * in simplified characters, so a traditional-script tag (zh-Hant, zh-TW,
 * zh-HK) is null too. The hooks in lib/ai/content-types.ts use the same rule,
 * so a post never opens in one script and goes on in another.
 */
export function nativeLanguage(language: string): string | null {
  const [primary = "", ...rest] = language.trim().toLowerCase().split(/[-_]/);
  if (primary === "zh" && rest.some((part) => ["hant", "tw", "hk", "mo"].includes(part))) return null;
  return Object.hasOwn(BY_LANGUAGE, primary) ? primary : null;
}

/**
 * The words for a BCP 47 tag. A tag with no native language (traditional
 * Chinese, or any language the offline writer has no words for) gets English
 * text rather than the wrong script, with amounts and dates still formatted
 * for the tag.
 */
export function wordsFor(language: string): Words {
  const native = nativeLanguage(language);
  return native ? BY_LANGUAGE[native]! : EN;
}

/** The languages the offline writer writes natively. */
export const NATIVE_LANGUAGES = Object.keys(BY_LANGUAGE);
