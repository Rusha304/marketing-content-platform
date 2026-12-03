import { amount, CODE, date, dayOfMonth, DOLLARS, NUMBER_START, reading, SYMBOL, SYMBOLS, weekdays, type Pass } from "@/lib/facts/verify/core";

/**
 * Spanish: "31 de marzo de 2027", "de lunes a viernes", "1.299,99 €",
 * "20 por ciento", "mitad de precio". Intl writes amounts with the currency
 * after the number, a dot between thousands and a comma before decimals
 * ("129.999,50 €"), and a space before the percent sign ("20 %").
 */

const plainEs = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
// "setiembre" is the other spelling of September.
const MONTH_ES = String.raw`(enero|febrero|marzo|abril|mayo|junio|julio|agosto|sep?tiembre|octubre|noviembre|diciembre)`;
const monthEs = (name: string) => {
  const lower = name.toLowerCase();
  return lower === "setiembre" ? 9 : MONTHS_ES.indexOf(lower) + 1;
};

// Sunday first, as weekdayOf counts. With and without accents, and plural ("los sábados").
const WEEKDAYS_ES = ["domingo", "lunes", "martes", "miercoles", "jueves", "viernes", "sabado"];
const DAY_ES = String.raw`(domingos?|lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bados?)`;
const weekdayEs = (name: string) => {
  const plain = plainEs(name);
  return WEEKDAYS_ES.indexOf(WEEKDAYS_ES.includes(plain) ? plain : plain.replace(/s$/, ""));
};

const LETTER = String.raw`[A-Za-zÁÉÍÓÚÜÑáéíóúüñ]`;

/** Currency words after a number: "39 euros", "20 dólares", "500 pesos". */
export const ES_CURRENCIES: Record<string, readonly string[]> = {
  euro: ["EUR"],
  dolar: DOLLARS,
  peso: ["MXN", "COP", "CLP", "ARS", "PHP"],
  "libra esterlina": ["GBP"],
  yen: ["JPY"],
  won: ["KRW"],
  yuan: ["CNY"],
  rupia: ["INR", "PKR", "LKR", "NPR"],
};
const ES_CURRENCY = String.raw`(euros?|d[oó]lar(?:es)?|pesos?|libras?\s+esterlinas?|yen(?:es)?|won(?:es)?|yuan(?:es)?|rupias?)`;
const currencyEs = (word: string) => {
  const plain = plainEs(word).replace(/\s+/g, " ");
  const name = Object.keys(ES_CURRENCIES).find((key) =>
    [key, `${key}s`, `${key}es`, key.replace(" ", "s ") + "s"].includes(plain),
  );
  return name ? ES_CURRENCIES[name] : undefined;
};

/** "por ciento" after a number. */
export const ES_PERCENT = String.raw`por\s?ciento(?!${LETTER})`;

/** A number as Spanish writes it: "1.299,99", "129.999", "39,5". The comma is the decimal mark. */
const NUM_ES = String.raw`(?:\d{1,3}(?:\.\d{3})+(?:,\d{1,2})?|\d+,\d{1,2})(?!\d)`;
const numberEs = (raw: string) => Number(raw.replace(/\./g, "").replace(",", "."));
/** 1.500 with a thousands dot is fifteen hundred; 1.5 and 1,5 are one and a half. */
const spanishOrPlain = (raw: string) => (/^\d{1,3}(?:\.\d{3})+(?:,\d+)?$/.test(raw) ? numberEs(raw) : Number(raw.replace(",", ".")));

// Numbers in words, read before a percent or a currency: "veinte por ciento", "cinco euros".
const ES_UNITS: Record<string, number> = {
  un: 1, uno: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10,
  once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17, dieciocho: 18, diecinueve: 19,
  veinte: 20, veintiun: 21, veintiuno: 21, veintidos: 22, veintitres: 23, veinticuatro: 24, veinticinco: 25,
  veintiseis: 26, veintisiete: 27, veintiocho: 28, veintinueve: 29, treinta: 30, cuarenta: 40, cincuenta: 50,
  sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100, ciento: 100, doscientos: 200, trescientos: 300,
  cuatrocientos: 400, quinientos: 500, seiscientos: 600, setecientos: 700, ochocientos: 800, novecientos: 900, mil: 1000,
  millon: 1e6, millones: 1e6,
};
const WORD_ES = String.raw`(?:un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|diecis[eé]is|diecisiete|dieciocho|diecinueve|veinte|veinti(?:un|uno|d[oó]s|tr[eé]s|cuatro|cinco|s[eé]is|siete|ocho|nueve)|treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa|cien|ciento|doscientos|trescientos|cuatrocientos|quinientos|seiscientos|setecientos|ochocientos|novecientos|mil|mill[oó]n|millones)`;
const NUMBER_WORDS_ES = String.raw`${WORD_ES}(?:\s+(?:y\s+)?${WORD_ES})*`;

/**
 * "ciento veinte" is 120, "treinta y cinco" 35, "dos mil quinientos" 2,500,
 * "un millón" 1,000,000. "Un" before another number is the article: "un
 * veinte por ciento" is 20%.
 */
export function wordValueEs(phrase: string): number {
  const words = plainEs(phrase).split(/\s+/).filter((word) => word !== "y");
  if (words.length > 1 && ["un", "una", "uno"].includes(words[0]!) && !["mil", "millon", "millones"].includes(words[1]!)) words.shift();
  let millions = 0;
  let total = 0;
  let current = 0;
  for (const word of words) {
    if (word === "millon" || word === "millones") {
      millions += (total + current || 1) * 1e6;
      total = 0;
      current = 0;
    } else if (word === "mil") {
      total += (current || 1) * 1000;
      current = 0;
    } else current += ES_UNITS[word] ?? 0;
  }
  return millions + total + current;
}

/** Numbers a Spanish fact writes as words, for backing copy that writes them in digits. */
export function esNumberWords(text: string): number[] {
  return [...plainEs(text).matchAll(new RegExp(String.raw`(?<!${LETTER})${NUMBER_WORDS_ES}(?!${LETTER})`, "g"))].map(([words]) => wordValueEs(words));
}

// ---------------------------------------------------------------- passes, in the order index.ts runs them

/** "del 1 al 31 de marzo": the start of the range has the end's month. */
export const esDayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<!\d)(\d{1,2})(?=\s+(?:al?|-|–|y)\s+(?:el\s+)?\d{1,2}\s+de\s+${MONTH_ES}(?:\s+(?:de|del)\s+(\d{4}))?)`, "gi"),
    claim: (m) => date(m[3] ? Number(m[3]) : null, monthEs(m[2]!), Number(m[1])),
  },
];

/** 31 de marzo de 2027, miércoles, 31 de marzo, 1 de abril del 2027. */
export const esDates: Pass[] = [
  {
    // 1º de abril: the reader folds º to "o".
    pattern: new RegExp(String.raw`(?<!${LETTER})(?:${DAY_ES},?\s+)?(\d{1,2})(?:\.?[ºo°])?\s+de\s+${MONTH_ES}(?:\s+(?:de|del)\s+(\d{4}))?(?!\d)`, "gi"),
    claim: (m) => date(m[4] ? Number(m[4]) : null, monthEs(m[3]!), Number(m[2]), m[1] ? weekdayEs(m[1]) : null),
  },
  // De enero a marzo, enero-marzo.
  {
    pattern: new RegExp(String.raw`(?<!${LETTER})${MONTH_ES}\s*(?:-|–|a|al|hasta)\s*${MONTH_ES}(?!${LETTER})`, "gi"),
    claim: (m) => ({ kind: "month", months: [monthEs(m[1]!), monthEs(m[2]!)] }),
  },
];

/** De lunes a viernes, lunes-viernes, lun.–vie. */
export const esWeekdayRanges: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<!${LETTER})${DAY_ES}\s*(?:-|–|a|al|hasta)\s*${DAY_ES}(?!${LETTER})`, "gi"),
    claim: (m) => ({ kind: "weekday", days: weekdays(weekdayEs(m[1]!), weekdayEs(m[2]!)) }),
  },
];

/** Sábados y domingos; lunes, miércoles y viernes. */
export const esWeekdayLists: Pass[] = [
  {
    pattern: new RegExp(String.raw`(?<!${LETTER})${DAY_ES}(?:\s*(?:,|y|e)\s*${DAY_ES})+(?!${LETTER})`, "gi"),
    claim: (m) => ({ kind: "weekday", days: [...m[0].matchAll(new RegExp(DAY_ES, "gi"))].map(([day]) => weekdayEs(day)) }),
  },
];

/** One weekday: "hasta el viernes". */
export const esWeekdays: Pass[] = [
  { pattern: new RegExp(String.raw`(?<!${LETTER})${DAY_ES}(?!${LETTER})`, "gi"), claim: (m) => ({ kind: "weekday", days: [weekdayEs(m[1]!)] }) },
];

/** A month with no day: "hasta marzo", "en abril". */
export const esMonths: Pass[] = [
  { pattern: new RegExp(String.raw`(?<!${LETTER})${MONTH_ES}(?!${LETTER})`, "gi"), claim: (m) => ({ kind: "month", months: [monthEs(m[1]!)] }) },
];

/** A day of the month on its own: "hasta el 31", "a partir del 15". Not "el 31 %" or "hasta 30 días". */
export const esDays: Pass[] = [
  {
    pattern: /(?<=(?:^|[^A-Za-záéíóúñ])(?:[Hh]asta|[Dd]esde|[Aa]ntes|[Dd]espu[eé]s|[Aa] partir)\s+(?:del?|el)\s+)(\d{1,2})(?![\d.,:%])(?!\s*(?:%|d[ií]as?|horas?|semanas?|meses|mes|a[nñ]os?|por))/g,
    claim: (m) => dayOfMonth(Number(m[1])),
  },
];

/** 1.299,99 €, 129.999 US$, 39,90 $, 1.299 euros: the Spanish way of writing a number, beside a currency. */
export const esAmounts: Pass[] = [
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM_ES})[^\S\n]?(?:(${SYMBOL})|${ES_CURRENCY}(?!${LETTER}))`, "giu"),
    claim: (m) => amount(numberEs(m[1]!), m[2] ? SYMBOLS[m[2]] : currencyEs(m[3]!)),
  },
  // 39.000 KRW, 129.999,50 INR: Intl writes a code where Spanish has no symbol for the currency.
  // Only in Spanish copy: elsewhere 1.500 USD is a dollar and a half.
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(${NUM_ES})[^\S\n]?(${CODE})(?![A-Za-z])`, "g"),
    claim: (m) => (reading.decimalComma ? amount(numberEs(m[1]!), [m[2]!.toUpperCase()]) : null),
  },
  {
    pattern: new RegExp(String.raw`(?<![A-Za-z])(${SYMBOL})[^\S\n]?(\d{1,3}(?:\.\d{3})+,\d{2})(?![\d,])`, "g"),
    claim: (m) => amount(numberEs(m[2]!), SYMBOLS[m[1]!]),
  },
  // 1299 US$, 39 €: any symbol after the number, as Intl writes it in Spanish.
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(\d{1,3}(?:,\d{3})+|\d+)(?![\d.,])[^\S\n]?(US\$|CA\$|AU\$|MX\$|NZ\$|HK\$|S\$|R\$|JP¥|CN¥)`, "g"),
    claim: (m) => amount(Number(m[1]!.replace(/,/g, "")), SYMBOLS[m[2]!]),
  },
  // 5 mil euros, 2 millones de dólares, 1.500 millones de euros: "mil" is a thousand in Spanish.
  {
    pattern: new RegExp(
      String.raw`${NUMBER_START}(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+(?:[.,]\d+)?)[^\S\n]+(mil|millones|mill[oó]n)(?:[^\S\n]+de)?[^\S\n]+${ES_CURRENCY}(?!${LETTER})`,
      "gi",
    ),
    claim: (m) => amount(spanishOrPlain(m[1]!) * (/^mil$/i.test(m[2]!) ? 1e3 : 1e6), currencyEs(m[3]!)),
  },
  // 39 euros, 20 dólares, 500 pesos.
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)[^\S\n]?${ES_CURRENCY}(?!${LETTER})`, "gi"),
    claim: (m) => amount(Number(m[1]!.replace(/,/g, "")), currencyEs(m[2]!)),
  },
];

/**
 * 12,5 % and 12,5 por ciento: a decimal comma before a percent. Read in any
 * language, since splitting it would leave "5 %" for a 5% fact to back.
 */
export const esPercents: Pass[] = [
  {
    pattern: new RegExp(String.raw`${NUMBER_START}(\d{1,3},\d{1,2})(?![\d,])[^\S\n]?(?:%|${ES_PERCENT})`, "g"),
    claim: (m) => ({ kind: "percent", value: numberEs(m[1]!) }),
  },
];

/** A mitad de precio, a mitad de precio, la mitad del precio: 50%. */
export const esHalf: Pass[] = [
  { pattern: /(?<![A-Za-záéíóúñ])(?:la\s+)?mitad\s+(?:de(?:l)?\s+)?precio(?![A-Za-záéíóúñ])/gi, claim: () => ({ kind: "percent", value: 50 }) },
];

/** Veinte por ciento, cinco euros, tres días: numbers in words where an offer depends on them. */
export const esWords: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`(?<!${LETTER})(${NUMBER_WORDS_ES})(?:\s+(${ES_PERCENT}|%)|\s+(?:de\s+)?${ES_CURRENCY}|\s+(d[ií]as|noches|semanas|meses|plazas|entradas))?(?!${LETTER})`,
      "gi",
    ),
    claim: (m) => {
      const value = wordValueEs(m[1]!);
      if (m[2] !== undefined) return { kind: "percent", value };
      if (m[3] !== undefined) return amount(value, currencyEs(m[3]));
      // One day, one night: "un día" is as often a figure of speech; two or more is a claim.
      if (m[4] !== undefined) return value >= 2 ? { kind: "number", value } : null;
      // "millones de personas" alone is no figure; "2 millones" is read with its digits (esNumbers).
      if (/^(?:mil|mill[oó]n|millones)$/i.test(m[1]!.trim())) return null;
      // On its own, a hundred or more is a claim ("dos millones de clientes", "quinientos socios"),
      // but not the idioms "mil gracias" and "cien por cien".
      return value >= 100 && !/^(?:mil|cien|ciento)$/i.test(m[1]!.trim()) ? { kind: "number", value } : null;
    },
  },
];

/**
 * Numbers as Spanish writes them, in Spanish copy only: 10.000 clientes,
 * 39,5 kilos, 2 millones de clientes, 5 mil plazas. Elsewhere "10.000" is
 * ten, and "mil" is not a word. Before the catch-all, which would read
 * 10.000 as ten and 39,5 as two numbers.
 */
export const esNumbers: Pass[] = [
  {
    pattern: new RegExp(
      String.raw`${NUMBER_START}(\d{1,3}(?:\.\d{3})+(?:,\d+)?|\d+,\d+|\d+)(?![\d.,]?\d)(?:[^\S\n]+(mil|millones|mill[oó]n)(?!${LETTER}))?`,
      "gi",
    ),
    claim: (m) => {
      if (!reading.decimalComma) return null;
      // A plain whole number with no "mil" reads the same either way: left to the catch-all.
      if (m[2] === undefined && /^\d+$/.test(m[1]!)) return null;
      const magnitude = m[2] === undefined ? 1 : /^mil$/i.test(m[2]) ? 1e3 : 1e6;
      return { kind: "number", value: numberEs(m[1]!) * magnitude };
    },
  },
];
