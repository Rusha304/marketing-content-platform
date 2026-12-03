import { z } from "zod";
import type { Measured } from "@/lib/analytics/measure";
import { median } from "@/lib/analytics/stats";
import { CONTENT_TYPES, type ContentType } from "@/lib/analytics/taxonomy";
import { MEDIA_KINDS } from "@/lib/analytics/strategy";
import { zonedParts } from "@/lib/calendar/time";

/**
 * The analytics board's numbers, as pure functions of the measured items, so
 * every chart and its table come from the same place and are unit tested.
 */

export const RANGES = [7, 30, 90, 180] as const;
export type Range = (typeof RANGES)[number];
const DAY_MS = 86_400_000;

export const BoardFilters = z.object({
  days: z.coerce.number().pipe(z.union(RANGES.map((range) => z.literal(range)) as [z.ZodLiteral<7>, z.ZodLiteral<30>, z.ZodLiteral<90>, z.ZodLiteral<180>])).catch(30),
  account: z.uuid().optional().catch(undefined),
  type: z.enum(CONTENT_TYPES).optional().catch(undefined),
  language: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{1,8})*$/).optional().catch(undefined),
  kind: z.enum(MEDIA_KINDS).optional().catch(undefined),
  campaign: z.uuid().optional().catch(undefined),
});
export type BoardFilters = z.infer<typeof BoardFilters>;

/** Filters from a page's search parameters; anything unreadable falls back to its default. */
export function readFilters(params: Record<string, string | string[] | undefined>): BoardFilters {
  const one = (key: string) => {
    const value = params[key];
    return Array.isArray(value) ? value[0] : value || undefined;
  };
  return BoardFilters.parse({
    days: one("days") ?? 30,
    account: one("account"),
    type: one("type"),
    language: one("language"),
    kind: one("kind"),
    campaign: one("campaign"),
  });
}

/** The filters as a query string, for links that keep them. */
export function filterQuery(filters: BoardFilters, extra: Record<string, string> = {}): string {
  const params = new URLSearchParams();
  if (filters.days !== 30) params.set("days", String(filters.days));
  for (const key of ["account", "type", "language", "kind", "campaign"] as const) {
    if (filters[key]) params.set(key, String(filters[key]));
  }
  for (const [key, value] of Object.entries(extra)) params.set(key, value);
  const text = params.toString();
  return text ? `?${text}` : "";
}

/** Whether an item passes every filter except the period. */
export function matchesFilters(item: Measured, filters: BoardFilters): boolean {
  return (
    (!filters.account || item.accountId === filters.account) &&
    (!filters.type || item.contentType === filters.type) &&
    (!filters.language || item.language === filters.language) &&
    (!filters.kind || item.mediaKind === filters.kind) &&
    (!filters.campaign || item.campaignId === filters.campaign)
  );
}

export function inPeriod(item: Measured, now: Date, days: number, offset = 0): boolean {
  const age = (now.getTime() - item.publishedAt.getTime()) / DAY_MS;
  return age >= offset * days && age < (offset + 1) * days;
}

export interface Totals {
  views: number | null;
  engagements: number | null;
  /** Interactions divided by views, over items that report both. */
  rate: number | null;
  count: number;
}

export function totals(items: readonly Measured[]): Totals {
  const sum = (values: (number | null)[]) => {
    const kept = values.filter((value): value is number => value !== null);
    return kept.length ? kept.reduce((total, value) => total + value, 0) : null;
  };
  const both = items.filter((item) => item.views !== null && item.views > 0 && item.engagements !== null);
  const bothViews = sum(both.map((item) => item.views));
  return {
    views: sum(items.map((item) => item.views)),
    engagements: sum(items.map((item) => item.engagements)),
    rate: bothViews ? sum(both.map((item) => item.engagements))! / bothViews : null,
    count: items.length,
  };
}

/** Relative change, or null when there is nothing to compare with. */
export function change(current: number | null, previous: number | null): number | null {
  if (current === null || previous === null || previous === 0) return null;
  return current / previous - 1;
}

export type TypeKey = ContentType | "unlabelled";

/** Monday of the week an instant falls in, in a zone, as YYYY-MM-DD. */
export function weekOf(instant: Date, timeZone: string): string {
  const local = zonedParts(instant, timeZone);
  const day = new Date(Date.UTC(local.year, local.month - 1, local.day));
  const monday = new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY_MS);
  return monday.toISOString().slice(0, 10);
}

export interface WeekRow {
  week: string;
  views: Partial<Record<TypeKey, number>>;
  total: number;
}

/** Views per week posted, split by content type. Weeks with nothing posted are kept, so the axis is even. */
export function weeklyViews(items: readonly Measured[], now: Date, days: number, timeZone: string): WeekRow[] {
  const weeks = new Map<string, WeekRow>();
  for (let at = now.getTime() - days * DAY_MS; at <= now.getTime(); at += 7 * DAY_MS) {
    const week = weekOf(new Date(at), timeZone);
    weeks.set(week, { week, views: {}, total: 0 });
  }
  weeks.set(weekOf(now, timeZone), weeks.get(weekOf(now, timeZone)) ?? { week: weekOf(now, timeZone), views: {}, total: 0 });
  for (const item of items) {
    if (item.views === null) continue;
    const week = weekOf(item.publishedAt, timeZone);
    const row = weeks.get(week) ?? { week, views: {}, total: 0 };
    const key: TypeKey = item.contentType ?? "unlabelled";
    row.views[key] = (row.views[key] ?? 0) + item.views;
    row.total += item.views;
    weeks.set(week, row);
  }
  return [...weeks.values()].sort((a, b) => a.week.localeCompare(b.week));
}

export interface TypeRow {
  type: ContentType;
  /** Mature items of the type, and how many of them have a view count. */
  n: number;
  nViews: number;
  views: number | null;
  rate: number | null;
}

/** Median views and engagement rate per type, over items at least 14 days old. */
export function byType(items: readonly Measured[]): TypeRow[] {
  return CONTENT_TYPES.map((type) => {
    const mine = items.filter((item) => item.mature && item.contentType === type);
    const views = mine.map((item) => item.views).filter((value): value is number => value !== null);
    const rates = mine.map((item) => item.engagementRate).filter((value): value is number => value !== null);
    return { type, n: mine.length, nViews: views.length, views: median(views), rate: median(rates) };
  }).filter((row) => row.n > 0);
}

/** Eight three-hour blocks a day. */
export const BLOCKS = 8;

export interface Cell {
  weekday: number;
  block: number;
  n: number;
  lift: number | null;
}

/** Median lift by weekday (0 = Sunday) and three-hour block, over items at least 14 days old. */
export function heatmap(items: readonly Measured[]): Cell[] {
  const cells: Cell[] = [];
  for (let weekday = 0; weekday < 7; weekday++) {
    for (let block = 0; block < BLOCKS; block++) {
      const lifts = items
        .filter((item) => item.mature && item.lift !== null && item.weekday === weekday && Math.floor(item.hour / 3) === block)
        .map((item) => item.lift!);
      cells.push({ weekday, block, n: lifts.length, lift: median(lifts) });
    }
  }
  return cells;
}

/** The cell with the best median lift among those with at least `min` items. */
export function bestCell(cells: readonly Cell[], min = 2): Cell | null {
  return cells.filter((cell) => cell.n >= min && cell.lift !== null).sort((a, b) => b.lift! - a.lift! || a.weekday - b.weekday || a.block - b.block)[0] ?? null;
}

/** Highest views first; items without a view count by engagements after them. */
export function ranked<T extends Pick<Measured, "views" | "engagements" | "publishedAt" | "id">>(items: readonly T[]): T[] {
  return [...items].sort(
    (a, b) =>
      (b.views ?? -1) - (a.views ?? -1) ||
      (b.engagements ?? -1) - (a.engagements ?? -1) ||
      b.publishedAt.getTime() - a.publishedAt.getTime() ||
      a.id.localeCompare(b.id),
  );
}

/** A spreadsheet cell that cannot be read as a formula. */
export function csvCell(value: unknown): string {
  let text = value === null || value === undefined ? "" : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}
