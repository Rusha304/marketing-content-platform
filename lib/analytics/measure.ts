import { median } from "@/lib/analytics/stats";
import type { ContentType, Tone } from "@/lib/analytics/taxonomy";
import { zonedParts } from "@/lib/calendar/time";
import type { Channel } from "@/lib/campaigns/model";
import type { MediaKind } from "@/lib/channels/analytics";

/**
 * Turns items with their latest metrics into comparable numbers.
 * - An item is mature 14 days after it was published; younger ones show as
 *   "maturing" and are left out of comparisons.
 * - Lift is the item's primary metric (views; engagements on Bluesky) divided
 *   by the median of the same account's mature items from the 60 days before
 *   it. With fewer than 3 of those, the median of all the account's other
 *   mature items is used instead; with none, there is no lift.
 * - Engagement rate is interactions divided by views, where views are counted.
 */

export const MATURE_DAYS = 14;
const BASELINE_DAYS = 60;
const MIN_BASELINE = 3;
const DAY_MS = 86_400_000;

export const DAYPARTS = ["morning", "afternoon", "evening", "night"] as const;
export type Daypart = (typeof DAYPARTS)[number];

export interface ItemInput {
  id: string;
  accountId: string;
  provider: Channel;
  publishedAt: Date;
  mediaKind: MediaKind;
  contentType: ContentType | null;
  language: string | null;
  campaignId: string | null;
  tone: Tone | null;
  views: number | null;
  /** Likes, comments, shares and saves, as reported. */
  engagements: number | null;
  /** The metric this item's platform is judged by. */
  primary: "views" | "engagements";
}

export interface Measured extends ItemInput {
  mature: boolean;
  /** Days since publishing. */
  ageDays: number;
  weekday: number;
  hour: number;
  daypart: Daypart;
  value: number | null;
  baseline: number | null;
  lift: number | null;
  engagementRate: number | null;
  /** The engagement rate divided by the account's usual rate. */
  rateLift: number | null;
}

export function daypartOf(hour: number): Daypart {
  if (hour >= 5 && hour < 11) return "morning";
  if (hour >= 11 && hour < 17) return "afternoon";
  if (hour >= 17 && hour < 22) return "evening";
  return "night";
}

const valueOf = (item: ItemInput) => (item.primary === "views" ? item.views : item.engagements);
const rateOf = (item: ItemInput) =>
  item.views !== null && item.views > 0 && item.engagements !== null ? item.engagements / item.views : null;

/** Measures every item against its own account. Pure: `now` and the zone are inputs. */
export function measure(items: readonly ItemInput[], now: Date, timeZone: string): Measured[] {
  const byAccount = new Map<string, ItemInput[]>();
  for (const item of items) byAccount.set(item.accountId, [...(byAccount.get(item.accountId) ?? []), item]);

  return items.map((item) => {
    const ageDays = (now.getTime() - item.publishedAt.getTime()) / DAY_MS;
    const local = zonedParts(item.publishedAt, timeZone);
    const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
    const peers = (byAccount.get(item.accountId) ?? []).filter(
      (other) => other.id !== item.id && (now.getTime() - other.publishedAt.getTime()) / DAY_MS >= MATURE_DAYS && valueOf(other) !== null,
    );
    const before = peers.filter((other) => {
      const gap = (item.publishedAt.getTime() - other.publishedAt.getTime()) / DAY_MS;
      return gap > 0 && gap <= BASELINE_DAYS;
    });
    const basis = before.length >= MIN_BASELINE ? before : peers;
    const baseline = median(basis.map((other) => valueOf(other)!));
    const value = valueOf(item);
    const rates = basis.map(rateOf).filter((rate): rate is number => rate !== null);
    const usualRate = median(rates);
    const rate = rateOf(item);
    return {
      ...item,
      ageDays,
      mature: ageDays >= MATURE_DAYS,
      weekday,
      hour: local.hour,
      daypart: daypartOf(local.hour),
      value,
      baseline,
      lift: value !== null && baseline !== null && baseline > 0 ? value / baseline : null,
      engagementRate: rate,
      rateLift: rate !== null && usualRate !== null && usualRate > 0 ? rate / usualRate : null,
    };
  });
}
