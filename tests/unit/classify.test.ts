import { describe, expect, it } from "vitest";
import { classifyText, detectLanguage } from "@/lib/analytics/classify";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { LABELLED } from "@/tests/fixtures/content-types/labelled";

describe("the content classifier", () => {
  it("agrees with at least 85% of the hand-labelled multilingual set", () => {
    const wrong = LABELLED.filter((item) => classifyText(item.text, item.language).type !== item.type).map((item) => ({
      expected: item.type,
      got: classifyText(item.text, item.language).type,
      text: item.text,
    }));
    const agreement = 1 - wrong.length / LABELLED.length;
    expect(LABELLED.length).toBeGreaterThanOrEqual(90);
    expect(agreement, JSON.stringify(wrong, null, 2)).toBeGreaterThanOrEqual(0.85);
  });

  it("covers every type and language in the set", () => {
    expect(new Set(LABELLED.map((item) => item.type))).toEqual(new Set(CONTENT_TYPES));
    expect(new Set(LABELLED.map((item) => item.language))).toEqual(new Set(["en", "ko", "es", "ja", "zh-Hans", "hi"]));
  });

  it("reads a question as interactive", () => {
    expect(classifyText("Coffee or tea first thing in the morning?").type).toBe("interactive");
    expect(classifyText("아침형 인간이세요, 저녁형 인간이세요?", "ko").type).toBe("interactive");
  });

  it("reads numbered tips as informative", () => {
    expect(classifyText("1. Stretch first\n2. Breathe slowly\n3. Hold for ten seconds").type).toBe("informative");
  });

  it("reads prices and percentages as promotional", () => {
    expect(classifyText("All mugs $12 this week").type).toBe("promotional");
    expect(classifyText("전 품목 30% 할인", "ko").type).toBe("promotional");
    expect(classifyText("全场8折", "zh-Hans").type).toBe("promotional");
  });

  it("reads a quoted testimonial as social proof", () => {
    expect(classifyText("“The friendliest studio in town, I've been coming for two years.” — Jae").type).toBe("social_proof");
  });

  it("is deterministic and bounded", () => {
    const text = "Big news: our new studio is now open. Which class will you try first?";
    const first = classifyText(text, "en");
    expect(classifyText(text, "en")).toEqual(first);
    expect(first.confidence).toBeGreaterThan(0);
    expect(first.confidence).toBeLessThanOrEqual(0.95);
  });

  it("falls back to informative with low confidence when nothing matches", () => {
    expect(classifyText("Studio")).toMatchObject({ type: "informative", confidence: 0.15 });
  });

  it("ignores placeholder tokens and links", () => {
    expect(classifyText("Book at {{confirm:link}} https://example.test/50-percent?x=1", "en").scores.promotional).toBeLessThan(3);
  });
});

describe("normalised text", () => {
  it("still matches Korean laughter and circled numbers", () => {
    expect(classifyText("다이어트는 내일부터 ㅋㅋㅋ", "ko").type).toBe("entertaining");
    expect(classifyText("① 반죽은 차갑게\n② 버터는 작게", "ko")).toMatchObject({ type: "informative", scores: { informative: 3 } });
  });
});

describe("cases the review found", () => {
  it("reads a curly apostrophe like a straight one", () => {
    expect(classifyText("Don’t miss our weekend sale, shop now").scores.promotional).toBe(classifyText("Don't miss our weekend sale, shop now").scores.promotional);
  });

  it("finds a question in the middle of a Japanese or Chinese caption", () => {
    expect(classifyText("抹茶とほうじ茶、どっち派？コメントで教えてください。", "ja").type).toBe("interactive");
    expect(classifyText("你最喜欢哪一个？告诉我们吧。", "zh-Hans").type).toBe("interactive");
  });

  it("sees a price written with the currency after the amount", () => {
    expect(classifyText("Our autumn box, now 39 €").scores.promotional).toBeGreaterThanOrEqual(3);
    expect(classifyText("Two coffees for 6$ until Friday").scores.promotional).toBeGreaterThanOrEqual(3);
  });

  it("does not read dates or opening hours as ratings or lists", () => {
    const hours = classifyText("Open on 4/5 from 10am\n10.00 to 18.00 weekdays\n12 May closed for the holiday");
    expect(hours.scores.social_proof).toBe(0);
    expect(hours.scores.informative).toBeLessThan(3);
    expect(classifyText("Rated 4.9/5 by our guests").scores.social_proof).toBeGreaterThanOrEqual(2);
  });

  it("counts a word both Latin lists share once", () => {
    expect(classifyText("This meme is us every Monday").scores.entertaining).toBe(classifyText("This meme is us every Monday", "en").scores.entertaining);
    expect(classifyText("Cuando dices que solo vas a comprar un pan jajaja", "es").type).toBe("entertaining");
  });

  it("stays fast on hostile input", () => {
    const started = performance.now();
    classifyText("{{".repeat(50_000) + "?".repeat(50_000));
    expect(performance.now() - started).toBeLessThan(500);
  });
});

describe("word lists", () => {
  it("do not match inside unrelated words", () => {
    expect(classifyText("スタッフの笑顔が自慢です", "ja").scores.entertaining).toBe(0);
    expect(classifyText("新年元旦，单元楼下见", "zh-Hans").scores.promotional).toBe(0);
    expect(classifyText("짤막하게 정리했습니다", "ko").scores.entertaining).toBe(0);
    expect(classifyText("When you book, bring a towel").scores.entertaining).toBe(0);
  });
});

describe("more cases the review found", () => {
  it("keeps single curly quotes around a testimonial", () => {
    expect(classifyText("‘The best bread in the neighbourhood’ — Jae").scores.social_proof).toBeGreaterThanOrEqual(3);
    expect(classifyText("“I can’t believe how good it was.” — Jae").type).toBe("social_proof");
  });

  it("does not split English after a question mark inside quotes", () => {
    expect(classifyText('She asked "why?" and left. We told her about the menu.').scores.interactive).toBe(0);
  });

  it("reads laughter, Spanish word ends and sentence-final 笑", () => {
    expect(classifyText("hahaha the oven timer again").scores.entertaining).toBeGreaterThan(0);
    expect(classifyText("Cuando tú dices solo uno", "es").scores.entertaining).toBeGreaterThan(0);
    expect(classifyText("今日もパンを焼きすぎた笑", "ja").scores.entertaining).toBeGreaterThan(0);
  });

  it("reads parenthesised list numbers and euros written out", () => {
    expect(classifyText("(1) Weigh the beans\n(2) Heat the water").scores.informative).toBe(3);
    expect(classifyText("Only 20 euros this week").scores.promotional).toBeGreaterThanOrEqual(3);
  });
});

describe("the language of an imported caption", () => {
  it("is not Japanese for a drawn face, nor another language for a word or two of it", () => {
    expect(detectLanguage(String.raw`Monday mood ¯\_(ツ)_/¯ new drop this week, link in bio`)).toBe("en");
    expect(detectLanguage(String.raw`오늘 신상 오픈! 다들 와주세요 ¯\_(ツ)_/¯`)).toBe("ko");
    expect(detectLanguage(String.raw`Comenta cuál prefieres para la próxima semana ¯\_(ツ)_/¯`)).toBe("es");
    expect(detectLanguage("lol (ノ°▽°)ノ彡┻━┻ mondays are like that for the whole team")).toBe("en");
    expect(detectLanguage("Our matcha latte 抹茶 is back today for the whole season, come and try it with your friends")).toBe("en");
    expect(detectLanguage("Our new store in 東京 opens this weekend, come and say hello")).toBe("en");
    expect(detectLanguage("Thanks to everyone who came to the opening night, 감사합니다!")).toBe("en");
    expect(detectLanguage("Namaste from the whole team in Delhi, नमस्ते and see you soon")).toBe("en");
  });

  it("keeps Chinese with a stray の Chinese", () => {
    expect(detectLanguage("今天新品上市，欢迎来店里看看の小物")).toBe("zh-Hans");
  });

  it("keeps short Japanese captions with a single kana Japanese", () => {
    for (const caption of ["今日の一枚", "春の新作", "東京の夜", "今日は", "本日の営業", "週末の朝 #cafe #tokyo", "今日の一枚 #photography #camera #japan"]) {
      expect(detectLanguage(caption), caption).toBe("ja");
    }
  });

  it("leaves out a whole drawn face, short caption or not", () => {
    expect(detectLanguage("ugh (ノ°▽°)ノ彡┻━┻")).toBeNull();
    expect(detectLanguage("lol (ノಠ益ಠ)ノ彡┻━┻")).toBeNull();
    expect(detectLanguage("(東京)の新作です")).toBe("ja");
  });

  it("reads a caption of tags alone from its tags in another script", () => {
    expect(detectLanguage("#東京 #カフェ #抹茶 #coffee #latte #cafehopping")).toBe("ja");
  });

  it("keeps captions in other scripts with Latin brand names, hashtags and links in them", () => {
    expect(detectLanguage("新しいiPhone 16 Proケースが入荷しました！ #iphone #apple #newarrival")).toBe("ja");
    expect(detectLanguage("本日限定！全品半額セール開催中 https://shop.example.test/sale")).toBe("ja");
    expect(detectLanguage("星巴克 Starbucks Reserve 新品上市，欢迎品尝 #coffee #starbucks")).toBe("zh-Hans");
    expect(detectLanguage("오늘 Starbucks Reserve 신메뉴 출시 @starbuckskorea")).toBe("ko");
    expect(detectLanguage("हमारा नया Summer Collection आ गया है #fashion #summer")).toBe("hi");
    // A caption of nothing but tags is read from its tags.
    expect(detectLanguage("#抹茶 #カフェ #東京")).toBe("ja");
  });

  it("still labels the hand-labelled set, or says it cannot tell", () => {
    const wrong = LABELLED.map((item) => [item.language, detectLanguage(item.text), item.text]).filter(([want, got]) => got !== want);
    expect(wrong.filter(([, got]) => got !== null)).toEqual([]);
    expect(wrong.length).toBeLessThanOrEqual(3);
  });

  it("gives a Spanish caption with a face the Spanish word list", () => {
    expect(classifyText(String.raw`Comenta cuál prefieres para la próxima semana ¯\_(ツ)_/¯`).type).toBe("interactive");
  });
});
