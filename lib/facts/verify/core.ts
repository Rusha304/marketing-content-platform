/**
 * The language-neutral part of the claim check (see index.ts): what a claim
 * is, how text is read as it looks, links, phone numbers and dates written in
 * digits, and the helpers every language's patterns build on. Words and
 * forms that belong to one language live in en.ts, ko.ts and the others.
 */
import type { FactValue } from "@/lib/campaigns/model";

export type ClaimKind = "url" | "percent" | "amount" | "date" | "phone" | "number";

export interface CopyField {
  /** "graphic" is text someone typed into the post's graphic. */
  field: "headline" | "caption" | "cta" | "slide" | "hashtag" | "link" | "graphic";
  text: string;
}

export interface Known {
  /** The facts the post cites. Only these back a claim. */
  facts: FactValue[];
  /** Values a person supplied: the campaign's target link, key message and name, and values typed in to resolve flags. */
  texts: string[];
}

export interface FoundClaim {
  kind: ClaimKind;
  text: string;
  field: CopyField["field"];
  start: number;
  end: number;
}

/** What a claim says, read from its text. */
export type Detail =
  // `key` is null for a link nothing may back: one that does not parse, names a user ("example.com@evil.com"),
  // or goes somewhere other than it reads ("example.com∕@evil.com"). `host` is null for an email address,
  // which must appear as written. `scheme` is null when none is written.
  | { kind: "url"; key: string | null; host: string | null; scheme: string | null }
  | { kind: "percent"; value: number }
  // `currencies` is null when the text names none; "$" could be one of several dollars.
  | { kind: "amount"; value: number; currencies: readonly string[] | null }
  // `weekday` (0 is Sunday) is the one written beside the date: "(수)", "Wed,".
  | { kind: "date"; year: number | null; month: number; day: number; weekday: number | null }
  // Weekdays with no date beside them: "ends Friday", "금요일까지", "Mon–Fri". Reported as a date.
  | { kind: "weekday"; days: number[] }
  // Months with no day: "ends in March", "1~3월". Reported as a date.
  | { kind: "month"; months: number[] }
  // A day of the month with no month: "until the 31st", "31일까지". Reported as a date.
  | { kind: "day"; day: number }
  | { kind: "phone"; digits: string; international: boolean }
  | { kind: "number"; value: number }
  // A {{...}} token that is not a known placeholder. Nothing backs it; `as` is the kind its name suggests.
  | { kind: "token"; as: ClaimKind }
  // Text under direction controls, which shows in another order than it reads. Nothing backs it.
  | { kind: "reordered"; as: ClaimKind }
  // A number written in words the check cannot read ("पैंतालीस प्रतिशत" spelled another way). Nothing backs it.
  | { kind: "unread"; as: ClaimKind };

export type Claim = Detail & { text: string; start: number; end: number };

export function reportedKind(detail: Detail): ClaimKind {
  switch (detail.kind) {
    case "weekday":
    case "month":
    case "day":
      return "date";
    case "token":
    case "reordered":
    case "unread":
      return detail.as;
    default:
      return detail.kind;
  }
}


// ---------------------------------------------------------------- patterns

/** A number as written: "39", "39.99", "39,000", "1,234.5", and in Indian grouping "1,29,999.50". */
export const NUM = String.raw`\d{1,2}(?:,\d{2})+,\d{3}(?:\.\d+)?|\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;

/** Not inside a number ("1,25", "3.5"). A dot or comma alone may come before one: "Wait...25%". */
export const NUMBER_START = String.raw`(?<!\d)(?<!\d[.,])`;

/** "10k", "$1.5M", "3 million". Lower-case "m" is left out: it is usually minutes or metres. */
export const SCALE = String.raw`\s?(?:[Tt]housand|[Mm]illion|[Bb]illion|mil)(?![A-Za-z])|(?:bn|[kKMB])(?![A-Za-z])`;
export const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, mil: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

export const DOLLARS = ["USD", "CAD", "AUD", "NZD", "HKD", "SGD", "TWD", "MXN"];

/** Symbols Intl.NumberFormat writes in English and Korean copy. */
export const SYMBOLS: Record<string, readonly string[]> = {
  "US$": ["USD"],
  "CA$": ["CAD"],
  "C$": ["CAD"],
  "AU$": ["AUD"],
  "A$": ["AUD"],
  "NZ$": ["NZD"],
  "HK$": ["HKD"],
  "S$": ["SGD"],
  "NT$": ["TWD"],
  "MX$": ["MXN"],
  "R$": ["BRL"],
  "JP¥": ["JPY"],
  "CN¥": ["CNY"],
  "$": DOLLARS,
  "¥": ["JPY", "CNY"],
  "€": ["EUR"],
  "£": ["GBP"],
  "₩": ["KRW"],
  "₹": ["INR"],
  "₨": ["INR", "PKR", "LKR", "NPR"],
  "฿": ["THB"],
  "₫": ["VND"],
};
export const SYMBOL = Object.keys(SYMBOLS)
  .sort((a, b) => b.length - a.length)
  .map((symbol) => symbol.replace(/[$]/g, "\\$"))
  .join("|");

/** A fixed list, not any three capitals: "TOP 10" and "ALL 3" are not money. */
export const CODES = ["USD", "KRW", "EUR", "GBP", "JPY", "CNY", "CAD", "AUD", "NZD", "HKD", "SGD", "CHF", "INR", "TWD", "THB", "VND", "MXN", "BRL"];
// In lower case too ("39 usd"), next to a number.
export const CODE = CODES.map((code) => `${code}|${code.toLowerCase()}`).join("|");

export const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Longest first, so "US$" wins over "$".
export const alternatives = (words: string[]) => [...words].sort((a, b) => b.length - a.length).map(escape).join("|");

export const ORDINAL = String.raw`(?:(?:st|nd|rd|th)(?![a-z]))?`;
export const YEAR_AFTER = String.raw`(?:,?\s+((?:19|20|21)\d{2})(?!\d))?`;

/**
 * Where a hashtag's words meet: "#FiftyPercentOff" is read as "Fifty Percent Off".
 * U+1680 is a space no copy uses; weekday and month names next to one are not
 * read, so "#FridayFeeling" stays a hashtag.
 */
export const HASHTAG_BREAK = "\u1680";

// ---------------------------------------------------------------- links

// URL characters, ASCII only so a Korean particle after a link ("example.com에서")
// is not read as part of it. A link never ends on punctuation that closes a sentence.
export const URL_CHAR = String.raw`[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]`;
export const URL_END = String.raw`[A-Za-z0-9\-_~/#=&%+]`;
export const URL_REST = String.raw`(?:${URL_CHAR}*${URL_END})?`;

/** Where a run of text ends: a space, the end, or what an earlier pass already read. */
const BOUNDARY = String.raw`(?=[\s]|$)`;
// What may follow a link with no space: a possessive, a particle in another script
// ("example.com에서"), then closing punctuation (the danda too) or emoji.
const AFTER_LINK = String.raw`(?:['’]s)?(?:(?![A-Za-z])[\p{L}\p{M}])*[.,!?;:…)\]}"'’”»」』〉》】、।॥\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]*`;
// Anything else glued on (a lookalike slash, an "@", another host) may be read as part of the link
// by a browser, so the whole run is the claim and is parsed as one link.
export const LINK_END = String.raw`(?:(?=${AFTER_LINK}${BOUNDARY})|[^\s]+)`;

// Domain labels. Hangul, Han and Kana make a label of their own, so a domain right
// after a Korean word ("홈페이지example.com") starts where the Latin letters do.
const CJK = String.raw`[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]`;
const CJK_LABEL_CHAR = String.raw`[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー0-9]`;
const OTHER_LABEL_CHAR = String.raw`(?:(?!${CJK})[\p{L}\p{M}\p{N}])`;
// A CJK label holds at least one CJK character, so a label of digits ("1.0.1.0…") can be
// read only one way: with digits in both kinds, each such label doubled the ways to try.
const CJK_LABEL = String.raw`(?:[0-9]+-+)*[0-9]*${CJK}${CJK_LABEL_CHAR}*(?:-+${CJK_LABEL_CHAR}+)*`;
export const LABEL = String.raw`(?:${CJK_LABEL}|${OTHER_LABEL_CHAR}+(?:-+${OTHER_LABEL_CHAR}+)*)`;
// Not part of an email ("@") or the rest of a dotted name ("Mr.Smith"), but after a slash,
// a dash or dots ("w/evil.com", "//evil.com", "-evil.com", "Wait...evil.com") a domain starts.
export const DOMAIN_START = String.raw`(?<!@)(?<![\p{L}\p{M}\p{N}]\.)(?:(?<![\p{L}\p{M}\p{N}])|(?<=${CJK})(?!${CJK})|(?<!${CJK})(?=${CJK}))`;

/** Every country code top-level domain. */
const COUNTRY_TLDS =
  "ac ad ae af ag ai al am ao aq ar as at au aw ax az ba bb bd be bf bg bh bi bj bm bn bo br bs bt bv bw by bz " +
  "ca cc cd cf cg ch ci ck cl cm cn co cr cu cv cw cx cy cz de dj dk dm do dz ec ee eg er es et eu fi fj fk fm fo fr " +
  "ga gb gd ge gf gg gh gi gl gm gn gp gq gr gs gt gu gw gy hk hm hn hr ht hu id ie il im in io iq ir is it je jm jo jp " +
  "ke kg kh ki km kn kp kr kw ky kz la lb lc li lk lr ls lt lu lv ly ma mc md me mg mh mk ml mm mn mo mp mq mr ms mt mu " +
  "mv mw mx my mz na nc ne nf ng ni nl no np nr nu nz om pa pe pf pg ph pk pl pm pn pr ps pt pw py qa re ro rs ru rw " +
  "sa sb sc sd se sg sh si sj sk sl sm sn so sr ss st su sv sx sy sz tc td tf tg th tj tk tl tm tn to tr tt tv tw tz " +
  "ua ug uk us uy uz va vc ve vg vi vn vu wf ws ye yt za zm zw";
/** Generic top-level domains a business is likely to use. */
const GENERIC_TLDS =
  "com net org edu gov mil int info biz name pro mobi asia tel travel jobs aero coop museum cat post " +
  "app dev page site online website web space store shop shopping market mall sale deals coupons discount promo gift gifts " +
  "tech xyz top club blog cafe salon studio art design agency media fitness coffee beauty health healthcare clinic dental " +
  "dentist doctor care hospital tours holiday events live life today world global city town news email cloud digital " +
  "solutions services company business center group network systems software academy school education training coach " +
  "consulting marketing photography photo photos pics gallery video film music audio games fun social community church " +
  "restaurant bar pub pizza kitchen menu recipes wine beer bio organic farm garden florist fashion clothing shoes jewelry " +
  "boutique style luxury gold watch tattoo hair makeup skin spa yoga fit run bike golf tennis surf ski football soccer " +
  "auto car cars taxi rent rentals realty estate properties house homes apartments land link click help support guide " +
  "tips how wiki guru ninja rocks plus zone works work tools supply equipment repair cleaning plumbing construction " +
  "builders contractors money finance financial bank insure insurance legal law lawyer attorney tax accountant capital " +
  "fund investments vet pet pets dog kids baby family love dating wedding date career careers one new now you best win " +
  "vip ltd llc inc gmbh team tickets show theater dance band hotel hotels vacations flights cruises party eco green " +
  "energy solar vision glass seoul tokyo london paris berlin nyc boston miami vegas";
const TLDS = new Set(`${COUNTRY_TLDS} ${GENERIC_TLDS}`.split(" "));
/** Endings that are still a link when capitalised ("Example.Com"); "Spring.Sale" and "Hi.It's" are not. */
const TITLE_TLDS = new Set("com net org edu gov info biz xyz kr jp cn ru uk".split(" "));
/** Abbreviations a full stop may join to the next word: "Mr.Smith", "Dr.Love", "Co.Ltd". */
const ABBREVIATIONS = new Set(
  "mr mrs ms mx dr st mt ft jr sr no vol prof co inc ltd corp dept est approx fig vs etc al ca cf ed gen rev sgt capt lt col univ bros ph".split(" "),
);
/** Top-level domains in other scripts. */
const IDN_TLDS =
  "한국 닷컴 닷넷 삼성 中国 中國 香港 台湾 台灣 新加坡 澳门 澳門 公司 网络 網絡 网址 网店 商城 商店 在线 中文网 世界 企业 信息 集团 购物 游戏 " +
  "手机 餐厅 健康 时尚 みんな コム ストア クラウド ポイント 書籍 рф рус москва онлайн сайт орг ком дети укр бел срб мкд қаз мон бг " +
  "ελ ευ ไทย भारत भारतम् বাংলা ভারত ලංකා இந்தியா சிங்கப்பூர் السعودية مصر امارات قطر الاردن المغرب الجزائر تونس سورية عمان " +
  "ایران پاکستان شبكة موقع عرب ישראל קום გე հայ";
// Particles that may follow a domain written in Korean or Japanese ("예시.한국에서").
const PARTICLE = "에서|에게|으로|부터|까지|에|로|을|를|은|는|이|가|의|도|만|과|와|から|まで|で|に|の|は|を|が|へ|と";
export const TLD = String.raw`(?:${alternatives(IDN_TLDS.split(" "))})(?=(?:${PARTICLE})*(?![\p{L}\p{M}\p{N}-]))|xn--[A-Za-z0-9-]{1,59}(?![A-Za-z0-9-])|[A-Za-z]{2,24}(?![A-Za-z0-9-])`;

// ---------------------------------------------------------------- reading the text as it looks

/** Lookalikes of the characters that shape a link: "example.com∕@evil.com" reads as a path but goes to evil.com. */
const LOOKALIKES: Record<string, string> = {
  "∕": "/", // division slash
  "⁄": "/", // fraction slash
  "⧸": "/", // big solidus
  "╱": "/", // box drawings light diagonal
  "∖": "\\", // set minus
  "⧵": "\\", // reverse solidus operator
  "⧹": "\\", // big reverse solidus
  "﹨": "\\", // small reverse solidus
  "。": ".", // ideographic full stop
  "｡": ".", // halfwidth ideographic full stop
  "﹒": ".", // small full stop
  "․": ".", // one dot leader
  "ꓸ": ".", // Lisu letter tone mya ti
  "܂": ".", // Syriac sublinear full stop
  "﹫": "@", // small commercial at
  "∶": ":", // ratio
  "﹕": ":", // small colon
  "꞉": ":", // modifier letter colon
  "։": ":", // Armenian full stop
  "﹟": "#", // small number sign
  "﹖": "?", // small question mark
  "‐": "-", // hyphen
  "‑": "-", // non-breaking hyphen
  "‒": "-", // figure dash
  "−": "-", // minus sign
  "﹣": "-", // small hyphen-minus
  // Arabic decimal and thousands separators and percent sign, as Intl writes them with Arabic digits.
  "٫": ".",
  "٬": ",",
  "٪": "%",
  // The space HASHTAG_BREAK stands for.
  [HASHTAG_BREAK]: " ",
};

/**
 * Cyrillic, Greek and small-capital letters that look Latin. They are read as
 * Latin only in a word made of Latin letters and these ("evil.cоm", "50 pеrcent",
 * "СОМ"), never in a Russian or Greek word.
 */
const LOOKALIKE_LETTERS: Record<string, string> = {
  а: "a", е: "e", о: "o", р: "p", с: "c", у: "y", х: "x", ѕ: "s", і: "i", ј: "j", ԁ: "d", ԛ: "q", ԝ: "w", һ: "h", ӏ: "l", ү: "y",
  А: "A", В: "B", Е: "E", К: "K", М: "M", Н: "H", О: "O", Р: "P", С: "C", Т: "T", Х: "X", Ѕ: "S", І: "I", Ј: "J", Ү: "Y", Ӏ: "I",
  ο: "o", α: "a", ν: "v", ι: "i", κ: "k", ρ: "p", υ: "u", χ: "x", γ: "y",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  ı: "i", ɑ: "a", ɡ: "g", ɩ: "i", օ: "o", ս: "u",
  ᴀ: "a", ʙ: "b", ᴄ: "c", ᴅ: "d", ᴇ: "e", ꜰ: "f", ɢ: "g", ʜ: "h", ɪ: "i", ᴊ: "j", ᴋ: "k", ʟ: "l", ᴍ: "m",
  ɴ: "n", ᴏ: "o", ᴘ: "p", ʀ: "r", ꜱ: "s", ᴛ: "t", ᴜ: "u", ᴠ: "v", ᴡ: "w", ʏ: "y", ᴢ: "z",
};

/**
 * Every lookalike letter and link character as the plain one it imitates,
 * after NFKC. For security checks (lookalike domains, disguised instructions),
 * which want the reading a person would see regardless of the surrounding word.
 */
export function foldLookalikes(text: string): string {
  let out = "";
  for (const char of text.normalize("NFKC")) out += LOOKALIKE_LETTERS[char] ?? LOOKALIKES[char] ?? char;
  return out;
}

/** Number signs Unicode gives no plain form: dingbat and double-circled digits, the keycap ten, the ideographic zero. */
const NUMBER_SIGNS: Record<string, string> = { "〇": "0", "⓿": "0", "🄋": "0", "🄌": "0", "🔟": "10", "💲": "$" };
for (let digit = 1; digit <= 10; digit++) {
  for (const first of [0x2776, 0x2780, 0x278a, 0x24f5]) NUMBER_SIGNS[String.fromCodePoint(first + digit - 1)] = String(digit);
}
for (let digit = 11; digit <= 20; digit++) NUMBER_SIGNS[String.fromCodePoint(0x24eb + digit - 11)] = String(digit);
for (let tens = 1; tens <= 8; tens++) NUMBER_SIGNS[String.fromCodePoint(0x3248 + tens - 1)] = String(tens * 10);

/** Vulgar fractions, as the decimals they stand for: "9½" is 9.5. */
const FRACTIONS: Record<string, string> = {
  "½": ".5", "⅓": ".333", "⅔": ".667", "¼": ".25", "¾": ".75", "⅕": ".2", "⅖": ".4", "⅗": ".6", "⅘": ".8",
  "⅙": ".167", "⅚": ".833", "⅐": ".143", "⅛": ".125", "⅜": ".375", "⅝": ".625", "⅞": ".875", "⅑": ".111", "⅒": ".1", "↉": ".0",
};

/** Superscript and subscript digits, left as written after a letter: m², CO₂. */
const SCRIPT_DIGIT = /[\u00B2\u00B3\u00B9\u2070-\u2079\u2080-\u2089]/u;
/** Roman numerals in their own characters (Ⅻ, ⅿ), read as one number per run. */
const ROMAN_RUN = /[\u2160-\u2182\u2185-\u2188]+/uy;
/** A Hangul syllable written as its letters (ᄋ ᅯ ᆫ), which shows as the syllable (원). */
const JAMO = /([\u1100-\u1112])([\u1161-\u1175])([\u11A8-\u11C2])?/uy;
const DEFANGED_DOT = /(?<=\p{L})[[(]\.[\])](?=\p{L})/uy;

/** Where a number in another script starts in Unicode, which encodes each script's 0 to 9 in a row. */
function digitValue(code: number): number {
  let zero = code;
  while (/\p{Nd}/u.test(String.fromCodePoint(zero - 1))) zero -= 1;
  return (code - zero) % 10;
}

const ROMAN: Record<string, number> = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
const ROMAN_SIGNS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 50, 100, 500, 1000];
const ROMAN_LARGE: Record<number, number> = { 0x2180: 1000, 0x2181: 5000, 0x2182: 10000, 0x2185: 6, 0x2186: 50, 0x2187: 50000, 0x2188: 100000 };

/** "XII" and "Ⅻ" are 12, "ⅯⅯⅩⅩⅦ" is 2027: a numeral before a larger one is taken away. */
export function romanValue(text: string): number {
  const values = [...text].map((char) => {
    const code = char.codePointAt(0)!;
    if (code >= 0x2160 && code < 0x2180) return ROMAN_SIGNS[(code - 0x2160) % 16]!;
    return ROMAN_LARGE[code] ?? ROMAN[char.toUpperCase()] ?? 0;
  });
  return values.reduce((total, value, index) => total + (value < (values[index + 1] ?? 0) ? -value : value), 0);
}

/**
 * The positions of lookalike letters to read as Latin: those in a word whose
 * other letters are all Latin or lookalikes too.
 */
function lookalikeLetters(original: string): Set<number> {
  const positions = new Set<number>();
  for (const word of original.matchAll(/[\p{L}\p{M}]+/gu)) {
    const chars = [...word[0]];
    if (!chars.some((char) => LOOKALIKE_LETTERS[char]) || !chars.every((char) => /[A-Za-z\p{M}]/u.test(char) || LOOKALIKE_LETTERS[char])) continue;
    let position = word.index;
    for (const char of chars) {
      if (LOOKALIKE_LETTERS[char]) positions.add(position);
      position += char.length;
    }
  }
  return positions;
}

/** What one character reads as in plain text, or undefined to keep it. `previous` is the character read before it. */
function plainForm(char: string, previous: string, next: string): string | undefined {
  const code = char.codePointAt(0)!;
  const lookalike = LOOKALIKES[char];
  if (lookalike !== undefined) return lookalike;
  if (code <= 0x7f) return undefined;
  if (/\p{Nd}/u.test(char)) return String(digitValue(code));
  const sign = NUMBER_SIGNS[char];
  if (sign !== undefined) return sign;
  const fraction = FRACTIONS[char];
  if (fraction !== undefined) return /\d/.test(previous) ? fraction : `0${fraction}`;
  // 💯 is emphasis on its own, and 100 next to a percent sign.
  if (char === "💯") return /^\uFE0F?[^\S\n]?[%％﹪٪]/u.test(next) ? "100" : undefined;
  if (SCRIPT_DIGIT.test(char) && /\p{L}/u.test(previous) && !/^[\d%\u00B2\u00B3\u00B9\u2070-\u2089]/u.test(next)) return undefined;
  // Squared units (㎡, ㎏) are units, not numbers.
  if (code >= 0x3300 && code <= 0x33ff) return undefined;
  // Full-width, small, circled, parenthesised, superscript and styled forms (３, ﹪, ㊿, ⑷, ⁵, 𝟓, 𝐞).
  const compatible = char.normalize("NFKC");
  return compatible !== char && /^(?:[\x20-\x7e]+|\p{Sc})$/u.test(compatible) ? compatible : undefined;
}

export interface Normal {
  text: string;
  /** For each unit of `text`, where the characters it was read from start and end in the original. */
  from: number[];
  to: number[];
}

/**
 * The text the passes read: each character as it looks. Invisible characters
 * and marks on digits are dropped, digits of any script or style, full-width
 * forms and lookalike link punctuation become ASCII, and Hangul written as
 * letters is joined. `from` and `to` map each position back to the original,
 * where a claim's offsets point.
 */
export function normalise(original: string): Normal {
  const normal: Normal = { text: "", from: [], to: [] };
  const latin = lookalikeLetters(original);
  // The last character read that is not a mark, and whether it is inside a hashtag.
  let base = "";
  let hashtag = false;
  const write = (text: string, start: number, end: number) => {
    if (!text) return;
    if (hashtag && /[a-z]/.test(normal.text.at(-1) ?? "") && /^[A-Z]/.test(text)) write(HASHTAG_BREAK, start, start);
    for (let unit = 0; unit < text.length; unit++) {
      normal.from.push(start);
      normal.to.push(end);
    }
    hashtag = text === "#" ? !/[\x21-\x7e]/.test(base) : hashtag && /^[\p{L}\p{N}_\u1680]+$/u.test(text);
    normal.text += text;
    base = text.at(-1)!;
  };
  for (let index = 0; index < original.length; ) {
    JAMO.lastIndex = index;
    const jamo = JAMO.exec(original);
    if (jamo) {
      const [, initial = "", vowel = "", final] = jamo;
      const syllable = 0xac00 + ((initial.charCodeAt(0) - 0x1100) * 21 + vowel.charCodeAt(0) - 0x1161) * 28 + (final ? final.charCodeAt(0) - 0x11a7 : 0);
      write(String.fromCharCode(syllable), index, JAMO.lastIndex);
      index = JAMO.lastIndex;
      continue;
    }
    ROMAN_RUN.lastIndex = index;
    const roman = ROMAN_RUN.exec(original);
    if (roman) {
      write(String(romanValue(roman[0])), index, ROMAN_RUN.lastIndex);
      index = ROMAN_RUN.lastIndex;
      continue;
    }
    // A dot written so it is not linked, "evil[.]com", still reads as a link.
    DEFANGED_DOT.lastIndex = index;
    if (DEFANGED_DOT.test(original)) {
      write(".", index, DEFANGED_DOT.lastIndex);
      index = DEFANGED_DOT.lastIndex;
      continue;
    }
    const char = String.fromCodePoint(original.codePointAt(index)!);
    const end = index + char.length;
    if (/\p{Default_Ignorable_Code_Point}/u.test(char)) {
      // Zero-width spaces and joiners, soft hyphens, variation selectors, direction controls.
    } else if (/\p{M}/u.test(char)) {
      // A mark on a letter is part of it (é); on a digit or sign (a keycap, an enclosing circle) it is decoration.
      // A letter keeps every mark it carries: Devanagari stacks them (हज़ार, पाँच).
      if (/\p{L}/u.test(base)) {
        const letter = base;
        write(char, index, end);
        base = letter;
      }
    } else {
      const plain = latin.has(index) ? LOOKALIKE_LETTERS[char] : plainForm(char, normal.text.at(-1) ?? "", original.slice(end, end + 3));
      write(plain ?? char, index, end);
    }
    index = end;
  }
  // Letters that pass for digits inside a number: "5O%", "$1OO", "4O,OOO원", "1oo%", "$l9". Not in a
  // word or link ("B2O", "/2O", "GPT-4o", "10oz"). Same length, so `from` and `to` still line up.
  for (let before = ""; before !== normal.text; ) {
    before = normal.text;
    normal.text = normal.text
      .replace(/(?<=(?:^|[^\p{L}\p{N}/._@=?&-])\d[\d,.]*)(?:O+(?!\p{L})|[Oo]+(?=[\d%]))/gu, (zeros) => "0".repeat(zeros.length))
      .replace(/(?<=(?:^|[^\p{L}\p{N}/._@=?&-])(?:[$€£₩¥]|\d[\d,.]*))[lI](?=[\d%])/gu, "1");
  }
  return normal;
}


// ---------------------------------------------------------------- reading values

export const number = (raw: string) => Number(raw.replace(/,/g, ""));
export const scale = (raw: string | undefined) => {
  if (!raw) return 1;
  const word = raw.trim().toLowerCase();
  // "5 mil" is 5,000 in Spanish and $5 million in English slang.
  if (word === "mil" && reading.thousandMil) return 1e3;
  return SCALES[word] ?? 1;
};

export function daysIn(month: number, year: number | null): number {
  // Without a year, 29 February may still be meant.
  if (month === 2) return year === null || (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

export const weekdayOf = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day)).getUTCDay();

/** A date, or null when there is no such day (its digits are then checked as numbers). */
export function date(year: number | null, month: number, day: number, weekday: number | null = null): Detail | null {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= daysIn(month, year))) return null;
  return { kind: "date", year, month, day, weekday };
}

export const dayOfMonth = (value: number): Detail | null => (value >= 1 && value <= 31 ? { kind: "day", day: value } : null);
export const yearOf = (raw: string | undefined) => (raw === undefined ? null : raw.length === 2 ? 2000 + Number(raw) : Number(raw));

/** The weekdays from one to another, round the end of the week if need be: Fri–Mon is Fri, Sat, Sun, Mon. */
export function weekdays(from: number, to: number): number[] {
  const days = [from];
  for (let day = from; day !== to; ) {
    day = (day + 1) % 7;
    days.push(day);
  }
  return days;
}

/**
 * A link as a browser reads it: the scheme, the host in lower case and without
 * "www.", and the path, query and fragment without a trailing slash. `folded`
 * is the text with lookalike characters made ASCII; when a browser would read
 * the text as written differently, the link reads as one thing and goes to
 * another, and nothing may back it.
 */
export function link(written: string, folded: string): Detail {
  const scheme = /^([a-z][a-z0-9+.-]*):\/\//i.exec(folded)?.[1]?.toLowerCase() ?? null;
  const parse = (raw: string) => {
    try {
      return new URL(scheme === null ? `https://${raw}` : raw);
    } catch {
      return null;
    }
  };
  const read = parse(folded);
  if (!read || read.href !== parse(written)?.href || read.username || read.password) {
    return { kind: "url", key: null, host: null, scheme };
  }
  const host = read.host.replace(/^www\./, "");
  return { kind: "url", key: host + read.pathname.replace(/\/+$/, "") + read.search + read.hash, host, scheme };
}

/** Whether a host with no path is a link and not words joined by a full stop ("Mr.Smith", "Spring.Sale"). */
export function isDomain(host: string, tld: string): boolean {
  const labels = host.split(".");
  // Korean sentences end in 다, 요 or 죠, and a full stop with no space after one is not a domain.
  if (/[다요죠]$/.test(labels[labels.length - 2] ?? "")) return false;
  if (!/^[A-Za-z]+$/.test(tld)) return true;
  const lower = tld.toLowerCase();
  if (!TLDS.has(lower)) return false;
  // A capitalised ending is a sentence run on ("Spring.Sale"), unless the name is shaped like a
  // brand: a capital inside a label, a digit or hyphen, or three labels ("EvilDeals.Store").
  const named = labels.length > 2 || labels.slice(0, -1).some((label) => /^.+[A-Z]|[\d-]/u.test(label));
  if (tld !== lower && tld !== tld.toUpperCase() && !TITLE_TLDS.has(lower) && !named) return false;
  return !(labels.length === 2 && ABBREVIATIONS.has(labels[0]!.toLowerCase()));
}

export function phone(raw: string): Detail | null {
  const digits = raw.replace(/\D/g, "");
  // "2026-2027" is a range of years, not a number to call.
  if (digits.length < 7 || digits.length > 15 || /^(?:19|20|21)\d\d-(?:19|20|21)\d\d$/.test(raw)) return null;
  return { kind: "phone", digits, international: raw.startsWith("+") };
}

export function amount(value: number, currencies: readonly string[] | undefined): Detail {
  return { kind: "amount", value, currencies: currencies ?? null };
}

/** The kind of value an unknown token's name asks for: {{confirm:sale_price}} an amount, {{end_date}} a date. */
export function tokenKind(token: string): ClaimKind {
  const name = token.toLowerCase();
  if (/percent|discount|%|rate/.test(name)) return "percent";
  if (/price|amount|cost|fee|won|krw|usd|\$|dollar|euro|pay/.test(name)) return "amount";
  if (/date|day|deadline|until|start|end|expir|week|month|year/.test(name)) return "date";
  if (/phone|tel|call|mobile|fax/.test(name)) return "phone";
  if (/link|url|site|web|http|www|mail/.test(name)) return "url";
  return "number";
}

// A unit that a specific pass did not read with its number: "$  49", "%50", "49 ₽", "fifty-percent",
// "50🔥%". Spaces, emoji or a little decoration may come between, and a line break before a sign
// (a slide's "50" over "% off"), but not before a word: "Voted #1" over "Won Best Bakery" is no price.
export const SIGN_GAP = String.raw`(?:[\s\p{Extended_Pictographic}*_~·•]{0,8}|[^\S\n]?-[^\S\n]?)`;
export const WORD_GAP = String.raw`(?:(?:[^\S\n]|[\p{Extended_Pictographic}*_~·•]){0,8}|[^\S\n]?-[^\S\n]?)`;

// ---------------------------------------------------------------- passes

export interface Pass {
  pattern: RegExp;
  /**
   * The claim a match makes, or null to leave the text to later passes. A pass
   * without it hides what it matches. `written` is the match in the original text.
   */
  claim?: (match: RegExpExecArray, written: string) => Detail | null;
  /** Hide the match only when it is written exactly so, not with lookalike or invisible characters. */
  exact?: boolean;
}

/**
 * A range ("10–50%", "20~30만원", "10 to 20 dollars"): the first number has the unit of the second.
 * A dash with spaces round it is a separator more often than a range ("Day 3 – 30% off").
 */
export const RANGE = String.raw`(?:[-–—]|[^\S\n]*[~〜][^\S\n]*|[^\S\n]+to[^\S\n]+)`;

// ---------------------------------------------------------------- what the text's language decides

/**
 * How the text being read writes what its language decides. Set by read()
 * for the length of one reading (reading is synchronous), so the few passes
 * that depend on it need no other way in.
 */
export const reading = { dayFirst: false, thousandMil: false, decimalComma: false };

/**
 * Whether numeric dates are written day first ("31/3", and "3/4" is the 3rd
 * of April). American English, Korean, Japanese and Chinese write the month
 * first; Spanish, Hindi and most others the day.
 */
export function writesDayFirst(language: string | undefined): boolean {
  if (!language) return false;
  const [primary = "", region = ""] = language.toLowerCase().split(/[-_]/);
  if (["ko", "ja", "zh"].includes(primary)) return false;
  if (primary === "en") return !["", "us", "ca", "ph"].includes(region);
  return true;
}

/** A numeric date whose order the language decides when both numbers could be the month. */
export function numericDate(first: number, second: number, year: number | null, weekday: number | null): Detail | null {
  if (first > 12) return date(year, second, first, weekday);
  if (second > 12 || !reading.dayFirst) return date(year, first, second, weekday);
  return date(year, second, first, weekday);
}

// ---------------------------------------------------------------- numbers in Chinese characters

/** Japanese and Chinese numerals. 〇 is read as the digit 0 before any pass (see NUMBER_SIGNS). */
export const HAN_DIGITS: Record<string, number> = {
  零: 0, 一: 1, 壱: 1, 二: 2, 弐: 2, 两: 2, 兩: 2, 三: 3, 参: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9,
};
const HAN_UNITS: Record<string, number> = { 十: 10, 拾: 10, 百: 100, 千: 1000, 仟: 1000 };
const HAN_MAGNITUDES: Record<string, number> = { 万: 1e4, 萬: 1e4, 亿: 1e8, 億: 1e8 };
/** One numeral character. */
export const HAN_NUMERAL = "[零一壱二弐两兩三参四五六七八九十拾百千仟万萬亿億]";
export const HAN_DIGIT = "[零一壱二弐两兩三参四五六七八九]";
/** Digits with Chinese magnitudes: "1万", "3.5万", "1万2千", "2亿". */
export const HAN_COMPOUND = String.raw`(?:${NUM})\s?[十百千万萬亿億]+(?:\s?(?:${NUM})\s?[十百千万萬亿億]+)*`;

/**
 * "三千五百" is 3,500, "二十一" is 21, "1万2千" is 12,000, "两亿" 200,000,000:
 * 十, 百 and 千 build a group that 万 or 億 multiplies, as in Korean.
 */
export function hanValue(text: string): number {
  let total = 0;
  let group = 0;
  let current = 0;
  for (const [, digits, word, unit, magnitude] of text.matchAll(/(\d[\d,]*(?:\.\d+)?)|([零一壱二弐两兩三参四五六七八九])|([十拾百千仟])|([万萬亿億])/g)) {
    if (digits) current = number(digits);
    else if (word) current = HAN_DIGITS[word]!;
    else if (unit) {
      group += (current || 1) * HAN_UNITS[unit]!;
      current = 0;
    } else if (magnitude) {
      total += (group + current || 1) * HAN_MAGNITUDES[magnitude]!;
      group = 0;
      current = 0;
    }
  }
  return total + group + current;
}
