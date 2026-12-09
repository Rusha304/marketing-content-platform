import { describe, expect, it } from "vitest";
import { figuresOf } from "@/lib/facts/figures";
import { unreadableDetails } from "@/lib/facts/readable";

describe("figuresOf: a corrected price or date keeps its figure in step", () => {
  const before = { currency: "KRW", value_date: "2026-12-07" };

  it("reads a price's new amount, and its currency when the words name one", () => {
    expect(figuresOf("price", "₩35,000", before)).toEqual({ value_number: 35000, currency: "KRW" });
    expect(figuresOf("price", "$49 per month", before)).toEqual({ value_number: 49, currency: "USD" });
    expect(figuresOf("price", "35,000", before)).toEqual({ value_number: 35000, currency: "KRW" });
  });

  it("reads a discount's percentage", () => {
    expect(figuresOf("discount", "15% off", before)).toEqual({ value_number: 15 });
  });

  it("reads a date, keeping the year it had when the words give none", () => {
    expect(figuresOf("promo_start_date", "December 14, 2026", before)).toEqual({ value_date: "2026-12-14" });
    expect(figuresOf("promo_end_date", "January 4", before)).toEqual({ value_date: "2026-01-04" });
  });

  it("clears a figure the new words no longer state, and leaves other kinds alone", () => {
    expect(figuresOf("price", "Ask in the shop", before)).toEqual({ value_number: null });
    expect(figuresOf("promo_end_date", "Until it sells out", before)).toEqual({ value_date: null });
    expect(figuresOf("feature", "Bronze-cut, 36 hours to dry", before)).toEqual({});
  });
});

describe("unreadableDetails: a badly read file", () => {
  const detail = (id: string, subject: string, value: string, attribute = "feature", state?: string) => ({ id, sourceId: "menu", subject, value, attribute, state });

  it("keeps its prices, discounts and dates, whose figures read fine", () => {
    const details = [detail("a", "버ᄆ 신상히마ᄃ", "Price 39,000 애니다"), detail("b", "파스타 세트", "12,000원", "price"), detail("c", "주말 할인", "10%", "discount")];
    expect([...unreadableDetails(details)]).toEqual(["a"]);
  });

  it("keeps a detail a person confirmed or corrected", () => {
    const details = [detail("a", "버ᄆ 신상히마ᄃ", "애니다"), detail("b", "생면", "매일 아침", "feature", "confirmed"), detail("c", "네 며리 넉넉거", "머기 이여")];
    expect([...unreadableDetails(details)].sort()).toEqual(["a", "c"]);
  });
});
