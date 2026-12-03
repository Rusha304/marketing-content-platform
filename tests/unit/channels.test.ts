import { describe, expect, it } from "vitest";
import { asFact, defaultCurrencyFor, formatValue } from "@/lib/campaigns/format";
import { checkLimits, composeText, measure } from "@/lib/channels/limits";
import { CHANNEL_IMAGES, CHANNEL_LIMITS, IMAGE_SIZES } from "@/lib/channels/specs";

const post = (caption: string, extra: Partial<{ hashtags: string[]; link: string | null; format: "single" | "carousel"; slides: { headline: string }[] }> = {}) => ({
  caption,
  hashtags: extra.hashtags ?? [],
  link: extra.link ?? null,
  format: extra.format ?? ("single" as const),
  slides: extra.slides,
});

describe("measuring text", () => {
  it("counts what people see as one character once on Bluesky", () => {
    expect(measure("👩‍👩‍👧‍👦", true)).toBe(1);
    expect(measure("👩‍👩‍👧‍👦", false)).toBeGreaterThan(1);
    expect(measure("가을 세일", true)).toBe(5);
  });

  it("composes caption, hashtags and link as they are posted", () => {
    expect(composeText({ caption: "Hi", hashtags: ["a", "b"], link: "https://x.test" })).toBe("Hi\n#a #b\nhttps://x.test");
    expect(composeText({ caption: "Hi", hashtags: [], link: null })).toBe("Hi");
  });
});

describe("channel limits", () => {
  it("lets a post that fits through", () => {
    expect(checkLimits(post("Short and sweet", { hashtags: ["sale"] }), CHANNEL_LIMITS.bluesky)).toEqual([]);
  });

  it("counts the hashtags and link toward the length", () => {
    const caption = "x".repeat(290);
    expect(checkLimits(post(caption), CHANNEL_LIMITS.bluesky)).toEqual([]);
    expect(checkLimits(post(caption, { link: "https://example.test/spring" }), CHANNEL_LIMITS.bluesky)).toEqual([
      { part: "text", length: 318, max: 300 },
    ]);
  });

  it("checks Bluesky's byte limit as well as graphemes", () => {
    // 300 graphemes of four bytes each fit; 130 family emoji (25 bytes each) do not.
    expect(checkLimits(post("😀".repeat(300)), CHANNEL_LIMITS.bluesky)).toEqual([]);
    const heavy = "👩‍👩‍👧‍👦".repeat(130);
    expect(checkLimits(post(heavy), CHANNEL_LIMITS.bluesky)[0]).toMatchObject({ part: "text", max: 3000 });
  });

  it("limits hashtags per channel", () => {
    expect(checkLimits(post("Hi", { hashtags: ["a", "b", "c", "d"] }), CHANNEL_LIMITS.bluesky)).toEqual([
      { part: "hashtags", length: 4, max: 3 },
    ]);
    expect(checkLimits(post("Hi", { hashtags: ["a", "b", "c", "d", "e", "f"] }), CHANNEL_LIMITS.instagram)[0]).toMatchObject({ part: "hashtags", max: 5 });
  });

  it("checks carousel slide counts, and refuses carousels where the channel takes none", () => {
    const slides = (n: number) => Array.from({ length: n }, (_, i) => ({ headline: `Slide ${i}` }));
    expect(checkLimits(post("Hi", { format: "carousel", slides: slides(3) }), CHANNEL_LIMITS.instagram)).toEqual([]);
    expect(checkLimits(post("Hi", { format: "carousel", slides: slides(11) }), CHANNEL_LIMITS.instagram)[0]).toMatchObject({ part: "slides" });
    expect(checkLimits(post("Hi", { format: "carousel", slides: slides(1) }), CHANNEL_LIMITS.instagram)[0]).toMatchObject({ part: "slides" });
    expect(checkLimits(post("Hi", { format: "carousel", slides: slides(3) }), CHANNEL_LIMITS.facebook)[0]).toMatchObject({ part: "slides", max: 0 });
  });

  it("records the researched values", () => {
    expect(CHANNEL_LIMITS.bluesky).toMatchObject({ maxLength: 300, graphemes: true, maxBytes: 3000 });
    expect(CHANNEL_LIMITS.instagram).toMatchObject({ maxLength: 2200, maxHashtags: 5 });
    expect(CHANNEL_LIMITS.linkedin.maxLength).toBe(3000);
    expect(CHANNEL_IMAGES.instagram.formats).toEqual(["image/jpeg"]);
    expect(CHANNEL_IMAGES.instagram.linkClickable).toBe(false);
    expect(IMAGE_SIZES["4:5"]).toEqual({ width: 1080, height: 1350 });
  });
});

describe("writing a supplied value in each language", () => {
  it("writes dates as readers of the language expect", () => {
    expect(formatValue({ kind: "date", date: "2027-03-31" }, "en")).toBe("March 31, 2027");
    expect(formatValue({ kind: "date", date: "2027-03-31" }, "ko")).toBe("2027년 3월 31일");
  });

  it("writes won the Korean way in Korean, and currencies with Intl elsewhere", () => {
    expect(formatValue({ kind: "amount", amount: 39000, currency: "KRW" }, "ko")).toBe("39,000원");
    expect(formatValue({ kind: "amount", amount: 39, currency: "USD" }, "en")).toBe("$39");
    expect(formatValue({ kind: "amount", amount: 39.5, currency: "USD" }, "en")).toBe("$39.50");
    expect(formatValue({ kind: "amount", amount: 39000, currency: "KRW" }, "en")).toBe("₩39,000");
    expect(formatValue({ kind: "amount", amount: 129999, currency: "INR" }, "hi")).toBe("₹1,29,999");
  });

  // Spanish and traditional Chinese readers pay in more than one currency, so they start on dollars.
  it.each([
    ["ko", "KRW"],
    ["ko-KR", "KRW"],
    ["ja", "JPY"],
    ["zh", "CNY"],
    ["zh-Hans", "CNY"],
    ["zh-Hant", "USD"],
    ["zh_TW", "USD"],
    ["hi-IN", "INR"],
    ["es", "USD"],
    ["es-MX", "USD"],
    ["en", "USD"],
    ["fr", "USD"],
    ["constructor", "USD"],
    [undefined, "USD"],
  ])("starts a missing price for %s on %s", (language, currency) => {
    expect(defaultCurrencyFor(language)).toBe(currency);
  });

  it("writes percentages, links and text as given", () => {
    expect(formatValue({ kind: "percent", percent: 20 }, "ko")).toBe("20%");
    expect(formatValue({ kind: "link", url: "https://x.test/a" }, "en")).toBe("https://x.test/a");
    expect(formatValue({ kind: "text", text: "Weekdays only" }, "en")).toBe("Weekdays only");
  });

  it("keeps the typed value as fact fields", () => {
    expect(asFact({ kind: "date", date: "2027-03-31" }, "promo_end_date", "en")).toMatchObject({
      valueText: "March 31, 2027",
      valueDate: "2027-03-31",
      valueNumber: null,
    });
    expect(asFact({ kind: "amount", amount: 39000, currency: "KRW" }, "price", "ko")).toMatchObject({
      valueText: "39,000원",
      valueNumber: 39000,
      currency: "KRW",
    });
  });
});
