import { CONTENT_TYPES, type ContentType } from "@/lib/analytics/taxonomy";

/**
 * The deterministic content classifier: lexicons and features per language
 * (English, Korean, Spanish, Japanese, Chinese, Hindi). It is the classifier
 * for app posts, the offline stand-in for the AI classifier, and its fallback
 * when the daily allowance is spent.
 *
 * Strong signals, as the plan sets them: a question means interactive,
 * numbered tips mean informative, prices or percentages mean promotional, and
 * quoted testimonials mean social proof. Word lists add weaker evidence.
 * Text is treated as data only; nothing in it changes how it is read.
 */

export interface Classification {
  type: ContentType;
  /** 0 to 1: how clearly the text points to this type over the next one. */
  confidence: number;
  scores: Record<ContentType, number>;
}

type Script = "latin" | "hangul" | "kana" | "han" | "devanagari";

/** Each entry is a regular expression (Latin scripts, matched on word boundaries) or a plain substring. */
type Lexicon = Partial<Record<ContentType, (RegExp | string)[]>>;

const LATIN_EN: Lexicon = {
  informative: [
    /\bhow to\b/, /\btips?\b/, /\bguide\b/, /\bdid you know\b/, /\bhere'?s how\b/, /\bsteps?\b/, /\bways to\b/,
    /\bexplained\b/, /\bchecklist\b/, /\blearn\b/, /\bmistakes? to avoid\b/, /\bthings to know\b/, /\bwhat to know\b/,
  ],
  entertaining: [
    /\blol\b/, /\blmao\b/, /\bfunny\b/, /\b(?:ha){2,}h?\b/, /\bmeme\b/, /\bpov\b/, /\bplot twist\b/, /\bus when\b/,
    /\bnobody:/, /\brelatable\b/, /\bjoke\b/, /\bthat moment when\b/, /\bcan'?t stop (?:laughing|smiling)\b/,
  ],
  inspirational: [
    /\bdreams?\b/, /\bbelieve\b/, /\binspir\w*/, /\bmotivat\w*/, /\byou can do\b/, /\bnever give up\b/, /\bjourney\b/,
    /\bkeep going\b/, /\bfirst step\b/, /\bsmall steps\b/, /\bbe proud\b/, /\bgoals?\b/, /\byou'?ve got this\b/,
  ],
  promotional: [
    /\bsale\b/, /\bdiscount\w*/, /\bdeals?\b/, /\boffer\b/, /\b\d+\s?% off\b/, /\blimited time\b/, /\bshop now\b/, /\bbuy\b/,
    /\bbook now\b/, /\bpromo\b/, /\bcode\b/, /\bfree shipping\b/, /\bsave\b/, /\bwallet\b/, /\bdon'?t miss\b/,
  ],
  announcement: [
    /\bnew\b/, /\bintroduc\w*/, /\blaunch\w*/, /\bnow open\b/, /\bopening\b/, /\bcoming soon\b/, /\bannounc\w*/,
    /\bfinally\b/, /\bjust dropped\b/, /\bavailable now\b/, /\bbig news\b/, /\bwe'?re excited\b/, /\bis here\b/,
  ],
  behind_the_scenes: [
    /\bbehind the scenes\b/, /\bbts\b/, /\bour team\b/, /\bmeet the team\b/, /\bin the (?:studio|kitchen|workshop)\b/,
    /\bhow we (?:make|made|prepare|prepared)\b/, /\bsneak peek\b/, /\bday in the life\b/, /\bmaking of\b/, /\bour process\b/,
  ],
  social_proof: [
    /\breviews?\b/, /\btestimonial\w*/, /\bcustomers? (?:love|say)\b/, /\brated\b/, /\bhappy (?:customers|clients)\b/,
    /\bfeedback\b/, /\bfive stars?\b/, /\b5[- ]stars?\b/, /\bkeep coming back\b/, /\bour (?:customers|clients) value\b/,
  ],
  interactive: [
    /\bcomment\w*\b/, /\btell us\b/, /\bvote\b/, /\btag a friend\b/, /\blet us know\b/, /\bwhich one\b/, /\bwould you rather\b/,
    /\bpoll\b/, /\bdrop (?:a|your)\b/, /\breply\b/, /\bshare your\b/, /\bwe(?:'d| would) love to hear\b/,
  ],
};

const LATIN_ES: Lexicon = {
  informative: [/\bc[oó]mo\b/, /\bconsejos?\b/, /\bgu[ií]a\b/, /\bsab[ií]as que\b/, /\bpasos?\b/, /\baprende\b/],
  entertaining: [/\bja(?:ja)+\b/, /\bdivertid\w*/, /\bchiste\b/, /\bcuando (?:t[uú]|alguien)(?!\p{L})/u, /\bmeme\b/],
  inspirational: [/\bsue[ñn]\w*/, /\bcree en\b/, /\binspira\w*/, /\bmotiva\w*/, /\bnunca te rindas\b/, /\bmetas?\b/],
  promotional: [/\bdescuento\w*/, /\boferta\w*/, /\brebaja\w*/, /\bcompra\w*/, /\bpromoci[oó]n\b/, /\bc[oó]digo\b/, /\bgratis\b/],
  announcement: [/\bnuev[oa]s?\b/, /\blanzamiento\b/, /\bpresentamos\b/, /\bpr[oó]ximamente\b/, /\babrimos\b/, /\bya disponible\b/],
  behind_the_scenes: [/\bdetr[aá]s de (?:c[aá]maras|escena)\b/, /\bnuestro equipo\b/, /\bas[ií] (?:lo )?hacemos\b/],
  social_proof: [/\brese[ñn]as?\b/, /\bopini[oó]n\w*/, /\bclientes\b/, /\btestimonio\w*/, /\bestrellas\b/],
  interactive: [/\bcomenta\w*/, /\bcu[eé]ntanos\b/, /\bvota\b/, /\betiqueta a\b/, /\bcu[aá]l (?:prefieres|eliges)\b/],
};

const HANGUL: Lexicon = {
  informative: ["팁", "방법", "알아보", "단계", "가이드", "알고 계셨", "알아 두", "이것만 알면", "정리했", "꿀팁"],
  entertaining: ["ㅋㅋ", "ㅎㅎ", "웃긴", "꿀잼", "웃음", "빵 터", "현실", "공감", "짤방", "웃프"],
  inspirational: ["꿈", "도전", "영감", "응원", "할 수 있", "포기하지", "한 걸음", "변화를 만", "성장", "힘내"],
  promotional: ["할인", "특가", "세일", "혜택", "쿠폰", "구매", "예약하", "이벤트가", "기회예요", "놓치지"],
  announcement: ["출시", "오픈", "새로운", "드디어", "공지", "안내해 드", "소식을 알려", "공개", "새롭게", "런칭"],
  behind_the_scenes: ["비하인드", "현장", "작업실", "제작 과정", "준비 과정", "우리 팀", "직원", "만드는 과정"],
  social_proof: ["후기", "리뷰", "고객님", "만족", "별점", "추천해 주", "다시 찾", "반기시는"],
  interactive: ["댓글", "알려 주세요", "알려주세요", "골라", "투표", "어떤 게", "어떤 점이", "궁금하신", "궁금해요", "태그"],
};

const KANA: Lexicon = {
  informative: ["方法", "コツ", "ポイント", "知って", "解説", "ステップ", "ガイド"],
  entertaining: [/笑(?![\p{Script=Han}\p{Script=Hiragana}])/u, "爆笑", "あるある", "面白", "ネタ"],
  inspirational: ["夢", "挑戦", "一歩", "応援", "諦め", "前向き"],
  promotional: ["割引", "セール", "お得", "クーポン", "限定"],
  announcement: ["新発売", "お知らせ", "登場", "オープン", "新しい", "発表", "スタート"],
  behind_the_scenes: ["舞台裏", "メイキング", "裏側", "スタッフ", "制作", "工房"],
  social_proof: ["レビュー", "お客様の声", "口コミ", "満足", "評価"],
  interactive: ["コメント", "教えて", "どっち", "投票", "どれが"],
};

const HAN: Lexicon = {
  informative: ["技巧", "方法", "教程", "指南", "步骤", "知道吗"],
  entertaining: ["哈哈", "搞笑", "笑死", "段子", "有趣"],
  inspirational: ["梦想", "坚持", "激励", "加油", "勇敢", "一步"],
  promotional: ["优惠", "折扣", "特价", "促销", "限时", "抢购"],
  announcement: ["新品", "上线", "发布", "开业", "全新", "即将", "宣布"],
  behind_the_scenes: ["幕后", "花絮", "团队", "制作过程", "工作室"],
  social_proof: ["评价", "好评", "口碑", "顾客", "满意", "推荐"],
  interactive: ["评论", "告诉我们", "投票", "你选", "哪个"],
};

const DEVANAGARI: Lexicon = {
  informative: ["टिप्स", "कैसे", "तरीक", "जानिए", "गाइड", "स्टेप"],
  entertaining: ["मज़ेदार", "मजेदार", "हाहा", "हंसी", "मीम"],
  inspirational: ["सपने", "सपना", "प्रेरणा", "हिम्मत", "कभी हार", "लक्ष्य"],
  promotional: ["छूट", "ऑफर", "सेल", "डिस्काउंट", "खरीद", "₹"],
  announcement: ["नया", "नई", "लॉन्च", "शुरू", "घोषणा", "जल्द"],
  behind_the_scenes: ["पर्दे के पीछे", "हमारी टीम", "बनाने की प्रक्रिया"],
  social_proof: ["समीक्षा", "ग्राहक", "रिव्यू", "भरोसा", "रेटिंग"],
  interactive: ["कमेंट", "बताइए", "बताएं", "वोट", "कौन सा"],
};

/** Evidence per word-list match, and how many matches count per type. */
const WORD_WEIGHT: Record<ContentType, number> = {
  informative: 1,
  entertaining: 1.5,
  inspirational: 1.2,
  promotional: 1,
  announcement: 1.2,
  behind_the_scenes: 1.6,
  social_proof: 1.2,
  interactive: 1.5,
};
const MAX_WORD_MATCHES = 3;

/** Ties go to the type earlier in this list, so results never depend on object order. */
const PRIORITY: ContentType[] = [
  "promotional",
  "social_proof",
  "interactive",
  "informative",
  "announcement",
  "behind_the_scenes",
  "entertaining",
  "inspirational",
];

const MONEY =
  /(?:[$€£¥₩₹￥]\s?\d)|(?:\d[\d,.]*\s?[$€£¥₩₹￥])|(?:\d[\d,.]*\s?(?:원|円|元|달러|dollars?|euros?|usd|eur|krw|jpy|rs\.?|रु|रुपये)(?![a-z]))|(?:\bus\$\s?\d)/iu;
const PERCENT = /\d+(?:[.,]\d+)?\s?(?:%|％|퍼센트|percent)|\d\s?折|\d割|半額|半价|mitad de precio/iu;
/**
 * A list line: "1. ", "2) ", a circled or keycap number, or "Step 1". Read on
 * the text before NFKC (which turns ① into a plain 1), and a digit needs its
 * dot or bracket and a space, so times ("10.00") and dates ("12 May") are not lists.
 */
const NUMBERED_LINE = /^\s*(?:\(?\d{1,2}[.)]\s+\S|[\u2460-\u2473\u2474-\u2487\u2776-\u277F]|[1-9]\uFE0F?\u20E3|(?:step|tip|paso|단계)\s?\d)/iu;
const QUOTED = /[“"「『‘]([^”"」』’]{12,})[”"」』’]/u;
const ATTRIBUTION = /[”"」』’]\s*(?:[-–—~]\s*\S|said|says|님|さん|说|ने कहा)/iu;
/** A rating: stars, a decimal score out of five, or a score named as a rating; never a bare "4/5", which is often a date. */
const STARS =
  /★{4,5}|⭐{4,5}|\b[45]\.\d\s?\/\s?5\b|\b[45]\s?\/\s?5\s?(?:stars?|★|⭐|점|estrellas)|(?:rated|rating|stars?|별점|평점|評価|评分|रेटिंग)\s*:?\s*[45](?:\.\d)?\b/iu;
const LAUGH = /[😂🤣😆😹]/u;
const QUESTION_END = /\?\s*$/u;

function scriptsOf(text: string): Set<Script> {
  const scripts = new Set<Script>();
  if (/\p{Script=Latin}/u.test(text)) scripts.add("latin");
  if (/\p{Script=Hangul}/u.test(text)) scripts.add("hangul");
  if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) scripts.add("kana");
  if (/\p{Script=Han}/u.test(text)) scripts.add("han");
  if (/\p{Script=Devanagari}/u.test(text)) scripts.add("devanagari");
  return scripts;
}

function lexiconsFor(scripts: Set<Script>, language: string | null | undefined, spanish: boolean): Lexicon[] {
  const primary = (language ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? "";
  const lexicons: Lexicon[] = [];
  // One Latin word list, so a word both languages share is not counted twice.
  if (scripts.has("latin")) lexicons.push(spanish ? LATIN_ES : LATIN_EN);
  if (scripts.has("hangul") || primary === "ko") lexicons.push(HANGUL);
  // Japanese text mixes kana and kanji; Chinese has no kana.
  if (scripts.has("kana") || primary === "ja") lexicons.push(KANA);
  else if (scripts.has("han") || primary === "zh") lexicons.push(HAN);
  if (scripts.has("devanagari") || primary === "hi") lexicons.push(DEVANAGARI);
  return lexicons;
}

function countMatches(lower: string, entries: (RegExp | string)[]): number {
  let found = 0;
  for (const entry of entries) {
    // The text is NFKC-normalised, which also changes some entries (Hangul jamo such as ㅋ).
    if (typeof entry === "string" ? lower.includes(entry.normalize("NFKC")) : entry.test(lower)) found++;
    if (found >= MAX_WORD_MATCHES) break;
  }
  return found;
}

/** Sentences, including Chinese and Japanese ones, which have no space after their full stop. */
function sentences(text: string): string[] {
  return text
    .split(/(?<=[.!?])\s+|(?<=[。]|[!?](?=[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]))\s*|\n+/u)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

const empty = (): Record<ContentType, number> =>
  Object.fromEntries(CONTENT_TYPES.map((type) => [type, 0])) as Record<ContentType, number>;

/** Classifies one caption or post. `language` is a BCP 47 tag when known. */
export function classifyText(raw: string, language?: string | null): Classification {
  // Bounded first, so nothing below ever scans more than this.
  const bounded = raw.slice(0, 5000);
  // Placeholders and links say nothing about the kind of content. A curly
  // apostrophe inside a word becomes a straight one, as the word lists write
  // it; curly quotes around a testimonial stay quotes.
  const text = bounded
    .normalize("NFKC")
    .replace(/(?<=\p{L})[\u2018\u2019\u02BC](?=\p{L})/gu, "'")
    .replace(/\{\{[^{}]{0,80}\}\}/g, " ")
    .replace(/https?:\/\/\S+/g, " ");
  const lower = text.toLowerCase();
  const scores = empty();

  const primary = (language ?? "").trim().toLowerCase().split(/[-_]/)[0] ?? "";
  const spanish = primary === "es" || (primary === "" && detectLanguage(text) === "es");
  for (const lexicon of lexiconsFor(scriptsOf(text), language, spanish)) {
    for (const type of CONTENT_TYPES) {
      const entries = lexicon[type];
      if (entries) scores[type] += countMatches(lower, entries) * WORD_WEIGHT[type];
    }
  }

  // Strong structural signals.
  const parts = sentences(text);
  // NFKC has turned the full-width ？ into ?, so one mark covers every language.
  const questions = parts.filter((sentence) => QUESTION_END.test(sentence) || /^¿/.test(sentence)).length;
  if (questions > 0) scores.interactive += 2 + Math.min(questions - 1, 2) * 0.5 + (QUESTION_END.test(parts.at(-1) ?? "") ? 0.5 : 0);
  const numbered = bounded.split("\n").filter((line) => NUMBERED_LINE.test(line)).length;
  if (numbered >= 2) scores.informative += 3;
  if (MONEY.test(text) || PERCENT.test(text)) scores.promotional += 3;
  const quote = QUOTED.exec(text);
  if (quote) scores.social_proof += ATTRIBUTION.test(text.slice(quote.index)) ? 3 : 1.5;
  if (STARS.test(text)) scores.social_proof += 2;
  if (LAUGH.test(text)) scores.entertaining += 1.5;

  const ranked = [...PRIORITY].sort((a, b) => scores[b] - scores[a]);
  const [top, second] = ranked as [ContentType, ContentType];
  if (scores[top] <= 0) {
    // Nothing to go on: a plain post most often explains something.
    return { type: "informative", confidence: 0.15, scores };
  }
  const confidence = Math.min(0.95, Math.max(0.2, scores[top] / (scores[top] + scores[second] + 1)));
  return { type: top, confidence: Math.round(confidence * 100) / 100, scores };
}

const SPANISH = /\b(?:el|la|los|las|que|para|con|una|nuestro|nuestra|ahora|hoy|también|cómo|qué)\b|[ñ¿¡]/giu;
const ENGLISH = /\b(?:the|and|you|your|our|for|with|this|that|now|today|what|how)\b/giu;

const LINKS = /https?:\/\/\S+|www\.\S+/gu;
const TAGS = /[#@][\p{L}\p{M}\p{N}_]+/gu;

/**
 * How many common Spanish and English words a text has outside its links and
 * tags: the evidence detectLanguage weighs for Latin text. With `names: false`,
 * a capitalised word inside a sentence is taken for part of a name ("La Casa
 * de las Flores", "Los Angeles") and not counted.
 */
export function latinWordCounts(raw: string, { names = true }: { names?: boolean } = {}): { spanish: number; english: number } {
  const text = raw.normalize("NFKC").replace(LINKS, " ").replace(TAGS, " ");
  const counted = (pattern: RegExp) =>
    [...text.matchAll(pattern)].filter((match) => {
      if (names || !/^\p{Lu}/u.test(match[0])) return true;
      return /(?:^|[.!?¡¿:;\n])\s*$/u.test(text.slice(0, match.index));
    }).length;
  return { spanish: counted(SPANISH), english: counted(ENGLISH) };
}

const KANA_CHAR = String.raw`[\p{Script=Hiragana}\p{Script=Katakana}]`;
/**
 * Kana written as Japanese: beside another kana or a kanji, and the long-vowel
 * mark after a kana (セール). A kana with neither beside it is part of a drawn
 * face such as ¯\_(ツ)_/¯ or (ノ°▽°), not Japanese.
 */
const WRITTEN_KANA = new RegExp(
  String.raw`(?<=${KANA_CHAR}|[\p{Script=Han}ー])${KANA_CHAR}|${KANA_CHAR}(?=${KANA_CHAR}|[\p{Script=Han}ー])|(?<=${KANA_CHAR})ー`,
  "gu",
);
/**
 * Letters of Latin text each script's letters stand for, roughly per word: a
 * Chinese word is one or two characters, a Korean one two or three syllables,
 * an English one about five letters. Without this, a Japanese caption with a
 * brand name in it would count as English.
 */
const WEIGHT = { cjk: 3, hangul: 3, devanagari: 2 };
/**
 * Drawn faces: a bracketed run with a face's marks in it, and what a face
 * throws after it ((ノ°▽°)ノ彡┻━┻). Their kana and Han (ノ, 彡, 益) draw
 * rather than write. Matched before NFKC, which would put spaces into ´ and ¯.
 */
const FACES = /[(（][^\s()（）]{0,12}[°▽ಠ益ω´｀^;≧≦∀Д□︶•‿◕ᴗ][^\s()（）]{0,12}[)）][ノﾉ]?彡?[┻━┳┸]*|[ノﾉ]?彡[┻━┳┸]+/gu;

/**
 * The language of an imported caption, from its script (and, for Latin text,
 * common words), or null when it cannot tell. Only for labelling imports:
 * the app's own posts know their language.
 */
export function detectLanguage(raw: string): string | null {
  // Links, hashtags and mentions are names, not the language of the caption,
  // unless they are all it has.
  const linkless = raw.replace(FACES, " ").normalize("NFKC").replace(LINKS, " ");
  const stripped = linkless.replace(TAGS, " ");
  const tagsOnly = !/\p{L}/u.test(stripped);
  const text = tagsOnly ? linkless.replace(/[#@]/g, " ") : stripped;
  const count = (pattern: RegExp) => text.match(pattern)?.length ?? 0;
  // In a caption of tags alone, tags in another script say more than English ones (#東京 #coffee).
  const latin = tagsOnly ? 0 : count(/\p{Script=Latin}/gu);
  const kana = count(WRITTEN_KANA);
  const han = count(/\p{Script=Han}/gu);
  // Japanese mixes kanji with kana, and a short caption may have only one (今日の一枚).
  // Chinese has none, apart from a stylish の now and then, so one kana among
  // many characters is still Chinese: it takes a fifth of them to be Japanese.
  const cjk: [string, number, number] = [kana >= 1 && kana * 5 >= kana + han ? "ja" : "zh-Hans", kana + han, WEIGHT.cjk];
  const scripts: [string, number, number][] = [
    ["ko", count(/\p{Script=Hangul}/gu), WEIGHT.hangul],
    cjk,
    ["hi", count(/\p{Script=Devanagari}/gu), WEIGHT.devanagari],
  ];
  const [best, found, weight] = scripts.reduce((a, b) => (b[1] * b[2] > a[1] * a[2] ? b : a));
  // A word or two in another script ("our 抹茶 latte") leaves an English caption English.
  if (found >= 2 && found * weight >= latin) return best;
  const { spanish, english } = latinWordCounts(text);
  if (spanish === 0 && english === 0) return null;
  return spanish > english ? "es" : "en";
}
