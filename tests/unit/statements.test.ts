import { describe, expect, it } from "vitest";
import { fillPlaceholders, normalise, onlyNames, postSentences, restsOn } from "@/lib/facts/statements";

// Words from a real campaign (a pasta shop's "Pasta Weekends"), where a strict
// checker flagged hashtags, the event's name and sentences taken straight
// from the fact sheet.
const FACTS = [
  "Pasta Weekends Pasta Weekends at the Seongsu shop: see how bronze-cut fresh pasta is made",
  "Flour Korean wheat from Jeolla-do blended with Italian durum semolina",
  "Bronze dies The dough is pushed through bronze dies, which leaves a rough surface that holds sauce",
  "Chef Marco Bae trained in Bologna",
  "Seongsu shop 28 Seongsu-ro 7-gil, Seongdong-gu, Seoul",
];

describe("postSentences", () => {
  it("splits the copy into sentences, each as stored, with where it sits", () => {
    const sentences = postSentences(
      {
        headline: "Rough on purpose",
        caption: "Our pasta is pushed through bronze dies. The sauce actually clings.\n\nCome see where it's made.",
        slides: [{ headline: "Inside the kitchen", body: "Slow-dried, never rushed." }],
        imageText: { headline: "Rough on purpose", subline: "Bronze-cut pasta that holds your sauce" },
      },
      "en",
      {},
    );
    expect(sentences.map((sentence) => [sentence.id, sentence.text])).toEqual([
      ["headline.0", "Rough on purpose"],
      ["caption.0", "Our pasta is pushed through bronze dies."],
      ["caption.1", "The sauce actually clings."],
      ["caption.2", "Come see where it's made."],
      ["slides.0.headline.0", "Inside the kitchen"],
      ["slides.0.body.0", "Slow-dried, never rushed."],
      // The graphic's headline repeats the post's: checked once.
      ["image_text.subline.0", "Bronze-cut pasta that holds your sauce"],
    ]);
    expect(sentences.every((sentence) => sentence.part && sentence.text === sentence.text.trim())).toBe(true);
  });

  it("leaves out a line of hashtags alone", () => {
    const sentences = postSentences({ headline: "", caption: "Fresh pasta every morning.\n#FreshPasta #PastaWeekends" }, "en", {});
    expect(sentences.map((sentence) => sentence.text)).toEqual(["Fresh pasta every morning."]);
  });

  it("fills placeholders with what a person supplied, or marks them, never leaving a gap", () => {
    const caption = "Pasta Weekends begin {{confirm:promo_start_date}} at our Seongsu shop.";
    const [supplied] = postSentences({ headline: "", caption }, "en", { promo_start_date: "December 7, 2026" });
    expect(supplied!.text).toBe(caption);
    expect(supplied!.shown).toBe("Pasta Weekends begin December 7, 2026 at our Seongsu shop.");
    const [missing] = postSentences({ headline: "", caption }, "en", {});
    expect(missing!.shown).toBe("Pasta Weekends begin [promo start date: to be confirmed] at our Seongsu shop.");
  });

  it("splits Korean and Japanese sentences too", () => {
    expect(postSentences({ headline: "", caption: "생면을 매일 아침 만듭니다. 성수 매장으로 오세요!" }, "ko", {}).map((s) => s.text)).toEqual([
      "생면을 매일 아침 만듭니다.",
      "성수 매장으로 오세요!",
    ]);
    expect(postSentences({ headline: "", caption: "毎朝パスタを作ります。ぜひお越しください。" }, "ja", {}).map((s) => s.text)).toEqual([
      "毎朝パスタを作ります。",
      "ぜひお越しください。",
    ]);
  });
});

describe("restsOn", () => {
  it("finds a sentence that only rewords a fact", () => {
    expect(restsOn("The flour is a blend of Korean wheat from Jeolla-do and Italian durum semolina.", FACTS)).toBe(true);
    expect(restsOn("Korean wheat, Italian durum", FACTS)).toBe(true);
    expect(restsOn("Wheat from Jeolla-do meets Italian durum semolina.", FACTS)).toBe(true);
  });

  it("does not find a sentence that adds something of its own", () => {
    expect(restsOn("Chef Marco Bae won three national awards before opening the shop.", FACTS)).toBe(false);
    expect(restsOn("Every bag is certified organic.", FACTS)).toBe(false);
  });

  it("compares Chinese and Japanese by characters", () => {
    expect(restsOn("韓国産小麦とイタリア産デュラム小麦のブレンド", ["小麦: 韓国産小麦とイタリア産デュラム小麦のブレンドです"])).toBe(true);
    expect(restsOn("受賞歴のあるシェフが作ります", ["小麦: 韓国産小麦とイタリア産デュラム小麦のブレンドです"])).toBe(false);
  });
});

describe("onlyNames", () => {
  it("knows a sentence of names alone states nothing", () => {
    const names = ["Pasta Weekends", "Seongsu shop", "Pastificio Ventotto"];
    expect(onlyNames("Pasta Weekends", names)).toBe(true);
    expect(onlyNames("Pasta Weekends at the Seongsu shop", names)).toBe(true);
    expect(onlyNames("Pasta Weekends sell out every week", names)).toBe(false);
  });
});

describe("fillPlaceholders and normalise", () => {
  it("leaves text without placeholders alone", () => {
    expect(fillPlaceholders("Open every day.", {})).toBe("Open every day.");
  });

  it("compares text whatever its quotes, dashes and spacing", () => {
    expect(normalise("Don’t  miss — it")).toBe(normalise("don't miss - it"));
  });
});
