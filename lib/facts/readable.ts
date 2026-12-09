/**
 * Telling text that was read badly from a file (broken Korean, replacement
 * characters) from text a person can read. Pure, so the campaign form can use
 * it in the browser and the fact extraction on the server.
 */

/** Conjoining jamo: after NFC they only remain where a syllable came apart. */
const CONJOINING = /[ᄀ-ᇿꥠ-꥿ힰ-퟿]/u;
/** A lone compatibility jamo (ㄱ, ㅁ, ㅏ...) stuck to the end of a syllable, as in "버ㅁ". */
const STUCK_JAMO = /[가-힣][ㄱ-ㆎ]/u;
/** Jamo people type on purpose after a word: laughing and crying (ㅋㅋ, ㅎㅎ, ㅠㅠ, ㅜㅜ). */
const TYPED_JAMO = /[ㅋㅎㅠㅜ]/u;
const HANGUL = /[가-힣ᄀ-ᇿㄱ-ㆎ]/u;

/** Characters that rarely belong in readable text: private-use glyphs and control characters. */
function isOdd(char: string): boolean {
  const code = char.codePointAt(0)!;
  return (
    (code >= 0xe000 && code <= 0xf8ff) ||
    (code < 0x20 && char !== "\t" && char !== "\n" && char !== "\r") ||
    (code >= 0x7f && code <= 0x9f) ||
    (code >= 0x1100 && code <= 0x11ff) ||
    (code >= 0x3131 && code <= 0x318e && !TYPED_JAMO.test(char))
  );
}

/**
 * Whether the text looks read badly: a replacement character (�), a Hangul
 * syllable that came apart into loose jamo ("버ᄆ 신상히마ᄃ"), or a high share
 * of characters that rarely belong in readable text.
 */
export function isGarbled(text: string): boolean {
  const normal = text.normalize("NFC");
  if (normal.includes("�")) return true;
  if (CONJOINING.test(normal)) return true;
  for (const match of normal.matchAll(new RegExp(STUCK_JAMO, "gu"))) {
    if (!TYPED_JAMO.test(match[0].slice(-1))) return true;
  }
  const chars = [...normal].filter((char) => !/\s/u.test(char));
  if (chars.length === 0) return false;
  const odd = chars.filter(isOdd).length;
  return odd >= 2 && odd / chars.length >= 0.15;
}

export function hasHangul(text: string): boolean {
  return HANGUL.test(text);
}

interface Readable {
  id: string;
  sourceId: string;
  subject: string;
  value: string;
  /** The kind of detail: a price, discount or date is judged on its own text only. */
  attribute?: string;
  /** A detail a person confirmed or corrected has been read by them: it stays. */
  state?: string;
}

/** Kinds whose value is a figure: "39,000원" reads fine even from a badly read file. */
const FIGURES = new Set(["price", "discount", "promo_start_date", "promo_end_date"]);

/**
 * The details nobody could read: those whose own text is broken, and, from a
 * file where Korean text came out broken, every other detail in Korean too.
 * Such a file was read with the wrong character map, so even its words that
 * look whole are often wrong ("네 며리 넉넉거 머기 이여").
 */
export function unreadableDetails<T extends Readable>(details: T[]): Set<string> {
  const broken = new Set<string>();
  const badSources = new Set<string>();
  for (const detail of details) {
    if (isGarbled(detail.subject) || isGarbled(detail.value)) {
      broken.add(detail.id);
      if (hasHangul(detail.subject) || hasHangul(detail.value)) badSources.add(detail.sourceId);
    }
  }
  for (const detail of details) {
    if (!badSources.has(detail.sourceId) || detail.state === "confirmed") continue;
    if (detail.attribute && FIGURES.has(detail.attribute)) continue;
    if (hasHangul(detail.subject) || hasHangul(detail.value)) broken.add(detail.id);
  }
  return broken;
}
