import type { FactValue } from "@/lib/campaigns/model";
import { CHECKLIST_FIELDS } from "@/lib/facts/placeholders";

/**
 * The deterministic claim check run on every draft before a person reviews
 * it. Every link, percentage, amount, date, phone number and other number in
 * the copy must be backed by a fact the post cites or by a value a person
 * typed in; anything else becomes an unverified-claim flag.
 *
 * Missing a number is worse than flagging one too many, so the last pass
 * claims every digit that no specific pattern explained and checks it as a
 * plain number. The text is read as it looks, not as it is encoded: digits of
 * any script ("٥٠٪" is 50%), styled, circled and superscript digits ("⁵⁰%",
 * "㊿", "𝟓𝟎"), invisible characters inside a number or link, and lookalike
 * letters ("evil.cоm" with a Cyrillic о) are all read. So are
 * numbers written as words ("fifty percent", "half price", "삼만원", "두 가지",
 * "#FiftyPercentOff"), weekdays and months standing alone ("ends Friday",
 * "until March", "3월까지"), {{...}} tokens nobody can resolve, and text whose
 * direction controls make it show something other than what it says.
 */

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
type Detail =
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
  | { kind: "reordered"; as: ClaimKind };

type Claim = Detail & { text: string; start: number; end: number };

function reportedKind(detail: Detail): ClaimKind {
  switch (detail.kind) {
    case "weekday":
    case "month":
    case "day":
      return "date";
    case "token":
    case "reordered":
      return detail.as;
    default:
      return detail.kind;
  }
}

// ---------------------------------------------------------------- patterns

/** A number as written: "39", "39.99", "39,000", "1,234.5". */
const NUM = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;

/** Not inside a number ("1,25", "3.5"). A dot or comma alone may come before one: "Wait...25%". */
const NUMBER_START = String.raw`(?<!\d)(?<!\d[.,])`;

/** "10k", "$1.5M", "3 million". Lower-case "m" is left out: it is usually minutes or metres. */
const SCALE = String.raw`\s?(?:[Tt]housand|[Mm]illion|[Bb]illion|mil)(?![A-Za-z])|(?:bn|[kKMB])(?![A-Za-z])`;
const SCALES: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, million: 1e6, mil: 1e6, b: 1e9, bn: 1e9, billion: 1e9 };

/** Korean magnitudes: "3만", "3만 9천", "1.5만", "1억 2천만". */
const KO_COMPOUND = String.raw`(?:${NUM})\s?[백천만억]+(?:\s?(?:${NUM})\s?[백천만억]+)*`;

const DOLLARS = ["USD", "CAD", "AUD", "NZD", "HKD", "SGD", "TWD", "MXN"];

/** Symbols Intl.NumberFormat writes in English and Korean copy. */
const SYMBOLS: Record<string, readonly string[]> = {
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
const SYMBOL = Object.keys(SYMBOLS)
  .sort((a, b) => b.length - a.length)
  .map((symbol) => symbol.replace(/[$]/g, "\\$"))
  .join("|");

/** A fixed list, not any three capitals: "TOP 10" and "ALL 3" are not money. */
const CODES = ["USD", "KRW", "EUR", "GBP", "JPY", "CNY", "CAD", "AUD", "NZD", "HKD", "SGD", "CHF", "INR", "TWD", "THB", "VND", "MXN", "BRL"];
// In lower case too ("39 usd"), next to a number.
const CODE = CODES.map((code) => `${code}|${code.toLowerCase()}`).join("|");

/** Korean currency words, written after the number ("39,000원", "39달러"). */
const KO_CURRENCIES: Record<string, readonly string[]> = {
  원: ["KRW"],
  달러: DOLLARS,
  불: DOLLARS,
  유로: ["EUR"],
  엔: ["JPY"],
  파운드: ["GBP"],
  위안: ["CNY"],
};
// Loanwords that start with one of them: 원데이 (one-day), 원피스, 불가 (not allowed), 엔진.
const KO_CURRENCY = "원(?!데이|룸|피스|두)|달러|불(?!가|편|만|법|량)|유로|엔(?!진|터|딩)|파운드|위안";
// After digits 불만 is "only dollars" ("39불만 내세요"), not 불만 (complaint).
const KO_CURRENCY_AFTER_DIGITS = "원(?!데이|룸|피스|두)|달러|불(?!가|편|법|량)|유로|엔(?!진|터|딩)|파운드|위안";
// 프로 is a percent, but not in 프로젝트, 프로그램 or 프로모션.
const KO_PERCENT = "퍼센트|프로(?!젝트|그램|모션|필|세스|듀서)";

/** English currency words, so "20 dollars" or "20 bucks" is held to a price and not read as a plain 20. */
const EN_CURRENCIES: Record<string, readonly string[]> = {
  dollar: DOLLARS,
  buck: DOLLARS,
  euro: ["EUR"],
  pound: ["GBP"],
  quid: ["GBP"],
  won: ["KRW"],
  yen: ["JPY"],
  yuan: ["CNY"],
  rupee: ["INR", "PKR", "LKR", "NPR"],
  peso: ["MXN", "PHP", "COP", "CLP", "ARS"],
};
const EN_CURRENCY = Object.keys(EN_CURRENCIES).join("|");
const currencyWord = (word: string) => EN_CURRENCIES[word.toLowerCase().replace(/s$/, "")];
/** Which dollar or rupee: "20 US dollars", "20 Hong Kong dollars". */
const COUNTRY_ADJECTIVE = String.raw`(?:U\.?S\.?|American|Canadian|Australian|Singapore|Hong[^\S\n]?Kong|New[^\S\n]Zealand|NZ|Taiwan(?:ese)?|Mexican|Korean|Japanese|Chinese|Indian|Brazilian)`;

/** A percent sign or word after a number: "20%", "20 percent", "20-percent", "20 pct", "20퍼센트". */
const PERCENT = String.raw`%|[Pp]er[\s-]?[Cc]ent(?![A-Za-z])|PERCENT|PER CENT|pct(?![A-Za-z])|${KO_PERCENT}|퍼(?![가-힣])`;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Longest first, so "US$" wins over "$".
const alternatives = (words: string[]) => [...words].sort((a, b) => b.length - a.length).map(escape).join("|");

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const MONTH_WORD = String.raw`(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)(?![a-z])`;
const MONTH_NAME = String.raw`${MONTH_WORD}\.?`;
const WEEKDAYS_EN = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const DAY_EN = String.raw`sun(?:day)?|mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:r(?:s(?:day)?)?)?|fri(?:day)?|sat(?:urday)?`;
const DAY_EN_CAPITAL = String.raw`Sun(?:day)?|Mon(?:day)?|Tue(?:s(?:day)?)?|Wed(?:nesday)?|Thu(?:r(?:s(?:day)?)?)?|Fri(?:day)?|Sat(?:urday)?`;
const WEEKDAY_EN = String.raw`(?:(${DAY_EN})(?![a-z])\.?,?\s+)?`;
const WEEKDAYS_KO = "일월화수목금토";
const WEEKDAY_KO = String.raw`(?:\s?\(([일월화수목금토])(?:요일)?\))?`;
const ORDINAL = String.raw`(?:(?:st|nd|rd|th)(?![a-z]))?`;
const YEAR_AFTER = String.raw`(?:,?\s+((?:19|20|21)\d{2})(?!\d))?`;

/**
 * Where a hashtag's words meet: "#FiftyPercentOff" is read as "Fifty Percent Off".
 * U+1680 is a space no copy uses; weekday and month names next to one are not
 * read, so "#FridayFeeling" stays a hashtag.
 */
const HASHTAG_BREAK = "\u1680";

// English numbers in words. "one" is left to the pass, which counts it only before a unit.
const EN_ONES = "one|two|three|four|five|six|seven|eight|nine";
const EN_TEENS = "ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen";
const EN_TENS = "twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety";
const EN_UNDER_100 = String.raw`(?:(?:${EN_TENS})(?:[\s-](?:${EN_ONES}))?|${EN_TEENS}|${EN_ONES})`;
const EN_UNDER_1000 = String.raw`(?:(?:${EN_UNDER_100}|a)\s+hundred(?:\s+(?:and\s+)?${EN_UNDER_100})?|${EN_UNDER_100})`;
const EN_UNDER_MILLION = String.raw`(?:(?:${EN_UNDER_1000}|a)\s+thousand(?:,?\s+(?:and\s+)?${EN_UNDER_1000})?|${EN_UNDER_1000})`;
const EN_NUMBER = String.raw`(?:(?:${EN_UNDER_1000}|a)\s+(?:million|billion)(?:,?\s+(?:and\s+)?${EN_UNDER_MILLION})?|${EN_UNDER_MILLION})`;
/** Days of the month as ordinal words: "March first", "the twenty-first of March". */
const EN_ORDINAL_DAY = String.raw`(?:(?:twenty|thirty)[\s-]?)?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth)|tenth|eleventh|twelfth|(?:thir|four|fif|six|seven|eigh|nine)teenth|twentieth|thirtieth`;
/** What "one" must come before to be a number: "one day only", not "buy one, get one free". */
const ONE_UNIT = /^[\s-]+(?:days?|nights?|weeks?|months?|years?|hours?|minutes?|items?|pieces?)(?![a-z])/i;
// Under a hundred, a number word with no percent or currency is a claim only where it counts something an
// offer depends on ("two days left", "three more spots", "buy two", "only five"), not in "two friends, one table".
const COUNT_AFTER =
  /^[\s-]+(?:more[\s-]+)?(?:days?|nights?|weeks?|months?|years?|hours?|minutes?|items?|pieces?|spots?|seats?|places?|tickets?|sessions?|classes|class|lessons?|visits?|times|left|remaining|free|winners?)(?![a-z])/i;
const COUNT_BEFORE = /(?:^|[^A-Za-z])(?:only|just|last|top|over|under|up\s+to|more\s+than|at\s+least|buy|get|within|first)[\s-]+$/i;

// Sino-Korean numerals, read only before money, a percent or a counter ("삼만원", "만 원", "이십 퍼센트", "백 명").
// A space may follow 만 or 억, as in "삼만 오천 원".
const KO_SINO = String.raw`[일이삼사오육칠팔구십백천만억]+(?:(?<=[만억])\s[일이삼사오육칠팔구십백천만억]+)*`;
const KO_SINO_DIGITS: Record<string, number> = { 일: 1, 이: 2, 삼: 3, 사: 4, 오: 5, 육: 6, 칠: 7, 팔: 8, 구: 9 };
// Counters a Sino-Korean number comes before: 백 명, 천 개, 삼십 분.
// Not 가지: 오만 가지 and 천 가지 are figures of speech.
const KO_SINO_COUNTERS = "명|개월|개|분|장|권|병|잔|회|곳|년|시간|주년|주|번|배|일|층";
// What may follow such a counter, so 억만장자 (billionaire) and 이십대 are not counts.
const KO_AFTER_COUNTER = "이|가|을|를|은|는|의|도|만|에|과|와|으로|로|씩|째|까지|부터|이상|이하|이내|동안|간|당|한정|돌파|넘게|가량|정도|선착순|무료|할인";
// Native numerals, read only before a counter, since 세, 네, 한 and 열 are words too (세일, 네, 한국).
const KO_NATIVE: Record<string, number> = { 한: 1, 두: 2, 세: 3, 네: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9 };
const KO_NATIVE_TENS: Record<string, number> = { 열: 10, 스물: 20, 스무: 20, 서른: 30, 마흔: 40, 쉰: 50, 예순: 60, 일흔: 70, 여든: 80, 아흔: 90 };
// Not 번째 (second, third): ordinals in words are not read, in English either.
const KO_NATIVE_COUNTERS = "달|개월|가지|개|명|번(?!째)|시간|주(?![세시셔신])|해|장|권|병|잔|분|배|사람|살";
// 한 번 (once), 한 해 (the year), 한 주 (the week), 한 분 한 분 and 한 배 are set phrases more than counts.
const KO_SET_PHRASES = new Set(["번", "해", "주", "분", "사람", "배"]);
// People and servings ("두 분이 함께", "한 잔에 6,500원") are counted as a limit only: "세 명까지", "열 분 한정".
const KO_PEOPLE_COUNTERS = new Set(["명", "분", "사람", "잔", "살"]);
const KO_LIMIT_AFTER = /^\s?(?:까지|이상|이하|이내|한정|선착순|무료|당|씩|만|에게|부터)/;
const KO_LIMIT_BEFORE = /(?:선착순|최대|최소|단|딱|총|매일|하루)\s?$/;
const KO_DAYS: Record<string, number> = { 이틀: 2, 사흘: 3, 나흘: 4, 닷새: 5, 엿새: 6 };
// Months as Sino-Korean words. Not 일월 or 이월, which are also "sun and moon" and "carried over" (이월상품).
const KO_MONTH_WORDS: Record<string, number> = { 삼: 3, 사: 4, 오: 5, 유: 6, 칠: 7, 팔: 8, 구: 9, 시: 10, 십일: 11, 십이: 12 };

/** May and March are verbs too: as months they follow a preposition ("ends in May"). */
const BEFORE_MONTH =
  /(?:^|[^A-Za-z])(?:in|into|to|for|until|till|through|thru|by|from|this|next|last|of|during|before|after|since|early|late|mid|end|ends|ending|start|starts|starting|throughout|every)[\s-]+$/i;

// ---------------------------------------------------------------- links

// URL characters, ASCII only so a Korean particle after a link ("example.com에서")
// is not read as part of it. A link never ends on punctuation that closes a sentence.
const URL_CHAR = String.raw`[A-Za-z0-9\-._~:/?#\[\]@!$&'()*+,;=%]`;
const URL_END = String.raw`[A-Za-z0-9\-_~/#=&%+]`;
const URL_REST = String.raw`(?:${URL_CHAR}*${URL_END})?`;

/** Where a run of text ends: a space, the end, or what an earlier pass already read. */
const BOUNDARY = String.raw`(?=[\s]|$)`;
// What may follow a link with no space: a possessive, a particle in another script
// ("example.com에서"), then closing punctuation or emoji.
const AFTER_LINK = String.raw`(?:['’]s)?(?:(?![A-Za-z])[\p{L}\p{M}])*[.,!?;:…)\]}"'’”»」』〉》】、\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]*`;
// Anything else glued on (a lookalike slash, an "@", another host) may be read as part of the link
// by a browser, so the whole run is the claim and is parsed as one link.
const LINK_END = String.raw`(?:(?=${AFTER_LINK}${BOUNDARY})|[^\s]+)`;

// Domain labels. Hangul, Han and Kana make a label of their own, so a domain right
// after a Korean word ("홈페이지example.com") starts where the Latin letters do.
const CJK = String.raw`[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー]`;
const CJK_LABEL_CHAR = String.raw`[\p{Script=Hangul}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}ー0-9]`;
const OTHER_LABEL_CHAR = String.raw`(?:(?!${CJK})[\p{L}\p{M}\p{N}])`;
const LABEL = String.raw`(?:${CJK_LABEL_CHAR}+(?:-+${CJK_LABEL_CHAR}+)*|${OTHER_LABEL_CHAR}+(?:-+${OTHER_LABEL_CHAR}+)*)`;
// Not part of an email ("@") or the rest of a dotted name ("Mr.Smith"), but after a slash,
// a dash or dots ("w/evil.com", "//evil.com", "-evil.com", "Wait...evil.com") a domain starts.
const DOMAIN_START = String.raw`(?<!@)(?<![\p{L}\p{M}\p{N}]\.)(?:(?<![\p{L}\p{M}\p{N}])|(?<=${CJK})(?!${CJK})|(?<!${CJK})(?=${CJK}))`;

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
const TLD = String.raw`(?:${alternatives(IDN_TLDS.split(" "))})(?=(?:${PARTICLE})*(?![\p{L}\p{M}\p{N}-]))|xn--[A-Za-z0-9-]{1,59}(?![A-Za-z0-9-])|[A-Za-z]{2,24}(?![A-Za-z0-9-])`;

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
function romanValue(text: string): number {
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

interface Normal {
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
function normalise(original: string): Normal {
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
      if (/\p{L}/u.test(base)) write(char, index, end);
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

const number = (raw: string) => Number(raw.replace(/,/g, ""));
const scale = (raw: string | undefined) => (raw ? (SCALES[raw.trim().toLowerCase()] ?? 1) : 1);

/**
 * "3만 9천" is 39,000, "1억 2천만" is 120,000,000 and "삼만 오천" is 35,000:
 * 십, 백 and 천 build a group that 만 or 억 multiplies.
 */
function koreanValue(text: string): number {
  let total = 0;
  let group = 0;
  let current = 0;
  for (const [, digits, word, unit] of text.matchAll(/(\d[\d,]*(?:\.\d+)?)|([일이삼사오육칠팔구])|([십백천만억])/g)) {
    if (digits) {
      current = number(digits);
    } else if (word) {
      current = KO_SINO_DIGITS[word]!;
    } else if (unit === "만" || unit === "억") {
      total += (group + current || 1) * (unit === "만" ? 1e4 : 1e8);
      group = 0;
      current = 0;
    } else {
      group += (current || 1) * (unit === "십" ? 10 : unit === "백" ? 100 : 1000);
      current = 0;
    }
  }
  return total + group + current;
}

const EN_CARDINALS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
  eighteen: 18, nineteen: 19, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
  seventy: 70, eighty: 80, ninety: 90,
};
const EN_ORDINALS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30,
};

/** "two hundred and fifty" is 250, "twenty-five thousand" is 25,000, "twenty-first" is 21. */
function wordValue(phrase: string): number {
  let total = 0;
  let current = 0;
  for (const word of phrase.toLowerCase().split(/[\s,-]+/)) {
    if (word === "a") current = 1;
    else if (word === "hundred") current = (current || 1) * 100;
    else if (word === "thousand" || word === "million" || word === "billion") {
      total += (current || 1) * (word === "thousand" ? 1e3 : word === "million" ? 1e6 : 1e9);
      current = 0;
    } else current += EN_CARDINALS[word] ?? EN_ORDINALS[word] ?? 0;
  }
  return total + current;
}

function daysIn(month: number, year: number | null): number {
  // Without a year, 29 February may still be meant.
  if (month === 2) return year === null || (year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0)) ? 29 : 28;
  return [4, 6, 9, 11].includes(month) ? 30 : 31;
}

const weekdayOf = (year: number, month: number, day: number) => new Date(Date.UTC(year, month - 1, day)).getUTCDay();

/** A date, or null when there is no such day (its digits are then checked as numbers). */
function date(year: number | null, month: number, day: number, weekday: number | null = null): Detail | null {
  if (!(month >= 1 && month <= 12 && day >= 1 && day <= daysIn(month, year))) return null;
  return { kind: "date", year, month, day, weekday };
}

const dayOfMonth = (value: number): Detail | null => (value >= 1 && value <= 31 ? { kind: "day", day: value } : null);
const monthOf = (name: string) => MONTHS.indexOf(name.slice(0, 3).toLowerCase()) + 1;
const weekdayEn = (name: string | undefined) => (name ? WEEKDAYS_EN.indexOf(name.slice(0, 3).toLowerCase()) : null);
const weekdayKo = (name: string | undefined) => (name ? WEEKDAYS_KO.indexOf(name) : null);
const yearOf = (raw: string | undefined) => (raw === undefined ? null : raw.length === 2 ? 2000 + Number(raw) : Number(raw));
/** May and March are words too; they count in lower case only where nothing else could be meant. */
const isVerbMonth = (name: string) => /^(?:may|march)$/.test(name);

/** The weekdays from one to another, round the end of the week if need be: Fri–Mon is Fri, Sat, Sun, Mon. */
function weekdays(from: number, to: number): number[] {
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
function link(written: string, folded: string): Detail {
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
function isDomain(host: string, tld: string): boolean {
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

function phone(raw: string): Detail | null {
  const digits = raw.replace(/\D/g, "");
  // "2026-2027" is a range of years, not a number to call.
  if (digits.length < 7 || digits.length > 15 || /^(?:19|20|21)\d\d-(?:19|20|21)\d\d$/.test(raw)) return null;
  return { kind: "phone", digits, international: raw.startsWith("+") };
}

function amount(value: number, currencies: readonly string[] | undefined): Detail {
  return { kind: "amount", value, currencies: currencies ?? null };
}

/** The kind of value an unknown token's name asks for: {{confirm:sale_price}} an amount, {{end_date}} a date. */
function tokenKind(token: string): ClaimKind {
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
const SIGN_GAP = String.raw`(?:[\s\p{Extended_Pictographic}*_~·•]{0,8}|[^\S\n]?-[^\S\n]?)`;
const WORD_GAP = String.raw`(?:(?:[^\S\n]|[\p{Extended_Pictographic}*_~·•]){0,8}|[^\S\n]?-[^\S\n]?)`;
const SIGN_AFTER = new RegExp(String.raw`^${SIGN_GAP}(?:([%‰])|(¢)|(${SYMBOL}|\p{Sc}))`, "u");
const WORD_AFTER = new RegExp(
  String.raw`^${WORD_GAP}(?:(${PERCENT})|(cents?(?![A-Za-z]))|(${CODE})(?![A-Za-z])|((?:${EN_CURRENCY})(?:s|es)?)(?![A-Za-z])|(${KO_CURRENCY_AFTER_DIGITS}))`,
  "iu",
);
const SIGN_BEFORE = new RegExp(String.raw`(?:(%)|(${SYMBOL}|\p{Sc}))${SIGN_GAP}$`, "u");
const WORD_BEFORE = new RegExp(String.raw`(?<![A-Za-z])(${CODE}|Rs\.?)${WORD_GAP}$`, "u");

/**
 * A number with a unit beside it is a percentage or an amount, never a plain
 * number, which any digit in a cited fact would back.
 */
function withUnit(match: RegExpExecArray, value: number): Detail | null {
  const end = match.index + match[0].length;
  const after = match.input.slice(end, end + 24);
  const sign = SIGN_AFTER.exec(after);
  if (sign?.[1]) return { kind: "percent", value: sign[1] === "‰" ? value / 10 : value };
  if (sign?.[2]) return amount(value / 100, undefined);
  if (sign?.[3]) return amount(value, SYMBOLS[sign[3]] ?? [sign[3]]);
  const word = WORD_AFTER.exec(after);
  if (word?.[1]) return { kind: "percent", value };
  if (word?.[2]) return amount(value / 100, undefined);
  if (word?.[3]) return amount(value, [word[3].toUpperCase()]);
  if (word?.[4]) return amount(value, currencyWord(word[4]));
  if (word?.[5]) return amount(value, KO_CURRENCIES[word[5]]);
  const before = match.input.slice(Math.max(0, match.index - 16), match.index);
  const signBefore = SIGN_BEFORE.exec(before);
  if (signBefore?.[1]) return { kind: "percent", value };
  if (signBefore?.[2]) return amount(value, SYMBOLS[signBefore[2]] ?? [signBefore[2]]);
  const code = WORD_BEFORE.exec(before)?.[1];
  if (code) return amount(value, /^rs/i.test(code) ? SYMBOLS["₨"] : [code.toUpperCase()]);
  return null;
}

// ---------------------------------------------------------------- passes

interface Pass {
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
const RANGE = String.raw`(?:[-–—]|[^\S\n]*[~〜][^\S\n]*|[^\S\n]+to[^\S\n]+)`;

/**
 * In order: each pass hides what it claims from the passes after it, so a
 * token is reported once, as its most specific kind.
 */
const PASSES: Pass[] = [
  // Placeholders for a checklist field hold no claims; lib/facts/placeholders.ts shows them
  // as chips and flags them as missing. Any other {{...}} token is claimed by the last pass,
  // and so is one written with lookalike or invisible characters, which nothing would resolve.
  { pattern: new RegExp(String.raw`\{\{confirm:(?:${CHECKLIST_FIELDS.join("|")})\}\}`, "g"), exact: true },

  // Links with a scheme first, so one with a user name ("https://shop@evil.com") is not read as an email.
  // Without an ASCII host ("https://예시.한국"), the whole run is the link.
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])https?:\/\/(?:${URL_CHAR}*${URL_END}${LINK_END}|[^\s]+)`, "giu"),
    claim: (m, written) => link(written, m[0]),
  },
  // Emails before bare domains, so their domain is not read as a link of its own.
  // A lookalike "@" (﹫) makes an address that only looks right.
  {
    pattern: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?![A-Za-z0-9-])/g,
    claim: (m, written) => ({
      kind: "url",
      key: written.toLowerCase() === m[0].toLowerCase() ? `mailto:${m[0].toLowerCase()}` : null,
      host: null,
      scheme: null,
    }),
  },
  {
    pattern: new RegExp(String.raw`(?<![\p{L}\p{M}\p{N}.@/\-])www\.(?:${LABEL}\.)+(?:${TLD})(?::\d{1,5})?(?:[/?#]${URL_REST})?${LINK_END}`, "giu"),
    claim: (m, written) => link(written, m[0]),
  },
  // A bare domain: with a path it is a link whatever it ends in; without one, only with a real top-level domain.
  {
    pattern: new RegExp(
      String.raw`${DOMAIN_START}(?<host>(?:${LABEL}\.)+(?<tld>${TLD}))(?::\d{1,5})?(?<path>\/${URL_REST})?${LINK_END}`,
      "gu",
    ),
    claim: (m, written) => {
      const { host = "", tld = "", path } = m.groups ?? {};
      if (path !== undefined) return link(written, m[0]);
      // A Chinese or Japanese sentence ends in 。, so "…しました。ストア…" is two sentences, not a domain.
      if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}][。｡]/u.test(written)) return null;
      return isDomain(host, tld) ? link(written, m[0]) : null;
    },
  },

  // The one stock phrase allowed without a fact. After links, so it stays part of one; not as a price ("$24/7").
  { pattern: /(?<![\d/]|\p{Sc}\s?)24\/7(?![\d/%])/gu },

  // The end of a range of days, which has the month of the start: "March 1–31", "3월 1일~31일", "3월 1~31일".
  // Before the dates, which would hide the start. A smaller number after one is no end ("March 31 - 5 stores").
  {
    pattern: new RegExp(String.raw`(?<=(?<![a-z])${MONTH_NAME}\s*(\d{1,2})${ORDINAL}${RANGE})(\d{1,2})${ORDINAL}(?![\d:])${YEAR_AFTER}`, "gi"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(yearOf(m[4]), monthOf(m[1]!), Number(m[3])) : null),
  },
  {
    pattern: new RegExp(String.raw`(?<=(\d{1,2})\s?월\s?(\d{1,2})\s?일?${RANGE})(\d{1,2})\s?일`, "g"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(null, Number(m[1]), Number(m[3])) : null),
  },
  {
    pattern: new RegExp(String.raw`(?<!\d)(\d{1,2})\s?월\s?(\d{1,2})(?=${RANGE}(\d{1,2})\s?일)`, "g"),
    claim: (m) => (Number(m[3]) > Number(m[2]) ? date(null, Number(m[1]), Number(m[2])) : null),
  },

  // Dates. 2027-03-31, 2027/3/31
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./–—-])(\d{4})([-/–—])(\d{1,2})\2(\d{1,2})(?![\d/]|[-–—]\d)${WEEKDAY_KO}`, "g"),
    claim: (m) => date(Number(m[1]), Number(m[3]), Number(m[4]), weekdayKo(m[5])),
  },
  // 2027.03.31, and "2027. 3. 31." as Intl writes it in Korean
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d\.)(\d{4})\.\s?(\d{1,2})\.\s?(\d{1,2})(?!\d)\.?${WEEKDAY_KO}`, "g"),
    claim: (m) => date(Number(m[1]), Number(m[2]), Number(m[3]), weekdayKo(m[4])),
  },
  // 2027년 3월 31일, 3월 31일(수)
  {
    pattern: new RegExp(String.raw`(?<!\d)(?:(\d{4})\s?년\s?)?(\d{1,2})\s?월\s?(\d{1,2})\s?일${WEEKDAY_KO}`, "g"),
    claim: (m) => date(yearOf(m[1]), Number(m[2]), Number(m[3]), weekdayKo(m[4])),
  },
  // March 31, 2027 / Mar. 31st / Wednesday, March 31
  {
    pattern: new RegExp(String.raw`(?<![a-z])${WEEKDAY_EN}${MONTH_NAME}\s*(\d{1,2})${ORDINAL}(?!\d)${YEAR_AFTER}`, "gi"),
    claim: (m) => date(yearOf(m[4]), monthOf(m[2]!), Number(m[3]), weekdayEn(m[1])),
  },
  // 31 March 2027 / 31st of March
  {
    pattern: new RegExp(String.raw`(?<![\da-z])${WEEKDAY_EN}(\d{1,2})${ORDINAL}\s*(?:of\s+)?${MONTH_NAME}${YEAR_AFTER}`, "gi"),
    claim: (m) => date(yearOf(m[4]), monthOf(m[3]!), Number(m[2]), weekdayEn(m[1])),
  },
  // Jan–Mar, March to May. After full dates, so "Mar 1–Apr 30" keeps its days.
  {
    pattern: new RegExp(String.raw`(?<![a-z])${MONTH_NAME}\s*(?:[-–—~]|to|through|thru|till|until)\s*${MONTH_WORD}`, "gi"),
    claim: (m) => (isVerbMonth(m[1]!) || isVerbMonth(m[2]!) ? null : { kind: "month", months: [monthOf(m[1]!), monthOf(m[2]!)] }),
  },
  // 3-31-2027, 3.31.2027, and day first when the first number cannot be a month: 31-3-2027
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./-])(\d{1,2})([-.])(\d{1,2})\2(\d{4})(?!\d|[.-]\d)${WEEKDAY_KO}`, "g"),
    claim: (m) => {
      const [first, second, year, weekday] = [Number(m[1]), Number(m[3]), Number(m[4]), weekdayKo(m[5])];
      return first > 12 ? date(year, second, first, weekday) : date(year, first, second, weekday);
    },
  },
  // 3/31, 3/31/2027, and day first when the first number cannot be a month: 31/3/2027
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[./-])(\d{1,2})\/(\d{1,2})(?:\/(\d{4}|\d{2}))?(?![\d/])${WEEKDAY_KO}`, "g"),
    claim: (m) => {
      const [first, second, year, weekday] = [Number(m[1]), Number(m[2]), yearOf(m[3]), weekdayKo(m[4])];
      return first > 12 ? date(year, second, first, weekday) : date(year, first, second, weekday);
    },
  },
  // 3.31(수): the weekday tells it apart from the decimal 3.31.
  {
    pattern: /(?<!\d)(?<!\d\.)(\d{1,2})\.(\d{1,2})\s?\(([일월화수목금토])(?:요일)?\)/g,
    claim: (m) => date(null, Number(m[1]), Number(m[2]), weekdayKo(m[3])),
  },
  // March first, Wednesday, March thirty-first. Ordinal words only: "in March two stores open" is no date.
  {
    pattern: new RegExp(String.raw`(?<![a-z])${WEEKDAY_EN}(${MONTH_WORD})[^\S\n]+(?:the[^\S\n]+)?(${EN_ORDINAL_DAY})(?![a-z-])`, "gi"),
    claim: (m) => (isVerbMonth(m[2]!) ? null : date(null, monthOf(m[2]!), wordValue(m[4]!), weekdayEn(m[1]))),
  },
  // The first of April, the twenty-first of March.
  {
    pattern: new RegExp(String.raw`(?<![a-z])(${EN_ORDINAL_DAY})[^\S\n]+of[^\S\n]+${MONTH_NAME}`, "gi"),
    claim: (m) => date(null, monthOf(m[2]!), wordValue(m[1]!)),
  },

  // Weekdays with no date: Mon–Fri, Friday to Sunday, 월~금, 금요일까지. Abbreviations count
  // only in a range or a list, or capitalised where they are no word ("Fri"), since "sat",
  // "sun" and "wed" are words.
  {
    pattern: new RegExp(
      String.raw`(?<![a-z])(${DAY_EN})s?\.?(?:\s*[-–—~〜]\s*|\s+(?:to|through|thru|till|until)\s+)(${DAY_EN})s?(?![a-z])`,
      "gi",
    ),
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayEn(m[1])!, weekdayEn(m[2])!) }),
  },
  {
    pattern: /(?<![가-힣0-9])([일월화수목금토])(?:요일)?\s*[-~–—〜]\s*([일월화수목금토])(?:요일|(?![가-힣]))/g,
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayKo(m[1])!, weekdayKo(m[2])!) }),
  },
  // Sat & Sun, Mon, Wed, Fri; 토·일, 월/수/금.
  {
    pattern: new RegExp(
      String.raw`(?<![A-Za-z\u1680])(?:${DAY_EN_CAPITAL})s?\.?(?:[^\S\n]*(?:&|and|,|\/|\+)[^\S\n]*(?:${DAY_EN_CAPITAL})s?\.?)+(?![A-Za-z\u1680])`,
      "g",
    ),
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(/Sun|Mon|Tue|Wed|Thu|Fri|Sat/g)].map(([day]) => weekdayEn(day)!) }),
  },
  {
    pattern: /(?<![가-힣0-9])[일월화수목금토](?:요일)?(?:\s?[·・/]\s?[일월화수목금토](?:요일)?)+(?![가-힣])/g,
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(/([일월화수목금토])(?:요일)?/g)].map(([, day]) => weekdayKo(day)!) }),
  },
  { pattern: /(?<![a-z\u1680])(sun|mon|tues|wednes|thurs|fri|satur)days?(?![a-z\u1680])/gi, claim: (m) => ({ kind: "weekday", days: [weekdayEn(m[1])!] }) },
  // Not "Mon amie": a lower-case word after it makes it French.
  {
    pattern: /(?<![A-Za-z'’\u1680])(Mon(?![^\S\n]+[a-zà-ÿ])|Tues?|Thur?s?|Fri|MON|TUES?|THU(?:RS?)?|FRI)\.?(?![A-Za-z'’\u1680])/g,
    claim: (m) => ({ kind: "weekday", days: [weekdayEn(m[1])!] }),
  },
  { pattern: /(?<![가-힣])([일월화수목금토])요일/g, claim: (m) => ({ kind: "weekday", days: [weekdayKo(m[1])!] }) },
  // (금) on its own, as in "~ (금) 마감".
  { pattern: /\(([일월화수목금토])\)/g, claim: (m) => ({ kind: "weekday", days: [weekdayKo(m[1])!] }) },
  // A month with no day: "ends in March", "until april". May and March only capitalised after a preposition.
  {
    pattern: /(?<![A-Za-z\u1680])(january|february|march|april|may|june|july|august|september|october|november|december)(?![A-Za-z\u1680])/gi,
    claim: (m) => {
      const name = m[1]!;
      if (isVerbMonth(name.toLowerCase()) && (name[0] !== "M" || !BEFORE_MONTH.test(m.input.slice(0, m.index)))) return null;
      return { kind: "month", months: [monthOf(name)] };
    },
  },
  // Abbreviated after a word that asks for a date: "ends Dec.", "until Sept".
  {
    pattern: /(?<=(?:^|[^A-Za-z])(?:[Uu]ntil|[Tt]ill|[Tt]hru|[Tt]hrough|[Bb]y|[Ee]nds?|[Ee]nding|[Bb]efore|[Aa]fter|[Ss]ince|[Dd]uring|[Ii]n)[^\S\n]+)(Jan|Feb|Apr|Jun|Jul|Aug|Sept?|Oct|Nov|Dec)\.?(?![A-Za-z'’])/g,
    claim: (m) => ({ kind: "month", months: [monthOf(m[1]!)] }),
  },
  // 3월까지, 1~3월 (not 3개월, a number of months).
  {
    pattern: /(?<![\d.,])(\d{1,2})(?:\s?[-~–—〜]\s?(\d{1,2}))?\s?월(?!요일)/g,
    claim: (m) => {
      const months = [m[1], m[2]].filter((raw) => raw !== undefined).map(Number);
      return months.every((month) => month >= 1 && month <= 12) ? { kind: "month", months } : null;
    },
  },
  // 삼월, 시월 (not 구월동, a place).
  {
    pattern: new RegExp(`(?<![가-힣])(${Object.keys(KO_MONTH_WORDS).join("|")})월(?=$|[^가-힣]|까지|에|부터|말|초|중|한정|의|은|는|이|도|을|를)`, "g"),
    claim: (m) => ({ kind: "month", months: [KO_MONTH_WORDS[m[1]!]!] }),
  },
  // A day of the month on its own: "until the 31st", "31일까지". Not "on the 2nd floor" or "30일 무료" (30 days).
  {
    pattern:
      /(?<=(?:^|[^A-Za-z])(?:[Uu]ntil|[Tt]ill|[Bb]y|[Bb]efore|[Aa]fter|[Ff]rom|[Oo]n|[Ee]nds?|[Ee]nding|[Tt]hrough|[Tt]hru|[Ss]tarts?|[Ss]tarting)[^\S\n]+the[^\S\n]+)(\d{1,2})(?:st|nd|rd|th)(?![A-Za-z])(?![^\S\n]+[a-z])/g,
    claim: (m) => dayOfMonth(Number(m[1])),
  },
  // Not a span of days: 구매 후 14일까지 (within 14 days of buying), 최대 30일까지.
  { pattern: /(?<![\d.,~–—-])(?<!(?:후|최대|최소|약|내)\s?)(\d{1,2})\s?일(?=\s?(?:까지|부터|마감))/g, claim: (m) => dayOfMonth(Number(m[1])) },

  // Phone numbers. +82 2-555-0142, +1 (555) 014-2000, +44 20 7946 0958
  {
    pattern: /(?<![\w+])\+\d{1,3}[\s.-]?(?:\(\d{1,4}\)[\s.-]?)?\d{1,4}([\s.-])\d{2,4}(?:\1\d{2,4}){0,2}(?!\d)/g,
    claim: (m) => phone(m[0]),
  },
  { pattern: /(?<![\w+])\+\d{8,15}(?!\d)/g, claim: (m) => phone(m[0]) },
  // (555) 014-2000, (02) 555-0142
  { pattern: /(?<![\d)])\(\d{2,4}\)\s?\d{3,4}[\s.-]?\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },
  // 02-555-0142, 010-1234-5678, 555.014.2000, and with spaces after a trunk 0: 010 1234 5678
  { pattern: /(?<![\d+])(?<!\d[.-])\d{2,4}([.-])\d{3,4}\1\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },
  { pattern: /(?<![\d+.,])0\d{1,2} \d{3,4} \d{4}(?![\d.,])/g, claim: (m) => phone(m[0]) },
  // 555-0142, 1588-1234
  { pattern: /(?<![\d+])(?<!\d[.-])\d{3,4}-\d{4}(?!\d|[.-]\d)/g, claim: (m) => phone(m[0]) },

  // Ranges. "10–50%", "20~30만원", "10 to 20 dollars": the first number takes the second's unit and magnitude.
  {
    pattern: new RegExp(
      String.raw`${NUMBER_START}(${NUM})(?=${RANGE}(?:${NUM})([kKMB]|[백천만억]+)?[^\S\n]?(?:(${PERCENT})|(${KO_CURRENCY_AFTER_DIGITS})|(${CODE})(?![A-Za-z])|((?:${EN_CURRENCY})s?)(?![A-Za-z])|([€£$₩¥])))`,
      "gu",
    ),
    claim: (m) => {
      const [, first = "", magnitude, percent, korean, code, word, symbol] = m;
      const value = magnitude === undefined ? number(first) : /[백천만억]/.test(magnitude) ? koreanValue(first + magnitude) : number(first) * scale(magnitude);
      if (percent !== undefined) return { kind: "percent", value };
      if (korean !== undefined) return amount(value, KO_CURRENCIES[korean]);
      if (code !== undefined) return amount(value, [code.toUpperCase()]);
      return word !== undefined ? amount(value, currencyWord(word)) : amount(value, SYMBOLS[symbol!]);
    },
  },
  // "$39–50", "₩10,000~20,000": the second number has the first's symbol.
  {
    pattern: new RegExp(String.raw`(?<=(?<![A-Za-z])(${SYMBOL})[^\S\n]?(?:${NUM})(?:${SCALE})?${RANGE})(${NUM})(${SCALE})?(?![\d%])`, "gu"),
    claim: (m) => amount(number(m[2]!) * scale(m[3]), SYMBOLS[m[1]!]),
  },

  // €39,99 and £39·99: a decimal comma or raised point beside a currency symbol.
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${SYMBOL})[^\S\n]?(\d+)[,·](\d{2})(?![\d,])`, "g"),
    claim: (m) => amount(Number(`${m[2]}.${m[3]}`), SYMBOLS[m[1]!]),
  },
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(\d+)[,·](\d{2})(?![\d,])[^\S\n]?([€£$₩¥])`, "g"),
    claim: (m) => amount(Number(`${m[1]}.${m[2]}`), SYMBOLS[m[3]!]),
  },
  // Amounts. $39.99, US$39, ₩39,000, $1.5M, ₩10만
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${SYMBOL})[^\S\n]?(${KO_COMPOUND}(?:\s?(?:${NUM}))?|${NUM})(${SCALE})?`, "g"),
    claim: (m) => amount(koreanValue(m[2]!) * scale(m[3]), SYMBOLS[m[1]!]),
  },
  // USD 39, KRW 39,000, SGD 39,000, Rs. 499
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${CODE}|Rs\.?)\s?(${NUM})(${SCALE})?`, "g"),
    claim: (m) => amount(number(m[2]!) * scale(m[3]), m[1]!.startsWith("Rs") ? SYMBOLS["₨"] : [m[1]!.toUpperCase()]),
  },
  // 39,000원, 3만 9천원, 1.5만원, 3만 원, 39달러
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(?:${KO_COMPOUND}(?:\s?(?:${NUM}))?|(?:${NUM}))\s?(${KO_CURRENCY_AFTER_DIGITS})`, "g"),
    claim: (m) => amount(koreanValue(m[0]), KO_CURRENCIES[m[1]!]),
  },
  // 39 USD
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(${SCALE})?\s?(${CODE})(?![A-Za-z])`, "g"),
    claim: (m) => amount(number(m[1]!) * scale(m[2]), [m[3]!.toUpperCase()]),
  },
  // 20 dollars, 5,000 won, 20 bucks, 20 US dollars
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(${SCALE})?(?:[^\S\n]|-)?(?:${COUNTRY_ADJECTIVE}[^\S\n]+)?(${EN_CURRENCY})s?(?![a-z])`, "gi"),
    claim: (m) => amount(number(m[1]!) * scale(m[2]), currencyWord(m[3]!)),
  },
  // 50 cents, 50¢
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})[^\S\n]?(?:¢|[Cc]ents?(?![A-Za-z]))`, "g"),
    claim: (m) => amount(number(m[1]!) / 100, undefined),
  },
  // 39 €, 39$
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})\s?([€£$₩¥])`, "g"),
    claim: (m) => amount(number(m[1]!), SYMBOLS[m[2]!]),
  },

  // Percentages. 20%, 20 %, 20 percent, 20-percent, 20 pct, 20퍼센트, 20프로 (not 20프로젝트)
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM})(?:\s{0,3}|-)(?:${PERCENT})`, "g"),
    claim: (m) => ({ kind: "percent", value: number(m[1]!) }),
  },
  // XX%: Roman numerals as a percentage.
  { pattern: /(?<![A-Za-z])([IVXLCDM]{1,6})[^\S\n]?%/g, claim: (m) => ({ kind: "percent", value: romanValue(m[1]!) }) },

  // Numbers in words. Half price, half off and half the price are 50%, and so are ½ price, 반값 and 반액.
  {
    pattern: /(?<![A-Za-z\d.])(?:half|0\.5)[\s-]+(?:the\s+)?(?:price|off)(?![A-Za-z])/gi,
    claim: (_, written) => (/^(?:half|½)/i.test(written) ? { kind: "percent", value: 50 } : null),
  },
  { pattern: /(?<![가-힣])(?:반값|반액|절반\s?(?:가격|값))/g, claim: () => ({ kind: "percent", value: 50 }) },
  // A dozen, half a dozen, two dozen.
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z'’])(a|one|half\s+a|${EN_UNDER_100})\s+dozen(?![A-Za-z])`, "gi"),
    claim: (m) => ({ kind: "number", value: /^half/i.test(m[1]!) ? 6 : wordValue(m[1]!.replace(/^one$/i, "a")) * 12 }),
  },
  // Fifty percent, twenty dollars, two days, three hundred, a million, zero percent.
  {
    pattern: new RegExp(
      String.raw`(?<![A-Za-z'’])(${EN_NUMBER}|zero)(?:[\s-]*(%|per\s?cent(?![a-z])|pct(?![a-z]))|[\s-]+(${EN_CURRENCY})s?(?![a-z]))?(?![A-Za-z])`,
      "gi",
    ),
    claim: (m) => {
      const value = wordValue(m[1]!);
      if (m[2] !== undefined) return { kind: "percent", value };
      if (m[3] !== undefined) return amount(value, currencyWord(m[3]));
      const unit = withUnit(m, value);
      if (unit) return unit;
      // "Zero waste" is no claim; zero counts beside a unit.
      if (/^zero$/i.test(m[1]!)) return null;
      const after = m.input.slice(m.index + m[0].length);
      // "One" alone is a pronoun ("buy one, get one free"); it counts before a unit.
      if (/^one$/i.test(m[1]!)) return ONE_UNIT.test(after) ? { kind: "number", value } : null;
      const before = m.input.slice(Math.max(0, m.index - 16), m.index);
      // A hundred or more is a claim on its own: "a thousand members", "two million fans".
      return value >= 100 || COUNT_AFTER.test(after) || COUNT_BEFORE.test(before) ? { kind: "number", value } : null;
    },
  },
  // 만 원, 삼만원, 오천 원, 이십 퍼센트, 오십 프로.
  {
    pattern: new RegExp(String.raw`(?<![가-힣])(${KO_SINO})\s?(?:(${KO_CURRENCY})|(${KO_PERCENT}))`, "g"),
    claim: (m) => {
      // A lone digit word is usually part of another word: 사원 (employee), 구원 (rescue), 이 프로 (this show).
      const magnitude = /[십백천만억]/.test(m[1]!);
      if (m[2] !== undefined) return magnitude ? amount(koreanValue(m[1]!), KO_CURRENCIES[m[2]]) : null;
      return magnitude || m[3] === "퍼센트" ? { kind: "percent", value: koreanValue(m[1]!) } : null;
    },
  },
  // 백 명, 천 개, 삼백명, 이십 년.
  {
    pattern: new RegExp(String.raw`(?<![가-힣\d.,])(${KO_SINO})(\s?)(${KO_SINO_COUNTERS})(?:(?![가-힣])|(?=${KO_AFTER_COUNTER}))`, "g"),
    claim: (m) => {
      const [, numeral = "", space] = m;
      if (!/[십백천만억]/.test(numeral)) return null;
      // A lone 십, 백, 천 or 만 glued to a counter is usually a word: 만개 (in full bloom), 십분 (fully), 백분율.
      return numeral.length === 1 && !space ? null : { kind: "number", value: koreanValue(numeral) };
    },
  },
  // 천만 관객, 백만 고객: a large round number as a word of its own. Not 천만에요 or 억만장자, glued to the next
  // word, nor 오만 (arrogance) or 이만 ("that's all"), which have no 십, 백 or 천.
  { pattern: /(?<![가-힣\d.,])[일이삼사오육칠팔구]*[십백천][일이삼사오육칠팔구십백천]*[만억](?=\s)/g, claim: (m) => ({ kind: "number", value: koreanValue(m[0]) }) },
  // 두 가지, 세 달, 한 달, 열두 개, 스무 명, 서른 명.
  {
    pattern: new RegExp(
      String.raw`(?<![가-힣])((?:${Object.keys(KO_NATIVE_TENS).join("|")})?(?:${Object.keys(KO_NATIVE).join("|")})|${Object.keys(KO_NATIVE_TENS).join("|")})\s?(${KO_NATIVE_COUNTERS})`,
      "g",
    ),
    claim: (m) => {
      const [, numeral = "", counter = ""] = m;
      if (numeral === "한" && KO_SET_PHRASES.has(counter)) return null;
      if (KO_PEOPLE_COUNTERS.has(counter)) {
        const after = m.input.slice(m.index + m[0].length);
        const before = m.input.slice(Math.max(0, m.index - 8), m.index);
        if (!KO_LIMIT_AFTER.test(after) && !KO_LIMIT_BEFORE.test(before)) return null;
      }
      const tens = Object.keys(KO_NATIVE_TENS).find((word) => numeral.startsWith(word));
      return { kind: "number", value: (tens ? KO_NATIVE_TENS[tens]! : 0) + (KO_NATIVE[numeral.slice(tens?.length ?? 0)] ?? 0) };
    },
  },
  // 이틀 (two days), 사흘 (three days).
  { pattern: new RegExp(`(?<![가-힣])(${Object.keys(KO_DAYS).join("|")})`, "g"), claim: (m) => ({ kind: "number", value: KO_DAYS[m[1]!]! }) },
  // A hashtag in one lower-case run: #fiftypercentoff, #halfprice, #savetwentydollars, #twodaysleft. The number
  // starts the tag or follows a word that asks for one, so #weightoff, #someoneday and #oneoff are no claims.
  {
    pattern: new RegExp(
      String.raw`(?<=#(?:save|get|take|extra|only|just|upto|over|first|last|sale|enjoy)?)(?:half(?:price|off)|((?:${EN_TENS})(?:${EN_ONES})?|${EN_TEENS}|${EN_ONES})(?:(percent|pct)|(dollars?|bucks?|euros?|won)|days?|nights?|weeks?|months?|years?|hours?|items?))`,
      "giu",
    ),
    claim: (m) => {
      const [, numeral, percent, money] = m;
      if (numeral === undefined) return { kind: "percent", value: 50 };
      const value = wordValue(numeral.replace(new RegExp(String.raw`^(${EN_TENS})`, "i"), "$1 "));
      if (percent !== undefined) return { kind: "percent", value };
      return money !== undefined ? amount(value, currencyWord(money)) : { kind: "number", value };
    },
  },

  // Every other number. Magnitudes first, so "3만" is 30,000 and "10k" is 10,000. A unit
  // beside one that the passes above did not take ("$  49", "%50") still makes it money or a percentage.
  {
    pattern: new RegExp(String.raw`${NUMBER_START}${KO_COMPOUND}`, "g"),
    claim: (m) => withUnit(m, koreanValue(m[0])) ?? { kind: "number", value: koreanValue(m[0]) },
  },
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])${NUMBER_START}(${NUM})(${SCALE})`, "g"),
    claim: (m) => withUnit(m, number(m[1]!) * scale(m[2])) ?? { kind: "number", value: number(m[1]!) * scale(m[2]) },
  },
  // The catch-all: whatever digits are left, glued to letters or not (#Sale2027, 3가지, 1st).
  {
    pattern: new RegExp(String.raw`(${NUM})(?:(?:st|nd|rd|th)(?![A-Za-z]))?`, "g"),
    claim: (m) => withUnit(m, number(m[1]!)) ?? { kind: "number", value: number(m[1]!) },
  },
  // Any other number sign (a Kaktovik or Han digit, a leftover superscript): a number nothing can back.
  { pattern: /(?![\u00B2\u00B3\u00B9\u2070-\u2089])[\p{No}\p{Nl}]+/gu, claim: () => ({ kind: "number", value: Number.NaN }) },

  // A token no one can resolve ({{confirm:sale_price}}, {{price}}) would be published as written.
  // Last, so the claims inside a malformed one are still read on their own.
  { pattern: /\{\{[^{}\n]{0,100}\}\}/g, claim: (_, written) => ({ kind: "token", as: tokenKind(written) }) },
];

/** A private-use character (U+E000) that no pattern matches, put over what a pass has already read. */
const FILLER = String.fromCharCode(0xe000);

// Direction controls reorder what follows them: after U+202E, "%05" says 5% and shows "50%", and "ur.lived" shows "devil.ru".
// The right-to-left marks only matter beside right-to-left letters, which English and Korean copy has none of.
const DIRECTION_CONTROLS = /[\u202A-\u202E\u2066-\u2069]/gu;
const DIRECTION_CONTROLS_AND_MARKS = /[\u200F\u061C\u202A-\u202E\u2066-\u2069]/gu;
const RIGHT_TO_LEFT = /[\p{Script=Hebrew}\p{Script=Arabic}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/** The text that direction controls reorder, from the first to the last, out to the spaces around it. */
function reordered(original: string): Claim | null {
  const controls = [...original.matchAll(RIGHT_TO_LEFT.test(original) ? DIRECTION_CONTROLS : DIRECTION_CONTROLS_AND_MARKS)];
  if (controls.length === 0) return null;
  let start = controls[0]!.index;
  let end = controls[controls.length - 1]!.index + 1;
  while (start > 0 && !/\s/.test(original[start - 1]!)) start -= 1;
  while (end < original.length && !/\s/.test(original[end]!)) end += 1;
  const text = original.slice(start, end);
  const as: ClaimKind = /[\p{L}\p{N}]\.\p{L}/u.test(text) ? "url" : /[%٪]/u.test(text) ? "percent" : /\p{Sc}/u.test(text) ? "amount" : "number";
  return { kind: "reordered", as, text, start, end };
}

function read(original: string): Claim[] {
  const { text: normal, from, to } = normalise(original);
  let text = normal;
  const claims: Claim[] = [];
  for (const { pattern, claim, exact } of PASSES) {
    let masked = "";
    let last = 0;
    for (const match of text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (end === start) continue;
      const [first, after] = [from[start]!, to[end - 1]!];
      const written = original.slice(first, after);
      if (exact && written !== match[0]) continue;
      const detail = claim ? claim(match, written) : null;
      if (claim && !detail) continue;
      if (detail) claims.push({ ...detail, text: written, start: first, end: after });
      masked += text.slice(last, start) + FILLER.repeat(end - start);
      last = end;
    }
    text = masked + text.slice(last);
  }
  const shown = reordered(original);
  if (shown) claims.push(shown);
  return claims.sort((a, b) => a.start - b.start);
}

/**
 * The post's link field, as one link: whatever it holds is where the post sends people,
 * so it is parsed whole rather than searched for something link-like.
 */
function readLink(original: string): Claim[] {
  const written = original.trim();
  if (!written) return [];
  const start = original.indexOf(written);
  return [{ ...link(written, normalise(written).text), text: written, start, end: start + written.length }];
}

/**
 * Every claim-like token in one text, in order. Placeholder tokens for a
 * checklist field, like {{confirm:promo_end_date}}, are skipped. Any other
 * {{...}} token is returned too, as the kind its name suggests ("number" when
 * nothing fits); nothing backs it, so a caller flags it like any unbacked claim.
 */
export function extractClaims(text: string): { kind: ClaimKind; text: string; start: number; end: number }[] {
  return read(text).map((claim) => ({ kind: reportedKind(claim), text: claim.text, start: claim.start, end: claim.end }));
}

// ---------------------------------------------------------------- matching

interface KnownDate {
  year: number | null;
  month: number;
  day: number;
}

interface Index {
  /** Every number anywhere in the cited facts and typed values, however it is written. */
  numbers: number[];
  /** What can back an amount: amounts, the plain numbers of prices and typed values, and the facts' own values. */
  amounts: { value: number; currencies: readonly string[] | null }[];
  percents: number[];
  dates: KnownDate[];
  /** Weekdays, months and days of the month a fact or typed value names ("Mon–Sat", "until March", "until the 31st"). */
  weekdays: Set<number>;
  months: Set<number>;
  days: Set<number>;
  phones: { digits: string; international: boolean }[];
  /** Normalised links, and the hosts a bare domain may match, each with the schemes written (null for none). */
  urls: Map<string, Set<string | null>>;
  hosts: Map<string, Set<string | null>>;
}

function remember(links: Map<string, Set<string | null>>, key: string, scheme: string | null) {
  links.set(key, (links.get(key) ?? new Set()).add(scheme));
}

/** Schemes differ only when both links name one: example.com/sale is https://example.com/sale, but http:// is not. */
function schemeFits(known: Set<string | null> | undefined, scheme: string | null): boolean {
  return known !== undefined && (scheme === null || known.has(null) || known.has(scheme));
}

/** Half a cent. */
const same = (a: number, b: number) => Math.abs(a - b) < 0.005;

const agree = (a: readonly string[] | null, b: readonly string[] | null) => !a || !b || a.some((currency) => b.includes(currency));

function isoDate(value: string | null): KnownDate | null {
  // By pattern, not new Date(), which would move the day with the time zone.
  const match = value ? /^(\d{4})-(\d{2})-(\d{2})/.exec(value) : null;
  return match ? { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) } : null;
}

const EN_NUMBER_WORDS: Record<string, number> = { ...EN_CARDINALS, hundred: 100, thousand: 1000, dozen: 12, first: 1, second: 2, third: 3 };

// Korean native numerals count only before a counter word ("세 달", "두 가지"),
// so a syllable inside another word ("세일") is not read as a number.
const KO_NUMBER_WORDS: Record<string, number> = {
  한: 1, 하나: 1, 두: 2, 둘: 2, 세: 3, 셋: 3, 네: 4, 넷: 4, 다섯: 5, 여섯: 6, 일곱: 7, 여덟: 8, 아홉: 9, 열: 10,
};
// No 일: native numerals rarely count days, and "세일" (sale) would read as three.
const KO_COUNTERS = "달|개월|가지|개|명|번|시간|주|해|장|권|병|잔|분";

/**
 * Numbers a fact writes as words. A fact read as "the first three months"
 * backs copy written natively as "첫 3개월", and "세 달" backs "3 months".
 */
function numberWords(text: string): number[] {
  const found: number[] = [];
  for (const [, word] of text.toLowerCase().matchAll(/(?<![a-z])([a-z]+)(?![a-z])/g)) {
    const value = EN_NUMBER_WORDS[word!];
    if (value !== undefined) found.push(value);
  }
  const korean = new RegExp(`(?<![가-힣])(${Object.keys(KO_NUMBER_WORDS).join("|")})\\s?(?:${KO_COUNTERS})`, "g");
  for (const [, word] of text.matchAll(korean)) found.push(KO_NUMBER_WORDS[word!]!);
  for (const [, word] of text.matchAll(new RegExp(`(?<![가-힣])(${Object.keys(KO_DAYS).join("|")})`, "g"))) found.push(KO_DAYS[word!]!);
  return found;
}

/**
 * `plain` says what a plain number in the text may back besides a number: an
 * amount in the given currencies (null for any) when the text is a price, names
 * a currency, or was typed in; nothing more otherwise, so "Valid for 30 days"
 * does not back "$30".
 */
function addText(index: Index, text: string, claims: Claim[], plain: { currencies: readonly string[] | null } | null) {
  for (const claim of claims) {
    switch (claim.kind) {
      case "url":
        if (claim.key !== null) remember(index.urls, claim.key, claim.scheme);
        if (claim.key !== null && claim.host) remember(index.hosts, claim.host, claim.scheme);
        break;
      case "percent":
        index.percents.push(claim.value);
        index.numbers.push(claim.value);
        break;
      case "amount":
        index.amounts.push({ value: claim.value, currencies: claim.currencies });
        index.numbers.push(claim.value);
        break;
      case "date":
        index.dates.push({ year: claim.year, month: claim.month, day: claim.day });
        index.numbers.push(claim.month, claim.day, ...(claim.year === null ? [] : [claim.year]));
        break;
      case "weekday":
        for (const day of claim.days) index.weekdays.add(day);
        break;
      case "month":
        for (const month of claim.months) index.months.add(month);
        index.numbers.push(...claim.months);
        break;
      case "day":
        index.days.add(claim.day);
        index.numbers.push(claim.day);
        break;
      case "number":
        if (plain) index.amounts.push({ value: claim.value, currencies: plain.currencies });
        index.numbers.push(claim.value);
        break;
      case "phone":
        // As read, since the digit runs below may run on into what follows ("555-0142 24 hours").
        index.phones.push({ digits: claim.digits, international: claim.international });
        break;
      case "token":
      case "reordered":
        break;
    }
  }
  const { text: ascii } = normalise(text);
  // Every digit run as a number too, so "02-555-0142" backs a 555 and "Open 10-7" a 10 and a 7.
  for (const [raw] of ascii.matchAll(new RegExp(NUM, "g"))) index.numbers.push(number(raw));
  index.numbers.push(...numberWords(ascii));
  // Phone numbers in any layout ("02 555 0142" too), compared by their digits.
  for (const [raw] of ascii.matchAll(/\+?\(?\d[\d\s().-]*\d/g)) {
    index.phones.push({ digits: raw.replace(/\D/g, ""), international: raw.startsWith("+") });
  }
}

function buildIndex(known: Known): Index {
  const index: Index = {
    numbers: [],
    amounts: [],
    percents: [],
    dates: [],
    weekdays: new Set(),
    months: new Set(),
    days: new Set(),
    phones: [],
    urls: new Map(),
    hosts: new Map(),
  };
  for (const fact of known.facts) {
    const currency = fact.currency ? [fact.currency.toUpperCase()] : null;
    const written = read(fact.valueText);
    const money = fact.attribute === "price" || currency !== null;
    addText(index, fact.valueText, written, money ? { currencies: currency } : null);
    const value = fact.valueNumber;
    if (value !== null) {
      index.numbers.push(value);
      // A "20% off" fact does not back "$20", a "$20" fact does not back "20%", and a
      // "30-day trial" backs neither. What the valueText shows decides; failing that,
      // a price is an amount and a discount with no currency is a percentage.
      const asAmount = written.some((claim) => claim.kind === "amount" && same(claim.value, value));
      const asPercent = written.some((claim) => claim.kind === "percent" && same(claim.value, value));
      const isAmount = currency !== null || asAmount || (fact.attribute === "price" && !asPercent);
      const isPercent = !isAmount && (asPercent || fact.attribute === "discount");
      if (isAmount) index.amounts.push({ value, currencies: currency });
      if (isPercent) index.percents.push(value);
    }
    // A count in what the fact is about backs the same count in the copy: "Dozen roses" backs "a dozen".
    const subject = normalise(fact.subject).text;
    for (const [raw] of subject.matchAll(new RegExp(NUM, "g"))) index.numbers.push(number(raw));
    index.numbers.push(...numberWords(subject));
    const day = isoDate(fact.valueDate);
    if (day) {
      index.dates.push(day);
      index.numbers.push(day.month, day.day, ...(day.year === null ? [] : [day.year]));
    }
  }
  for (const text of known.texts) addText(index, text, read(text), { currencies: null });
  return index;
}

/** The national number: without a 1 to 3 digit country code, or without the trunk 0. */
function nationalForms({ digits, international }: { digits: string; international: boolean }): string[] {
  return international ? [1, 2, 3].map((length) => digits.slice(length)) : [digits.replace(/^0/, "")];
}

function backed(claim: Claim, index: Index): boolean {
  switch (claim.kind) {
    case "url": {
      if (claim.key === null) return false;
      // A bare domain is backed by any known link to the same site; a path must match exactly.
      const bare = claim.host !== null && claim.key === claim.host;
      return schemeFits((bare ? index.hosts : index.urls).get(claim.key), claim.scheme);
    }
    case "percent":
      return index.percents.some((value) => same(value, claim.value));
    case "amount":
      return index.amounts.some((known) => same(known.value, claim.value) && agree(known.currencies, claim.currencies));
    case "date":
      return index.dates.some((known) => {
        if (known.month !== claim.month || known.day !== claim.day) return false;
        if (claim.year !== null && known.year !== claim.year) return false;
        // A weekday written beside the date must be right, when the year is known.
        const year = claim.year ?? known.year;
        return claim.weekday === null || year === null || weekdayOf(year, claim.month, claim.day) === claim.weekday;
      });
    case "weekday":
      // Each day must be one a fact names, or the weekday of a known date whose year is known.
      return claim.days.every(
        (day) =>
          index.weekdays.has(day) ||
          index.dates.some((known) => known.year !== null && weekdayOf(known.year, known.month, known.day) === day),
      );
    case "month":
      return claim.months.every((month) => index.months.has(month) || index.dates.some((known) => known.month === month));
    case "day":
      return index.days.has(claim.day) || index.dates.some((known) => known.day === claim.day);
    case "phone": {
      const mine = nationalForms(claim);
      return index.phones.some(
        (known) =>
          // The whole number, or its last digits: "555-0142" is the end of "+82 2-555-0142", but "822-5550" is no number in it.
          known.digits.endsWith(claim.digits) ||
          // +82 2-555-0142 and 02-555-0142 are one number. At least 8 digits, so a short tail is not enough.
          nationalForms(known).some((form) => form.length >= 8 && mine.includes(form)),
      );
    }
    case "number":
      return index.numbers.some((value) => same(value, claim.value));
    case "token":
    case "reordered":
      return false;
  }
}

/** The claims in the copy that nothing in Known backs. */
export function unmatchedClaims(fields: CopyField[], known: Known): FoundClaim[] {
  const index = buildIndex(known);
  const found: FoundClaim[] = [];
  for (const { field, text } of fields) {
    for (const claim of field === "link" ? readLink(text) : read(text)) {
      if (!backed(claim, index)) found.push({ kind: reportedKind(claim), text: claim.text, field, start: claim.start, end: claim.end });
    }
  }
  return found;
}

// ---------------------------------------------------------------- for the fact checks

/** A value read from text, as the claim check reads it. */
export type ReadValue =
  | { kind: "amount"; value: number; currencies: readonly string[] | null }
  | { kind: "percent"; value: number }
  | { kind: "date"; year: number | null; month: number; day: number }
  | { kind: "phone"; digits: string; international: boolean }
  | { kind: "url"; key: string; host: string | null }
  | { kind: "number"; value: number };

/**
 * The values a text states, read exactly as copy is read: amounts, percentages,
 * full dates, phone numbers, links and plain numbers, each with where it is
 * written. Weekdays, months and days standing alone, unreadable links and
 * tokens are left out: they say too little to compare.
 */
export function readValues(text: string): (ReadValue & { text: string; start: number; end: number })[] {
  const found: (ReadValue & { text: string; start: number; end: number })[] = [];
  for (const claim of read(text)) {
    const at = { text: claim.text, start: claim.start, end: claim.end };
    switch (claim.kind) {
      case "amount":
        found.push({ kind: "amount", value: claim.value, currencies: claim.currencies, ...at });
        break;
      case "percent":
      case "number":
        found.push({ kind: claim.kind, value: claim.value, ...at });
        break;
      case "date":
        found.push({ kind: "date", year: claim.year, month: claim.month, day: claim.day, ...at });
        break;
      case "phone":
        found.push({ kind: "phone", digits: claim.digits, international: claim.international, ...at });
        break;
      case "url":
        if (claim.key !== null) found.push({ kind: "url", key: claim.key, host: claim.host, ...at });
        break;
      default:
        break;
    }
  }
  return found;
}

/** Whether two values read from text say the same thing. A year left out matches any; "$" matches any dollar. */
export function sameValue(a: ReadValue, b: ReadValue): boolean {
  switch (a.kind) {
    case "amount":
      return b.kind === "amount" && same(a.value, b.value) && agree(a.currencies, b.currencies);
    case "percent":
    case "number":
      return b.kind === a.kind && same(a.value, b.value);
    case "date":
      return b.kind === "date" && a.month === b.month && a.day === b.day && (a.year === null || b.year === null || a.year === b.year);
    case "phone":
      return (
        b.kind === "phone" &&
        (a.digits === b.digits || nationalForms(a).some((form) => form.length >= 8 && nationalForms(b).includes(form)))
      );
    case "url":
      return b.kind === "url" && a.key === b.key;
  }
}

/**
 * Text as the claim check reads it (every character as it looks), in lower
 * case with runs of spaces made one, and where each character came from in
 * the original. Lets a value be found in its source however it was encoded.
 */
export function foldForSearch(original: string): { text: string; from: number[]; to: number[] } {
  const normal = normalise(original);
  const folded = { text: "", from: [] as number[], to: [] as number[] };
  let space = false;
  for (let index = 0; index < normal.text.length; index++) {
    const char = normal.text[index]!;
    if (/\s/.test(char)) {
      if (space || folded.text === "") continue;
      space = true;
      folded.text += " ";
    } else {
      space = false;
      folded.text += char.toLowerCase().length === 1 ? char.toLowerCase() : char;
    }
    folded.from.push(normal.from[index]!);
    folded.to.push(normal.to[index]!);
  }
  if (folded.text.endsWith(" ")) {
    folded.text = folded.text.slice(0, -1);
    folded.from.pop();
    folded.to.pop();
  }
  return folded;
}

/**
 * Each claim in a text with its kind and, for amounts, percentages and plain
 * numbers, the value read. Approval rules use it to tell a price written as a
 * bare number ("now only 19.99") from any other number.
 */
export function claimValues(text: string): { kind: ClaimKind; value: number | null }[] {
  return read(text).map((claim) => ({
    kind: reportedKind(claim),
    value: claim.kind === "amount" || claim.kind === "percent" || claim.kind === "number" ? claim.value : null,
  }));
}
