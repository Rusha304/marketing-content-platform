import { describe, expect, it } from "vitest";
import { isGarbled, unreadableDetails } from "@/lib/facts/readable";

describe("isGarbled", () => {
  it("flags Korean whose syllables came apart into loose jamo", () => {
    expect(isGarbled("버ᄆ 신상히마ᄃ Price 39,000 애니다")).toBe(true);
    expect(isGarbled("버ᄆ")).toBe(true);
    // The same break, written with the jamo people type on their own.
    expect(isGarbled("버ㅁ 신상")).toBe(true);
  });

  it("flags replacement characters and text made mostly of odd characters", () => {
    expect(isGarbled("Pasta set � 12,000")).toBe(true);
    expect(isGarbled(" sale")).toBe(true);
    expect(isGarbled("abc\u0001\u0002")).toBe(true);
  });

  it("leaves readable text alone", () => {
    for (const text of [
      "Pasta Weekends",
      "December 7, 2026",
      "Free delivery on orders over ₩50,000",
      "파스타 주말 세트 39,000원",
      "맛있어요ㅋㅋ",
      "최고예요ㅠㅠ",
      "ㄱ자 모양 테이블",
      "Crème brûlée · 9,500원",
      "",
      "  ",
    ]) {
      expect(isGarbled(text), text).toBe(false);
    }
  });

  it("accepts Korean stored in decomposed form, as some files and Macs write it", () => {
    expect(isGarbled("파스타 주말".normalize("NFD"))).toBe(false);
  });

  it("cannot tell broken Korean made only of whole syllables on its own", () => {
    // Every character here is a complete syllable: only the file it came from gives it away.
    expect(isGarbled("네 며리 넉넉거 머기 이여")).toBe(false);
  });
});

describe("unreadableDetails", () => {
  const detail = (id: string, sourceId: string, subject: string, value: string) => ({ id, sourceId, subject, value });

  it("leaves out broken details and the other Korean details of the same badly read file", () => {
    const details = [
      detail("a", "menu", "버ᄆ 신상히마ᄃ", "Price 39,000 애니다"),
      detail("b", "menu", "네 며리 넉넉거 머기 이여", "12,000"),
      detail("c", "menu", "Opening hours", "11:00-21:00"),
      detail("d", "flyer", "파스타 주말", "12월 7일 시작"),
      detail("e", "flyer", "Pasta Weekends", "December 7, 2026"),
    ];
    expect([...unreadableDetails(details)].sort()).toEqual(["a", "b"]);
  });

  it("keeps a file whose only breakage is not Korean", () => {
    const details = [detail("a", "sheet", "Price list �", "9,000"), detail("b", "sheet", "파스타 세트", "39,000원")];
    expect([...unreadableDetails(details)]).toEqual(["a"]);
  });

  it("finds nothing in readable material", () => {
    expect(unreadableDetails([detail("a", "s", "Pasta Weekends", "December 7, 2026")]).size).toBe(0);
  });
});
