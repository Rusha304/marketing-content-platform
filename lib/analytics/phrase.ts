import "server-only";
import { z } from "zod";
import { withinAllowance } from "@/lib/ai/quota";
import { runTask, type RouterDeps } from "@/lib/ai/router";
import type { Evidence, Recommendation } from "@/lib/analytics/recommend";
import { env } from "@/lib/env";
import { extractClaims } from "@/lib/facts/verify";

/**
 * Optional model wording for a recommendation card (task phrase_insights,
 * light chain). The card's numbers always come from the evidence; this text
 * only explains them. Any number in it must be one of the evidence's own
 * numbers, in a form a reader would write; one that is not, a number written
 * as a word, or a date, amount or link, throws the wording away, and the card
 * uses its template. Offline (AI_MOCK=1) the template is the answer.
 */

const Text = z.object({ headline: z.string().trim().min(1).max(120), body: z.string().trim().min(1).max(320) });
export const Phrasing = z.object({ en: Text, ko: Text });
export type Phrasing = z.infer<typeof Phrasing>;

export const PHRASE_INSTRUCTIONS = [
  "You write one short recommendation card for a small business, from numbers an analytics engine measured on its own posts.",
  "Write it twice: in English (en) and in natural Korean (ko). Each has a headline of a few words and a body of one or two plain sentences.",
  "Use only the numbers given, written exactly as given (lift as 2.3x or a percentage given in the input). Do not add any other number, date, price, percentage or count, and do not write numbers as words.",
  "Say what was measured and what to try next. These are correlations in past posts, not proof of cause: never promise results.",
  "Plain language, sentence case, no exclamation marks, no emoji.",
].join("\n");

/**
 * The numbers a card may state: only what the model is given (n, maturing,
 * the ratios as printed, and the 90% of the interval), in the forms people
 * write them. `ratios` are the only values a multiplier ("2.3x", "1.8 times",
 * "2.3배") may take, so a count never passes as a lift.
 */
export function allowedNumbers(evidence: Evidence): { numbers: number[]; ratios: number[]; percents: number[] } {
  const measuredRatios = [evidence.median, evidence.low, evidence.high, evidence.shrunk].filter((value): value is number => value !== null);
  const ratios = new Set<number>();
  const numbers = new Set<number>([evidence.n, evidence.maturing]);
  const percents = new Set<number>([90]);
  for (const ratio of measuredRatios) {
    ratios.add(Math.round(ratio * 10) / 10);
    ratios.add(Math.round(ratio * 100) / 100);
    percents.add(Math.round(Math.abs(ratio - 1) * 100));
    percents.add(Math.round(ratio * 100));
  }
  for (const ratio of ratios) numbers.add(ratio);
  return { numbers: [...numbers], ratios: [...ratios], percents: [...percents] };
}

/**
 * Numbers written as words, which cannot be checked. The claim finder reports
 * some of these and not others ("fourteen", "doubled", "삼 배", "열다섯 건"),
 * so they are refused here first: English number words and multiplier verbs,
 * Korean native numerals (with their tens) before a counter, Sino-Korean ones
 * before a multiplier, a percent or a post counter, and 절반. A lone 이 or 일
 * before 건, 편 or 회 is left alone: it is "this" or "one" far more often
 * than a count ("이 건", "이번").
 */
const NUMBER_WORDS = [
  /\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|million|dozen|twice|thrice|half|third|quarter)\b/i,
  /\b(?:doubl|tripl|quadrupl|halv)\w*/i,
  /\b(?:two|three|four|five|six|seven|eight|nine|ten|\d+(?:\.\d+)?)-?fold\b/i,
  /(?:^|[^가-힣])(?:(?:열|스물|서른|마흔|쉰)?(?:한|두|세|네|다섯|여섯|일곱|여덟|아홉)|열|스물|스무|서른|마흔|쉰)\s*(?:배|개|건|번|편|가지|달|주|시간|명|회)/,
  /(?:^|[^가-힣])[일이삼사오육칠팔구십백천]+\s*(?:배|퍼센트|프로|개월)/,
  /(?:^|[^가-힣])(?:[일이삼사오육칠팔구십백천]{2,}|[삼사오육칠팔구십백천])\s*(?:건|편)/,
  /절반/,
];

/** What follows a number that makes it a multiplier. */
const MULTIPLIER = /^\s*(?:x|×|times\b|배)/i;

/** Whether every number in `text` is one of the evidence's. */
export function numbersMatch(text: string, evidence: Evidence): boolean {
  if (NUMBER_WORDS.some((pattern) => pattern.test(text))) return false;
  const { numbers, ratios, percents } = allowedNumbers(evidence);
  for (const claim of extractClaims(text)) {
    // A claim with no digit in it is a number word ("fifty percent", "열 배"): it cannot be checked.
    if (!/\d/.test(claim.text)) return false;
    if (claim.kind === "percent") {
      const value = Number(claim.text.replace(/[^\d.]/g, ""));
      if (!Number.isFinite(value) || !percents.some((allowed) => Math.abs(allowed - value) < 0.5)) return false;
    } else if (claim.kind === "number") {
      const value = Number(claim.text.replace(/,/g, ""));
      const allowed = MULTIPLIER.test(text.slice(claim.end)) ? ratios : numbers;
      if (!Number.isFinite(value) || !allowed.some((known) => Math.abs(known - value) < 0.005)) return false;
    } else {
      return false;
    }
  }
  return true;
}

export interface Labels {
  en: string;
  ko: string;
}

/**
 * Wording for one card, or null for the template: offline, past the daily
 * allowance, when no model answers, or when a number does not match.
 */
export async function phraseRecommendation(
  workspaceId: string,
  recommendation: Recommendation,
  subject: Labels,
  deps: RouterDeps,
): Promise<Phrasing | null> {
  if (deps.mockMode ?? env().AI_MOCK) return null;
  if (!(await withinAllowance(deps.db, workspaceId, "phrase_insights"))) return null;
  const { evidence } = recommendation;
  const input = {
    kind: recommendation.kind,
    metric: recommendation.metric === "views" ? "views relative to the account's usual" : "engagement rate relative to the account's usual",
    subject,
    posts: evidence.n,
    maturing: evidence.maturing,
    lift: `${evidence.median.toFixed(1)}x`,
    interval90: evidence.low !== null && evidence.high !== null ? `${evidence.low.toFixed(1)}x to ${evidence.high.toFixed(1)}x` : null,
    confidence: evidence.confidence,
  };
  let phrasing: Phrasing;
  try {
    phrasing = await runTask(
      {
        task: "phrase_insights",
        workspaceId,
        schema: Phrasing,
        instructions: PHRASE_INSTRUCTIONS,
        messages: [{ role: "user", content: JSON.stringify(input) }],
        media: "none",
        cacheInput: input,
        // Never used: offline, the template is the answer (above).
        mock: () => ({ en: { headline: "-", body: "-" }, ko: { headline: "-", body: "-" } }),
      },
      deps,
    );
  } catch (error) {
    console.warn("Insight phrasing fell back to the template:", error instanceof Error ? error.message.slice(0, 200) : error);
    return null;
  }
  const texts = [phrasing.en.headline, phrasing.en.body, phrasing.ko.headline, phrasing.ko.body];
  return texts.every((text) => numbersMatch(text, evidence)) ? phrasing : null;
}
