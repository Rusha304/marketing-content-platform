import { describe, expect, it } from "vitest";
import { measure, type ItemInput } from "@/lib/analytics/measure";
import { mockMedia, mockMetrics } from "@/lib/analytics/mock";
import { recommend } from "@/lib/analytics/recommend";
import {
  bootstrapInterval,
  comparisonLabel,
  confidenceLabel,
  iqr,
  mannWhitney,
  median,
  normalCdf,
  quantile,
  shrink,
} from "@/lib/analytics/stats";
import { compareStrategies } from "@/lib/analytics/strategy";
import { engagementsOf } from "@/lib/channels/analytics";

describe("statistics (golden values)", () => {
  it("matches R's quantile type 7, median and IQR", () => {
    const values = [7, 1, 3, 9, 4, 12];
    expect(median(values)).toBe(5.5);
    expect(quantile(values, 0.25)).toBeCloseTo(3.25, 10);
    expect(quantile(values, 0.75)).toBeCloseTo(8.5, 10);
    expect(iqr(values)).toEqual({ q1: 3.25, q3: 8.5 });
    expect(median([])).toBeNull();
    expect(median([Number.NaN, 2])).toBe(2);
  });

  it("has a normal distribution function accurate to many places", () => {
    expect(normalCdf(0)).toBeCloseTo(0.5, 12);
    expect(normalCdf(1.959963984540054)).toBeCloseTo(0.975, 12);
    expect(normalCdf(-1)).toBeCloseTo(0.158655253931457, 12);
    expect(normalCdf(-3)).toBeCloseTo(0.00134989803163009, 13);
  });

  it("matches R's wilcox.test(exact = FALSE, correct = TRUE)", () => {
    // wilcox.test(1:5, 6:10, exact = FALSE): W = 0, p-value = 0.01219
    const separate = mannWhitney([1, 2, 3, 4, 5], [6, 7, 8, 9, 10])!;
    expect(separate.u).toBe(0);
    expect(separate.p).toBeCloseTo(0.01219, 4);
    // With ties, worked by hand from R's formula: ranks 1, 3, 3, 5.5 give W = 2.5; the
    // tie-corrected variance is 15.8333, z = (2.5 - 10 + 0.5) / 3.9791 = -1.7592, p = 0.07855.
    const tied = mannWhitney([1, 2, 2, 3], [2, 3, 4, 4, 5])!;
    expect(tied.u).toBe(2.5);
    expect(tied.z).toBeCloseTo(-1.759186, 5);
    expect(tied.p).toBeCloseTo(0.07855, 4);
    expect(mannWhitney([1, 1], [1, 1])!.p).toBe(1);
    expect(mannWhitney([], [1])).toBeNull();
  });

  it("gives the same bootstrap interval whatever order the data comes in", () => {
    const values = [0.8, 1.4, 2.1, 0.95, 1.7, 1.2, 3.3, 1.05, 0.7, 1.9];
    const once = bootstrapInterval(values)!;
    expect(bootstrapInterval([...values].reverse())).toEqual(once);
    expect(once.low).toBeLessThan(median(values)!);
    expect(once.high).toBeGreaterThan(median(values)!);
    expect(bootstrapInterval([1])).toBeNull();
  });

  it("shrinks thin groups towards the average more than thick ones", () => {
    expect(shrink([Math.log(3)], 0, 5)).toBeCloseTo(Math.log(3) / 6, 12);
    expect(Math.exp(shrink(Array(20).fill(Math.log(3)), 0, 5))).toBeCloseTo(3 ** (20 / 25), 10);
  });

  it("lets a comparison between two groups be strong on its p-value", () => {
    expect(comparisonLabel(9, 0.001)).toBe("strong");
    expect(comparisonLabel(6, 0.001)).toBe("suggestive");
    expect(comparisonLabel(9, 0.3)).toBe("inconclusive");
    expect(comparisonLabel(4, 0.0001)).toBe("not_enough_data");
  });

  it("labels confidence plainly and refuses under five items", () => {
    expect(confidenceLabel({ n: 4, p: 0.0001, low: 2, high: 3 })).toBe("not_enough_data");
    expect(confidenceLabel({ n: 9, p: 0.001, low: 1.2, high: 2 })).toBe("strong");
    expect(confidenceLabel({ n: 6, p: 0.001, low: 1.2, high: 2 })).toBe("suggestive");
    expect(confidenceLabel({ n: 9, p: 0.4, low: 0.8, high: 1.3 })).toBe("inconclusive");
  });
});

const TZ = "Asia/Seoul";
const CONNECTED = new Date("2026-12-01T03:00:00Z");
const accounts = [
  { id: "11111111-1111-4111-8111-111111111111", provider: "instagram" as const },
  { id: "22222222-2222-4222-8222-222222222222", provider: "facebook" as const },
];

/** The mock accounts' videos as the board sees them on the day they were imported. */
function mockItems(now = CONNECTED): ItemInput[] {
  return accounts.flatMap((account) =>
    mockMedia(account, CONNECTED, TZ).map((item) => {
      const metrics = mockMetrics(account.provider, { ...item, contentType: item.contentType!, language: item.language! }, TZ, now)!;
      return {
        id: item.externalId,
        accountId: account.id,
        provider: account.provider,
        publishedAt: item.publishedAt,
        mediaKind: item.mediaKind,
        contentType: item.contentType!,
        language: item.language!,
        campaignId: null,
        tone: null,
        views: metrics.views,
        engagements: engagementsOf(metrics),
        primary: "views" as const,
      };
    }),
  );
}

describe("the recommendation engine on the mock accounts", () => {
  const measured = measure(mockItems(), CONNECTED, TZ);
  const found = recommend(measured);
  const card = (key: string) => found.find((rec) => rec.key === key);

  it("sets the newest videos aside as maturing", () => {
    expect(measured.filter((item) => !item.mature).length).toBeGreaterThan(0);
    expect(measured.filter((item) => item.mature).length).toBeGreaterThanOrEqual(50);
  });

  it("finds that entertaining videos in Korean win views", () => {
    const pair = card("views:content_type=entertaining&language=ko") ?? card("views:content_type=entertaining");
    expect(pair?.kind).toBe("do_more");
    expect(pair!.evidence.n).toBeGreaterThanOrEqual(8);
    expect(pair!.evidence.low).toBeGreaterThan(1.1);
  });

  it("finds that promotional videos get fewer views", () => {
    expect(card("views:content_type=promotional")).toMatchObject({ kind: "do_less" });
    expect(card("views:content_type=promotional")!.evidence.high).toBeLessThan(0.9);
  });

  it("finds that informative videos earn more engagement", () => {
    expect(card("engagement:content_type=informative")).toMatchObject({ kind: "do_more" });
  });

  it("suggests posting in the evening for the Korean entertaining videos", () => {
    const pair = card("views:content_type=entertaining&language=ko") ?? card("views:content_type=entertaining");
    expect(pair!.evidence.slots.some((slot) => slot.hour >= 17 && slot.hour < 22)).toBe(true);
  });

  it("is deterministic", () => {
    expect(recommend(measure(mockItems(), CONNECTED, TZ))).toEqual(found);
  });

  it("compares strategies with intervals and maturing counts", () => {
    const [entertaining, promotional] = compareStrategies(
      [{ contentTypes: ["entertaining"] }, { contentTypes: ["promotional"] }],
      measured,
    );
    expect(entertaining!.lift!).toBeGreaterThan(promotional!.lift!);
    expect(promotional!.versusFirst!.p).toBeLessThan(0.01);
    expect(entertaining!.n + entertaining!.maturing).toBe(18);
  });
});

describe("thin data", () => {
  const base = (n: number, lift: number, type: "entertaining" | "informative", offset = 0): ItemInput[] =>
    Array.from({ length: n }, (_, i) => ({
      id: `${type}-${offset + i}`,
      accountId: "a",
      provider: "instagram" as const,
      publishedAt: new Date(Date.UTC(2026, 6, 1 + offset + i * 2, 10)),
      mediaKind: "reel" as const,
      contentType: type,
      language: "en",
      campaignId: null,
      tone: null,
      views: Math.round(1000 * lift * (1 + (i % 3) * 0.02)),
      engagements: 50,
      primary: "views" as const,
    }));

  it("never says Do more on fewer than 8 items, however good they look", () => {
    const items = [...base(20, 1, "informative"), ...base(3, 4, "entertaining", 60)];
    const found = recommend(measure(items, new Date("2026-12-01T00:00:00Z"), "UTC"));
    const entertaining = found.find((rec) => rec.key === "views:content_type=entertaining");
    expect(entertaining?.kind).toBe("try");
  });

  it("says nothing at all with under 10 measured items", () => {
    expect(recommend(measure(base(9, 1, "informative"), new Date("2026-12-01T00:00:00Z"), "UTC"))).toEqual([]);
  });
});

describe("scale", () => {
  it("measures and recommends 5,000 items well inside a job step's minute", () => {
    const base = mockItems();
    const items = Array.from({ length: Math.ceil(5000 / base.length) }, (_, k) =>
      base.map((item) => ({ ...item, id: `${item.id}-${k}`, publishedAt: new Date(item.publishedAt.getTime() - k * 3_600_000) })),
    )
      .flat()
      .slice(0, 5000);
    const started = performance.now();
    recommend(measure(items, CONNECTED, TZ));
    // Typically about 3 s; the bound leaves room for a busy machine.
    expect(performance.now() - started).toBeLessThan(30_000);
  }, 60_000);
});
