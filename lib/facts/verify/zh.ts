import {
  alternatives,
  amount,
  DOLLARS,
  HAN_COMPOUND,
  HAN_DIGIT,
  HAN_NUMERAL,
  hanValue,
  NUM,
  NUMBER_START,
  number,
  weekdays,
  type Pass,
} from "@/lib/facts/verify/core";
import { weekdayZh, ZH_WEEK } from "@/lib/facts/verify/ja";

/**
 * Chinese (simplified, and the traditional forms of the same words), and the
 * numerals and currency words Chinese and Japanese share: "1,299元", "三千円",
 * "1万2千円", "8折" (pay 80%: 20% off), "七五折", "百分之二十", "半价",
 * "周一至周五", "三天", "百万用户".
 */

/** Currency words after a number, in Chinese and Japanese. */
export const HAN_CURRENCIES: Record<string, readonly string[]> = {
  円: ["JPY"],
  日元: ["JPY"],
  日圆: ["JPY"],
  日圓: ["JPY"],
  元: ["CNY"],
  块: ["CNY"],
  塊: ["CNY"],
  块钱: ["CNY"],
  人民币: ["CNY"],
  人民幣: ["CNY"],
  人民元: ["CNY"],
  美元: ["USD"],
  美金: ["USD"],
  ドル: DOLLARS,
  欧元: ["EUR"],
  歐元: ["EUR"],
  ユーロ: ["EUR"],
  韩元: ["KRW"],
  韓元: ["KRW"],
  ウォン: ["KRW"],
  英镑: ["GBP"],
  英鎊: ["GBP"],
  ポンド: ["GBP"],
  港币: ["HKD"],
  港幣: ["HKD"],
  港元: ["HKD"],
  新台币: ["TWD"],
  新台幣: ["TWD"],
  台币: ["TWD"],
  卢比: ["INR"],
  盧比: ["INR"],
  ルピー: ["INR"],
};
// 元化 is "making one" (一元化); 元气 and 元気 are "energy".
const HAN_CURRENCY = String.raw`(${alternatives(Object.keys(HAN_CURRENCIES))})(?!化|気|气|素|旦|宵|首|老)`;

/** What a numeral in characters counts. People and servings are read only as a limit, as in Korean. */
const HAN_COUNTERS =
  "日間|日间|日|天|週間|周|週|个月|個月|ヶ月|か月|ケ月|カ月|年間|年|時間|小时|小時|分钟|分鐘|秒|号|倍|点|份|套|箱|瓶|台|社|店|軒|冊|册|张|張|种|種|款|件|回|次|本|个|個|枚|名様|人|名|位|杯|歳|岁";
const HAN_PEOPLE = new Set(["名様", "人", "名", "位", "杯", "歳", "岁"]);
const HAN_LIMIT_AFTER = /^\s?(?:まで|限定|以上|以下|以内|先着|限り|为限|為限|限|以内|内|起)/;
const HAN_LIMIT_BEFORE = /(?:先着|最大|最多|最少|限|仅|僅|只|毎日|每天|1日|一日)\s?$/;

/** 8折 is 80% of the price (20% off), 8.5折 or 85折 15% off, 七五折 25% off. */
function discountOfZhe(raw: string): number | null {
  let paid: number;
  if (/^\d/.test(raw)) {
    const value = number(raw);
    paid = value < 10 ? value * 10 : value;
  } else {
    const digits = [...raw].map((char) => hanValue(char));
    paid = digits.length === 1 ? digits[0]! * 10 : digits[0]! * 10 + digits[1]!;
  }
  const off = Math.round((100 - paid) * 100) / 100;
  return off > 0 && off < 100 ? off : null;
}

/** Numbers a Chinese or Japanese fact writes in characters ("三天", "两周"), for backing copy that writes them in digits. */
export function hanNumberWords(text: string): number[] {
  return [...text.matchAll(new RegExp(String.raw`${HAN_NUMERAL}+`, "g"))]
    .map(([numeral]) => hanValue(numeral))
    .filter((value) => value > 0);
}

// ---------------------------------------------------------------- passes, in the order index.ts runs them

/** 周一至周五, 星期一到星期五, 周一~周五. */
export const zhWeekdayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`${ZH_WEEK}([日天一二三四五六])\s*(?:至|到|~|〜|～|-|–|—)\s*${ZH_WEEK}?([日天一二三四五六])`, "g"),
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayZh(m[1])!, weekdayZh(m[2])!) }),
  },
];

/** 周六、周日; 星期六和星期日. */
export const zhWeekdayLists: Pass[] = [
  {
    pattern: new RegExp(String.raw`${ZH_WEEK}([日天一二三四五六])(?:\s*(?:、|,|和|及|与|與|/)\s*${ZH_WEEK}?[日天一二三四五六])+`, "g"),
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(/([日天一二三四五六])/g)].map(([day]) => weekdayZh(day)!) }),
  },
];

/** 星期三, 周三, 礼拜天. */
export const zhWeekdays: Pass[] = [
  { pattern: new RegExp(String.raw`${ZH_WEEK}([日天一二三四五六])`, "g"), claim: (m) => ({ kind: "weekday", days: [weekdayZh(m[1])!] }) },
];

/** ¥1万, 元 1,299 (as Intl writes yuan in Japanese), RMB 1,299, 1,299元, 1万2千円, 3.5万元. */
export const hanAmounts: Pass[] = [
  // 9块9, 两块五, 9元9角: the digit after 块 or 元 is tenths. Not 5元1份 (five yuan a portion); 9块9包邮 is.
  {
    pattern: new RegExp(
      String.raw`${NUMBER_START}(\d+|${HAN_NUMERAL}+)\s?(块|元)(\d|${HAN_DIGIT})(?:\s?[毛角])?(?!\d)(?!份|个|個|件|斤|杯|瓶|次|张|張|盒|袋|位|人|天|包(?!邮|郵))`,
      "gu",
    ),
    claim: (m) => amount(Math.round((hanValue(m[1]!) + hanValue(m[3]!) / 10) * 100) / 100, ["CNY"]),
  },
  {
    // 元 99, RMB99: the currency first. Not 5元1份, where 元 belongs to the 5.
    pattern: new RegExp(String.raw`(?<![\p{Script=Han}A-Za-z\d])(?<!\d\s)(元|人民币|人民幣|RMB|rmb)[^\S\n]?(${NUM})`, "gu"),
    claim: (m) => amount(number(m[2]!), ["CNY"]),
  },
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${HAN_COMPOUND}(?:\s?(?:${NUM}))?|${NUM})\s?${HAN_CURRENCY}`, "gu"),
    claim: (m) => amount(hanValue(m[1]!), HAN_CURRENCIES[m[2]!]),
  },
  // 三千円, 五元, 两万块: numerals in characters before a currency.
  {
    pattern: new RegExp(String.raw`(${HAN_NUMERAL}+)\s?${HAN_CURRENCY}`, "gu"),
    // 一元秒杀 is one yuan; 统一元 and 单一元 end a word in 一.
    claim: (m) =>
      m[1] === "一" && m[2] === "元" && /[统統单單唯第同]/.test(m.input[m.index - 1] ?? "") ? null : amount(hanValue(m[1]!), HAN_CURRENCIES[m[2]!]),
  },
];

/** 8折, 8.5折, 85折, 七五折, 五折, 打8折: a discount; 百分之二十: a percentage. */
export const zhPercents: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<!\d)(?<!\d[.,])(\d(?:\.\d{1,2})?|[1-9]\d|${HAN_DIGIT}{1,2})\s?折(?!叠|疊|扣|腾|騰|磨|服|射|算|旧|舊|返|回)`, "g"),
    claim: (m) => {
      const off = discountOfZhe(m[1]!);
      return off === null ? null : { kind: "percent", value: off };
    },
  },
  // 减三成, 三成。: tenths off, like 割. Not 七成新 (seventy percent new) or 成本.
  {
    pattern: new RegExp(String.raw`(?:(?<=[减減省降])\s?(\d|${HAN_DIGIT})\s?成|(?<![\d.])(\d|${HAN_DIGIT})成(?!\p{Script=Han}))`, "gu"),
    claim: (m) => ({ kind: "percent", value: hanValue(m[1] ?? m[2]!) * 10 }),
  },
  {
    pattern: new RegExp(String.raw`百分之\s?(\d+(?:\.\d+)?|${HAN_NUMERAL}+)`, "g"),
    claim: (m) => ({ kind: "percent", value: /^\d/.test(m[1]!) ? number(m[1]!) : hanValue(m[1]!) }),
  },
];

/** 半价, 半價: half the price. */
export const zhHalf: Pass[] = [{ pattern: /半(?:价|價)/g, claim: () => ({ kind: "percent", value: 50 }) }];

/**
 * Numerals in characters. Before a counter they are a number ("三天",
 * "五個", "百年"), except 一 before one, which is as often "a" (一个, 一次),
 * and 十分 ("fully", "very"); people and servings count only as a limit
 * ("先着十名様", "限三人"). A run with a magnitude needs no counter
 * ("百万用户"), except 万一 ("in case") and 千万 before a verb ("be sure to").
 */
export const hanWords: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<![零一壱二弐两兩三参四五六七八九十拾百千仟万萬亿億第])(${HAN_NUMERAL}+)(\s?)(${HAN_COUNTERS})`, "g"),
    claim: (m) => {
      const [, numeral = "", , counter = ""] = m;
      if (numeral === "一" || numeral === "壱") return null;
      if (numeral === "十" && counter === "分") return null;
      if (HAN_PEOPLE.has(counter)) {
        const after = m.input.slice(m.index + m[0].length);
        const before = m.input.slice(Math.max(0, m.index - 6), m.index);
        if (!HAN_LIMIT_AFTER.test(after) && !HAN_LIMIT_BEFORE.test(before)) return null;
      }
      return { kind: "number", value: hanValue(numeral) };
    },
  },
  {
    pattern: new RegExp(String.raw`(?<![零一壱二弐两兩三参四五六七八九十拾百千仟万萬亿億第])(${HAN_NUMERAL}{2,})`, "g"),
    claim: (m) => {
      const numeral = m[1]!;
      if (!/[十拾百千仟万萬亿億]/.test(numeral) || numeral === "万一" || numeral === "一一") return null;
      if (numeral === "千万" && /^\s?(?:不|别|別|要|记|記|得|注意|小心)/.test(m.input.slice(m.index + m[0].length))) return null;
      return { kind: "number", value: hanValue(numeral) };
    },
  },
];

/** Han numerals with digits, standing alone: "3万", "1.5億". Read as numbers (or money or a percentage beside a unit). */
export const HAN_MAGNITUDE_NUMBER = String.raw`${NUMBER_START}${HAN_COMPOUND}`;
