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

/** The numbers a card may state, and the forms people write them in. */
export function allowedNumbers(evidence: Evidence): { numbers: number[]; percents: number[] } {
  const ratios = [evidence.median, evidence.low, evidence.high, evidence.shrunk].filter((value): value is number => value !== null);
  const numbers = new Set<number>([evidence.n, evidence.maturing, 90, 14, 60]);
  const percents = new Set<number>([90]);
  for (const ratio of ratios) {
    numbers.add(Math.round(ratio * 10) / 10);
    numbers.add(Math.round(ratio * 100) / 100);
    percents.add(Math.round(Math.abs(ratio - 1) * 100));
    percents.add(Math.round(ratio * 100));
  }
  for (const slot of evidence.slots) {
    numbers.add(slot.hour);
    numbers.add(slot.hour % 12 || 12);
  }
  return { numbers: [...numbers], percents: [...percents] };
}

const NUMBER_WORDS =
  /\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|twenty|thirty|hundred|thousand|dozen|twice|double|triple|half|quarter)\b/i;

/** Whether every number in `text` is one of the evidence's. */
export function numbersMatch(text: string, evidence: Evidence): boolean {
  if (NUMBER_WORDS.test(text)) return false;
  const { numbers, percents } = allowedNumbers(evidence);
  for (const claim of extractClaims(text)) {
    if (claim.kind === "percent") {
      const value = Number(claim.text.replace(/[^\d.]/g, ""));
      if (!Number.isFinite(value) || !percents.some((allowed) => Math.abs(allowed - value) < 0.5)) return false;
    } else if (claim.kind === "number") {
      const value = Number(claim.text.replace(/,/g, ""));
      // Korean and other number words ("세 배") cannot be checked, so they fail.
      if (!Number.isFinite(value) || !numbers.some((allowed) => Math.abs(allowed - value) < 0.005)) return false;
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
