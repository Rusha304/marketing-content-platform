import { describe, expect, it } from "vitest";
import {
  bestCell,
  byType,
  change,
  csvCell,
  filterQuery,
  heatmap,
  inPeriod,
  matchesFilters,
  ranked,
  readFilters,
  totals,
  weeklyViews,
  weekOf,
} from "@/lib/analytics/board";
import { measure, type ItemInput } from "@/lib/analytics/measure";

const NOW = new Date("2026-12-02T12:00:00Z");
const DAY = 86_400_000;

function item(n: number, values: Partial<ItemInput> & { daysAgo: number }): ItemInput {
  const { daysAgo, ...rest } = values;
  return {
    id: `item-${n}`,
    accountId: "a",
    provider: "instagram",
    publishedAt: new Date(NOW.getTime() - daysAgo * DAY),
    mediaKind: "reel",
    contentType: "informative",
    language: "en",
    campaignId: null,
    tone: null,
    views: 1000,
    engagements: 50,
    primary: "views",
    ...rest,
  };
}

describe("board filters", () => {
  it("read from the URL with safe defaults", () => {
    expect(readFilters({})).toEqual({ days: 30, account: undefined, type: undefined, language: undefined, kind: undefined, campaign: undefined });
    expect(readFilters({ days: "90", type: "entertaining", kind: "reel", language: "ko" })).toMatchObject({ days: 90, type: "entertaining", kind: "reel", language: "ko" });
    expect(readFilters({ days: "45", type: "clickbait", account: "not-a-uuid", language: "<script>" })).toEqual({
      days: 30,
      account: undefined,
      type: undefined,
      language: undefined,
      kind: undefined,
      campaign: undefined,
    });
    expect(readFilters({ days: ["7", "90"] }).days).toBe(7);
  });

  it("round-trip into links that keep them", () => {
    expect(filterQuery(readFilters({}))).toBe("");
    expect(filterQuery(readFilters({ days: "7", type: "promotional" }), { item: "x" })).toBe("?days=7&type=promotional&item=x");
  });

  it("match on every dimension and split periods", () => {
    const [ko, en] = measure([item(1, { daysAgo: 3, language: "ko" }), item(2, { daysAgo: 40 })], NOW, "UTC");
    expect(matchesFilters(ko!, readFilters({ language: "ko" }))).toBe(true);
    expect(matchesFilters(en!, readFilters({ language: "ko" }))).toBe(false);
    expect(inPeriod(ko!, NOW, 30)).toBe(true);
    expect(inPeriod(en!, NOW, 30)).toBe(false);
    expect(inPeriod(en!, NOW, 30, 1)).toBe(true);
  });
});

describe("totals", () => {
  it("leave missing counts out rather than reading them as zero", () => {
    const measured = measure(
      [item(1, { daysAgo: 1, views: 1000, engagements: 100 }), item(2, { daysAgo: 2, provider: "bluesky", primary: "engagements", views: null, engagements: 9 })],
      NOW,
      "UTC",
    );
    expect(totals(measured)).toEqual({ views: 1000, engagements: 109, rate: 0.1, count: 2 });
    expect(totals([])).toEqual({ views: null, engagements: null, rate: null, count: 0 });
    expect(change(150, 100)).toBeCloseTo(0.5);
    expect(change(150, 0)).toBeNull();
    expect(change(null, 100)).toBeNull();
  });
});

describe("views by week posted", () => {
  it("starts weeks on Monday in the workspace's zone and keeps empty weeks", () => {
    // Sunday 23:30 in UTC is already Monday in Seoul.
    expect(weekOf(new Date("2026-11-29T23:30:00Z"), "UTC")).toBe("2026-11-23");
    expect(weekOf(new Date("2026-11-29T23:30:00Z"), "Asia/Seoul")).toBe("2026-11-30");
    const measured = measure([item(1, { daysAgo: 1, contentType: "entertaining", views: 300 }), item(2, { daysAgo: 1, contentType: null, views: 50 })], NOW, "UTC");
    const weeks = weeklyViews(measured, NOW, 30, "UTC");
    expect(weeks.length).toBeGreaterThanOrEqual(5);
    expect(weeks.at(-1)).toMatchObject({ views: { entertaining: 300, unlabelled: 50 }, total: 350 });
    expect(weeks.slice(0, -1).every((week) => week.total === 0)).toBe(true);
  });
});

describe("by type and heatmap", () => {
  const items = measure(
    [
      ...Array.from({ length: 6 }, (_, i) => item(i, { daysAgo: 20 + i * 2, contentType: "entertaining", views: 3000 + i })),
      ...Array.from({ length: 6 }, (_, i) => item(10 + i, { daysAgo: 21 + i * 2, contentType: "promotional", views: 500 + i })),
      item(30, { daysAgo: 2, contentType: "promotional", views: 9 }),
    ],
    NOW,
    "UTC",
  );

  it("compares types on items at least 14 days old only", () => {
    const rows = byType(items);
    expect(rows.map((row) => [row.type, row.n])).toEqual([
      ["entertaining", 6],
      ["promotional", 6],
    ]);
    expect(rows[0]!.views).toBeGreaterThan(rows[1]!.views!);
  });

  it("puts each mature item in its day and three-hour block", () => {
    const cells = heatmap(items);
    expect(cells).toHaveLength(56);
    expect(cells.reduce((sum, cell) => sum + cell.n, 0)).toBe(12);
    const best = bestCell(cells, 1);
    expect(best).not.toBeNull();
    expect(best!.lift).toBeGreaterThan(1);
  });

  it("ranks by views, then engagements, then newest", () => {
    const list = ranked(items);
    expect(list[0]!.views).toBe(3005);
    expect(list.at(-1)!.views).toBe(9);
  });
});

describe("CSV cells", () => {
  it.each([
    ["=HYPERLINK(\"http://evil\")", "\"'=HYPERLINK(\"\"http://evil\"\")\""],
    ["+1 555", "'+1 555"],
    ["-2", "'-2"],
    ["@SUM(A1)", "'@SUM(A1)"],
    ["Hello, world", "\"Hello, world\""],
    ["line\nbreak", "\"line\nbreak\""],
    [null, ""],
    [42, "42"],
  ])("neutralises %j", (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });
});

describe("counts beside a median", () => {
  it("count only the items that median is of", () => {
    const measured = measure(
      [
        item(1, { daysAgo: 20, contentType: "promotional", views: 400 }),
        item(2, { daysAgo: 22, contentType: "promotional", provider: "bluesky", primary: "engagements", views: null, engagements: 5 }),
      ],
      NOW,
      "UTC",
    );
    expect(byType(measured)).toEqual([expect.objectContaining({ type: "promotional", n: 2, nViews: 1, views: 400 })]);
  });
});
