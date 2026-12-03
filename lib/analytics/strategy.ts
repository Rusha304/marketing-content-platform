import { z } from "zod";
import { DAYPARTS, type Measured } from "@/lib/analytics/measure";
import { bootstrapInterval, confidenceLabel, iqr, mannWhitney, median, MIN_ITEMS, type Confidence } from "@/lib/analytics/stats";
import { CONTENT_TYPES, TONES } from "@/lib/analytics/taxonomy";
import { CHANNELS } from "@/lib/campaigns/model";

/**
 * A strategy is a saved filter over what was posted: content type, media
 * kind, language, channel or account, weekday, time of day, tone and
 * campaign. Each dimension left empty matches everything.
 */

export const MEDIA_KINDS = ["reel", "video", "image", "carousel", "text"] as const;

const list = <T extends z.ZodType>(item: T, max: number) => z.array(item).max(max).optional();

export const StrategyDefinition = z
  .object({
    contentTypes: list(z.enum(CONTENT_TYPES), CONTENT_TYPES.length),
    mediaKinds: list(z.enum(MEDIA_KINDS), MEDIA_KINDS.length),
    languages: list(z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/), 10),
    providers: list(z.enum(CHANNELS), CHANNELS.length),
    accounts: list(z.uuid(), 20),
    weekdays: list(z.number().int().min(0).max(6), 7),
    dayparts: list(z.enum(DAYPARTS), DAYPARTS.length),
    tones: list(z.enum(TONES), TONES.length),
    campaigns: list(z.uuid(), 20),
  })
  .strict();
export type StrategyDefinition = z.infer<typeof StrategyDefinition>;

const has = <T>(allowed: readonly T[] | undefined, value: T | null) => !allowed?.length || (value !== null && allowed.includes(value));

export function matches(definition: StrategyDefinition, item: Measured): boolean {
  return (
    has(definition.contentTypes, item.contentType) &&
    has(definition.mediaKinds, item.mediaKind) &&
    has(definition.languages, item.language) &&
    has(definition.providers, item.provider) &&
    has(definition.accounts, item.accountId) &&
    has(definition.weekdays, item.weekday) &&
    has(definition.dayparts, item.daypart) &&
    has(definition.tones, item.tone) &&
    has(definition.campaigns, item.campaignId)
  );
}

/** Lift below this is read as this, so a post nobody saw still has a log. */
const FLOOR = 0.01;
export const logLift = (lift: number) => Math.log(Math.max(lift, FLOOR));

export interface StrategyResult {
  n: number;
  maturing: number;
  /** Median lift and its 90% bootstrap interval. */
  lift: number | null;
  low: number | null;
  high: number | null;
  spread: { q1: number; q3: number } | null;
  engagementRate: number | null;
  /** Against the first strategy (absent for the first). */
  versusFirst: { p: number; confidence: Confidence } | null;
  confidence: Confidence;
  /** Each mature item's lift, for the spread chart. */
  lifts: number[];
}

/** Compares 2 to 4 strategies over the same items. */
export function compareStrategies(definitions: StrategyDefinition[], items: readonly Measured[]): StrategyResult[] {
  const groups = definitions.map((definition) => items.filter((item) => matches(definition, item)));
  const lifts = groups.map((group) => group.filter((item) => item.mature && item.lift !== null).map((item) => item.lift!));
  return groups.map((group, index) => {
    const mine = lifts[index]!;
    const interval = mine.length >= MIN_ITEMS ? bootstrapInterval(mine, { salt: "strategy" }) : null;
    const lift = mine.length ? median(mine) : null;
    const rates = group.filter((item) => item.mature && item.engagementRate !== null).map((item) => item.engagementRate!);
    let versusFirst: StrategyResult["versusFirst"] = null;
    if (index > 0) {
      const test = mannWhitney(mine.map(logLift), lifts[0]!.map(logLift));
      const n = Math.min(mine.length, lifts[0]!.length);
      versusFirst = test
        ? { p: test.p, confidence: confidenceLabel({ n, p: test.p, low: null, high: null }) }
        : { p: 1, confidence: "not_enough_data" };
    }
    return {
      n: mine.length,
      maturing: group.filter((item) => !item.mature).length,
      lift,
      low: interval?.low ?? null,
      high: interval?.high ?? null,
      spread: mine.length >= MIN_ITEMS ? iqr(mine) : null,
      engagementRate: rates.length ? median(rates) : null,
      versusFirst,
      confidence: confidenceLabel({ n: mine.length, p: null, low: interval?.low ?? null, high: interval?.high ?? null }),
      lifts: mine,
    };
  });
}
