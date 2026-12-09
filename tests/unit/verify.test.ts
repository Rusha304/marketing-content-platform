import { describe, expect, it } from "vitest";
import type { FactAttributeName, FactValue } from "@/lib/campaigns/model";
import { extractClaims, unmatchedClaims, type ClaimKind, type CopyField, type Known } from "@/lib/facts/verify";

let nextId = 0;
function fact(attribute: FactAttributeName, valueText: string, values: Partial<FactValue> = {}): FactValue {
  nextId += 1;
  return {
    id: `fact-${nextId}`,
    subject: "Spring sale",
    attribute,
    valueText,
    valueNumber: null,
    currency: null,
    valueDate: null,
    ...values,
  };
}

// Facts whose valueText holds no digits, so only the structured value can back a claim.
const discount20 = fact("discount", "Spring discount on everything", { valueNumber: 20 });
const priceUsd39 = fact("price", "Basic plan, monthly", { valueNumber: 39, currency: "USD" });
const priceKrw39000 = fact("price", "베이직 요금제", { valueNumber: 39000, currency: "KRW" });
const endsMarch31 = fact("promo_end_date", "Sale ends at the end of March", { valueDate: "2027-03-31" });

/** The text of each claim in a caption that nothing backs. */
function unbacked(text: string, known: Partial<Known> = {}): string[] {
  return unmatchedClaims([{ field: "caption", text }], { facts: [], texts: [], ...known }).map((claim) => claim.text);
}

/** Where a token sits in a text, as a claim reports it. */
function at(text: string, token: string): { start: number; end: number } {
  const start = text.indexOf(token);
  return { start, end: start + token.length };
}

const ENGLISH_CAPTION =
  "Spring Sale: 20% off everything until March 31, 2027. Plans from $39/month (was $49). " +
  "The first 500 customers get a free tote. Call (555) 014-2000 or visit https://example.com/sale. #SpringSale2027";

const KOREAN_CAPTION =
  "봄 세일! 3월 31일(수)까지 전 품목 20% 할인 🌸 39,000원부터, 멤버십 회원은 25% 추가 할인. " +
  "선착순 100명 사은품 증정. 문의 02-555-0142 또는 shop.example.co.kr/sale {{confirm:terms}} #봄세일2027";

describe("extractClaims", () => {
  // Each form inside a sentence, so the edges of the token are tested too.
  it.each<[string, ClaimKind, string]>([
    // English
    ["Shop https://Example.com/sale today", "url", "https://Example.com/sale"],
    ["See www.example.com/spring.", "url", "www.example.com/spring"],
    ["Find us at example.com.", "url", "example.com"],
    ["Order at shop.example.co.kr/sale now", "url", "shop.example.co.kr/sale"],
    ["Write to hello@shop24.co.kr today", "url", "hello@shop24.co.kr"],
    ["Web:shop.example.com", "url", "shop.example.com"],
    ["Save 20% today", "percent", "20%"],
    ["Save 20 % today", "percent", "20 %"],
    ["Save 20 percent today", "percent", "20 percent"],
    ["Only $39 a month", "amount", "$39"],
    ["Only $39.99 a month", "amount", "$39.99"],
    ["Only US$39 a month", "amount", "US$39"],
    ["Only €39 a month", "amount", "€39"],
    ["Only £39 a month", "amount", "£39"],
    ["Only ¥3,900 a month", "amount", "¥3,900"],
    ["Only ₩39,000 a month", "amount", "₩39,000"],
    ["Only 39 USD a month", "amount", "39 USD"],
    ["Only USD 39 a month", "amount", "USD 39"],
    ["Only KRW 39,000 a month", "amount", "KRW 39,000"],
    ["Only CA$39 a month", "amount", "CA$39"],
    ["Only SGD 39,000 a month", "amount", "SGD 39,000"],
    ["Raised $1.5M so far", "amount", "$1.5M"],
    ["Only 39 dollars a month", "amount", "39 dollars"],
    ["Only 5,000 won a month", "amount", "5,000 won"],
    ["Ends March 31, 2027.", "date", "March 31, 2027"],
    ["Ends Mar 31, 2027.", "date", "Mar 31, 2027"],
    ["Ends 31 March 2027.", "date", "31 March 2027"],
    ["Ends March 31.", "date", "March 31"],
    ["Ends Mar. 31st!", "date", "Mar. 31st"],
    ["Ends Wednesday, March 31.", "date", "Wednesday, March 31"],
    ["Ends 2027-03-31.", "date", "2027-03-31"],
    ["Ends 2027/3/31.", "date", "2027/3/31"],
    ["Ends 3/31.", "date", "3/31"],
    ["Ends 3/31/2027.", "date", "3/31/2027"],
    ["Ends 31/3/2027.", "date", "31/3/2027"],
    ["Call +82 2-555-0142 now", "phone", "+82 2-555-0142"],
    ["Call +1 (555) 014-2000 now", "phone", "+1 (555) 014-2000"],
    ["Call (555) 014-2000 now", "phone", "(555) 014-2000"],
    ["Call 555-0142 now", "phone", "555-0142"],
    ["Our 1st store", "number", "1st"],
    ["Over 1,200 customers", "number", "1,200"],
    ["10k followers", "number", "10k"],
    ["#SpringSale2027", "number", "2027"],
    // Korean
    ["shop.example.co.kr에서 확인하세요", "url", "shop.example.co.kr"],
    ["지금 20% 할인", "percent", "20%"],
    ["지금 20퍼센트 할인", "percent", "20퍼센트"],
    ["지금 20프로 할인", "percent", "20프로"],
    ["단돈 39,000원부터", "amount", "39,000원"],
    ["단돈 39000원부터", "amount", "39000원"],
    ["단돈 39,000 원부터", "amount", "39,000 원"],
    ["단돈 3만원부터", "amount", "3만원"],
    ["단돈 3만 원부터", "amount", "3만 원"],
    ["단돈 3만 9천원부터", "amount", "3만 9천원"],
    ["단돈 1.5만원부터", "amount", "1.5만원"],
    ["단돈 39달러부터", "amount", "39달러"],
    ["단돈 US$39부터", "amount", "US$39"],
    ["단돈 JP¥3,900부터", "amount", "JP¥3,900"],
    ["2027년 3월 31일까지", "date", "2027년 3월 31일"],
    ["2027. 3. 31.까지", "date", "2027. 3. 31."],
    ["2027.03.31까지", "date", "2027.03.31"],
    ["3월 31일까지", "date", "3월 31일"],
    ["3월 31일(수)까지", "date", "3월 31일(수)"],
    ["3.31(수)까지", "date", "3.31(수)"],
    ["문의 02-555-0142", "phone", "02-555-0142"],
    ["문의 010-1234-5678", "phone", "010-1234-5678"],
    ["문의 1588-1234", "phone", "1588-1234"],
    ["혜택 3가지", "number", "3"],
    ["사은품 5개", "number", "5"],
    ["방문객 3만 명", "number", "3만"],
    ["#봄세일2027", "number", "2027"],
  ])("reads %j as one %s claim", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
  });

  it("finds nothing in copy without numbers or links", () => {
    expect(extractClaims("Fresh flowers, arranged by hand and delivered with love.")).toEqual([]);
    expect(extractClaims("봄맞이 신상품을 지금 만나보세요!")).toEqual([]);
  });

  it("skips placeholder tokens", () => {
    expect(extractClaims("Ends {{confirm:promo_end_date}}. Call {{confirm:contact}} or visit {{confirm:link}}.")).toEqual([]);
  });

  it("checks what a malformed token holds, since it is published as written, and reports the token too", () => {
    expect(extractClaims("Now {{confirm:$19 until April 1}}").map(({ kind, text }) => [kind, text])).toEqual([
      ["amount", "{{confirm:$19 until April 1}}"],
      ["amount", "$19"],
      ["date", "April 1"],
    ]);
  });

  it.each<[string, ClaimKind, string]>([
    ["Only {{confirm:sale_price}} today", "amount", "{{confirm:sale_price}}"],
    ["Ends {{confirm:end_date}}", "date", "{{confirm:end_date}}"],
    ["Save {{discount}} now", "percent", "{{discount}}"],
    ["Call {{confirm:phone}}", "phone", "{{confirm:phone}}"],
    ["Visit {{website}}", "url", "{{website}}"],
    ["Hi {{name}}", "number", "{{name}}"],
  ])("reports a token that is not a checklist placeholder: %j", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
  });

  it.each<[string, ClaimKind, string]>([
    ["خصم ٥٠٪ اليوم", "percent", "٥٠٪"],
    ["فقط ٣٩٫٩٩ اليوم", "number", "٣٩٫٩٩"],
    ["تخفیف ۵۰٪ امروز", "percent", "۵۰٪"],
    ["केवल ₹३९९ में", "amount", "₹३९९"],
    ["আজ ১২,৩৪৫ জন", "number", "১২,৩৪৫"],
    ["ลด ๕๐% วันนี้", "percent", "๕๐%"],
    ["Save 𝟓𝟎% now", "percent", "𝟓𝟎%"],
  ])("reads digits of another script: %j", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
  });

  it.each<[string, ClaimKind, string]>([
    // English
    ["Save fifty percent this week", "percent", "fifty percent"],
    ["Everything half price today", "percent", "half price"],
    ["Half-off everything", "percent", "Half-off"],
    ["Only twenty-five dollars", "amount", "twenty-five dollars"],
    ["Hurry, two days left", "number", "two"],
    ["One day only", "number", "One"],
    ["One percent back", "percent", "One percent"],
    ["A dozen roses", "number", "A dozen"],
    ["Over two hundred and fifty customers", "number", "two hundred and fifty"],
    ["Join a thousand members", "number", "a thousand"],
    // Korean
    ["단돈 만 원!", "amount", "만 원"],
    ["단돈 삼만원부터", "amount", "삼만원"],
    ["단돈 오천 원", "amount", "오천 원"],
    ["단돈 삼만 오천 원", "amount", "삼만 오천 원"],
    ["지금 이십 퍼센트 할인", "percent", "이십 퍼센트"],
    ["지금 오십 프로 할인", "percent", "오십 프로"],
    ["혜택 두 가지", "number", "두 가지"],
    ["세 달 무료", "number", "세 달"],
    ["한 달 무료", "number", "한 달"],
    ["열두 개 한정", "number", "열두 개"],
    ["이틀 남았어요", "number", "이틀"],
  ])("reads a number written in words: %j", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
  });

  it.each<[string, string]>([
    ["Offer ends this Friday", "Friday"],
    ["Open Saturdays", "Saturdays"],
    ["Open Mon–Fri", "Mon–Fri"],
    ["Open Monday to Friday", "Monday to Friday"],
    ["금요일까지", "금요일"],
    ["월~금 영업", "월~금"],
    ["Sale ends in March", "March"],
    ["Spring into May", "May"],
    ["Ends June", "June"],
  ])("reads a weekday or month standing alone as a date: %j", (text, token) => {
    expect(extractClaims(text)).toEqual([{ kind: "date", text: token, ...at(text, token) }]);
  });

  it.each([
    "Buy one, get one free",
    "One of a kind, for the one you love",
    "Someone, anyone, often: a tone for the network",
    "Second to none. Be the first to know.",
    "May your spring be bright. March into the season!",
    "We sat in the sun on a wed afternoon",
    "신입 사원 모집, 연구원 환영, 회원 전용",
    "한 번 더 생각해 보세요. 한 해 동안 감사했습니다.",
    "천천히 즐기세요. 이 프로그램은 특별해요.",
    "봄 세일 중! 지금 만나보세요. 백화점 단독.",
    "네, 맞아요. 두 번째 방문도 환영해요.",
  ])("reads no number, weekday or month in ordinary copy: %j", (text) => {
    expect(extractClaims(text)).toEqual([]);
  });

  it.each<[string, ClaimKind, string]>([
    ["Wait...25% off", "percent", "25%"],
    ["할인,25%", "percent", "25%"],
    ["단돈...39,000원", "amount", "39,000원"],
    ["Only...39 USD", "amount", "39 USD"],
    ["Ends...3/30", "date", "3/30"],
    ["Ends...2027-03-31", "date", "2027-03-31"],
    ["Call...02-555-0142", "phone", "02-555-0142"],
  ])("reads a claim right after punctuation: %j", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
  });

  it("does not read words joined by a dot as a link", () => {
    expect(extractClaims("Spring.Sale ends soon, e.g. this week")).toEqual([]);
  });

  it("still reads the claims around a placeholder, at their own offsets", () => {
    const text = "Save 20% until {{confirm:promo_end_date}}, from $39.";
    expect(extractClaims(text)).toEqual([
      { kind: "percent", text: "20%", ...at(text, "20%") },
      { kind: "amount", text: "$39", ...at(text, "$39") },
    ]);
  });

  it("reports a token once, as its most specific kind", () => {
    expect(extractClaims("$39,000").map((claim) => claim.kind)).toEqual(["amount"]);
    expect(extractClaims("3만 9천원").map((claim) => claim.kind)).toEqual(["amount"]);
    expect(extractClaims("March 31, 2027").map((claim) => claim.kind)).toEqual(["date"]);
    expect(extractClaims("2027년 3월 31일").map((claim) => claim.kind)).toEqual(["date"]);
    expect(extractClaims("02-555-0142").map((claim) => claim.kind)).toEqual(["phone"]);
    expect(extractClaims("example.com/sale2027").map((claim) => claim.kind)).toEqual(["url"]);
  });

  it.each([ENGLISH_CAPTION, KOREAN_CAPTION])("puts every digit of a caption inside exactly one claim: %j", (caption) => {
    const claims = extractClaims(caption);
    for (const claim of claims) expect(caption.slice(claim.start, claim.end)).toBe(claim.text);
    const withoutPlaceholders = caption.replace(/\{\{confirm:[a-z_]+\}\}/g, (token) => " ".repeat(token.length));
    for (const digit of withoutPlaceholders.matchAll(/\d/g)) {
      const covering = claims.filter((claim) => claim.start <= digit.index && digit.index < claim.end);
      expect(covering, `digit at ${digit.index}`).toHaveLength(1);
    }
  });

  it("lets the 24/7 stock phrase through, and nothing like it", () => {
    expect(extractClaims("Support 24/7")).toEqual([]);
    expect(extractClaims("24/7 상담 가능")).toEqual([]);
    expect(extractClaims("Support 24/6")).not.toEqual([]);
  });

  it("reads a day that does not exist as plain numbers", () => {
    expect(extractClaims("Ends 2/30").map(({ kind, text }) => [kind, text])).toEqual([
      ["number", "2"],
      ["number", "30"],
    ]);
  });

  it("reads a range of years as numbers, not a phone number", () => {
    expect(extractClaims("Our 2026-2027 season").map(({ kind, text }) => [kind, text])).toEqual([
      ["number", "2026"],
      ["number", "2027"],
    ]);
  });

  it("checks digits glued to letters too", () => {
    expect(extractClaims("B2B partners").map(({ kind, text }) => [kind, text])).toEqual([["number", "2"]]);
  });

  it("does not read a Korean loanword after a number as money", () => {
    expect(extractClaims("1 원데이 클래스").map(({ kind, text }) => [kind, text])).toEqual([["number", "1"]]);
  });

  it("reads full-width digits", () => {
    expect(extractClaims("단돈 ３９，０００원")).toEqual([{ kind: "amount", text: "３９，０００원", start: 3, end: 10 }]);
  });
});

describe("unmatchedClaims: links", () => {
  it("matches the target link after normalising case, www and a trailing slash", () => {
    expect(unbacked("Shop at https://www.Example.com/sale/", { texts: ["https://example.com/sale"] })).toEqual([]);
  });

  it("matches a link written without a scheme", () => {
    expect(unbacked("Shop at example.com/sale", { texts: ["https://example.com/sale"] })).toEqual([]);
  });

  it("matches a bare domain to any known link on the same host", () => {
    expect(unbacked("Find us at example.com", { texts: ["https://example.com/sale"] })).toEqual([]);
    expect(unbacked("shop.example.co.kr에서 확인하세요", { texts: ["https://shop.example.co.kr/sale"] })).toEqual([]);
  });

  it("flags a path the known link does not have", () => {
    expect(unbacked("Shop at example.com/promo", { texts: ["https://example.com/sale"] })).toEqual(["example.com/promo"]);
  });

  it("flags another scheme, when both links name one", () => {
    expect(unbacked("Shop at http://example.com/sale", { texts: ["https://example.com/sale"] })).toEqual(["http://example.com/sale"]);
    expect(unbacked("Shop at https://example.com/sale", { texts: ["example.com/sale"] })).toEqual([]);
  });

  it("flags another host", () => {
    expect(unbacked("Shop at https://example.net/sale", { texts: ["https://example.com/sale"] })).toEqual([
      "https://example.net/sale",
    ]);
  });

  it("accepts a link written in a cited fact", () => {
    const booking = fact("contact", "Book online at https://example.com/book");
    expect(unbacked("Book at example.com/book", { facts: [booking] })).toEqual([]);
  });

  it("accepts an email address only as written in a fact", () => {
    const contact = fact("contact", "Email hello@example.com");
    expect(unbacked("Write to Hello@Example.com", { facts: [contact] })).toEqual([]);
    expect(unbacked("Write to sales@example.com", { facts: [contact] })).toEqual(["sales@example.com"]);
    // A lookalike "@" makes an address that only looks right.
    expect(unbacked("Write to hello﹫example.com", { facts: [contact] })).toEqual(["hello﹫example.com"]);
  });
});

describe("unmatchedClaims: lookalike links", () => {
  const sale = { texts: ["https://shop.example.com/sale"] };

  it.each([
    // A lookalike slash turns the real host into a user name: these go to evil.com.
    "https://shop.example.com∕@evil.com/sale", // division slash
    "https://shop.example.com⁄@evil.com/sale", // fraction slash
    "https://shop.example.com⧸@evil.com/sale", // big solidus
    "https://shop.example.com／@evil.com/sale", // fullwidth solidus
    "https://shop.example.com＼@evil.com/sale", // fullwidth reverse solidus
    // A lookalike full stop that a browser reads as a dot: these go to evil.ru.
    "https://shop.example.com。evil.ru", // ideographic full stop
    "https://shop.example.com｡evil.ru", // halfwidth ideographic full stop
    "https://shop.example.com﹒evil.ru", // small full stop
    "https://shop.example.com․evil.ru", // one dot leader
    // Lookalike and real "@".
    "https://shop.example.com＠evil.com", // fullwidth commercial at
    "https://shop.example.com﹫evil.com", // small commercial at
    "https://shop.example.com@evil.com/sale",
    "https://user@shop.example.com/sale",
    // Another host that starts the same.
    "https://shop.exаmple.com/sale", // Cyrillic a
    "https://shop.example.com.evil.ru",
    "https://shop.example.com.рф",
    "https://shop.example.com.한국",
  ])("flags %j, which looks like the known link but is not", (link) => {
    expect(unbacked(`Shop ${link} now`, sale)).toEqual([link]);
  });

  it("flags a lookalike in a link with no scheme", () => {
    expect(unbacked("Visit shop.example.com∕@evil.com/sale", sale)).toEqual(["shop.example.com∕@evil.com/sale"]);
    expect(unbacked("Visit shop.example.com＼@evil.com today", sale)).toEqual(["shop.example.com＼@evil.com"]);
    expect(unbacked("Visit shop.example.com。evil.ru today", sale)).toEqual(["shop.example.com。evil.ru"]);
  });

  it.each([
    "Shop https://shop.example.com/sale。",
    "https://shop.example.com/sale에서 확인하세요",
    "Shop (https://shop.example.com/sale)!",
    "Shop https://shop.example.com/sale!🌸",
    "See shop.example.com's spring sale",
    "홈페이지shop.example.com에서 확인하세요",
  ])("still matches the known link with punctuation, a particle or emoji after it: %j", (text) => {
    expect(unbacked(text, sale)).toEqual([]);
  });

  it("reads the link field whole and compares it as a parsed link", () => {
    const known: Known = { facts: [], texts: ["https://example.test/spring"] };
    const link = (text: string) => unmatchedClaims([{ field: "link", text }], known);
    const lookalike = "https://example.test∕@evil.test/spring";
    expect(link(lookalike)).toEqual([{ kind: "url", text: lookalike, field: "link", start: 0, end: lookalike.length }]);
    expect(link("https://user@example.test/spring").map((claim) => claim.text)).toEqual(["https://user@example.test/spring"]);
    expect(link("https://example.test/spring evil.test").map((claim) => claim.text)).toEqual(["https://example.test/spring evil.test"]);
    expect(link("https://EXAMPLE.test/spring/")).toEqual([]);
    expect(link(" https://example.test/spring ")).toEqual([]);
  });
});

describe("unmatchedClaims: bare domains", () => {
  const sale = { texts: ["https://shop.example.com/sale"] };

  it.each([
    "spring-deals.ru",
    "deals.it",
    "sunrise.cafe",
    "glow.salon",
    "fit.studio",
    "mybrand.club",
    "ourshop.blog",
    "mybrand.shop",
    "mybrand.co",
    "mybrand.tv",
    "EXAMPLE.COM",
    "Evil.Com",
    "bücher.de",
    "예시.한국",
    "例子.中国",
    "пример.рф",
    "xn--vv4b11d.xn--3e0b707e",
  ])("flags the invented domain %j", (domain) => {
    expect(unbacked(`Book now at ${domain} today`, sale)).toEqual([domain]);
  });

  it("reads a Korean particle after a domain in Korean", () => {
    expect(unbacked("예약은 예시.한국에서 하세요", sale)).toEqual(["예시.한국"]);
    expect(unbacked("예약은 예시.한국에서 하세요", { texts: ["https://예시.한국/book"] })).toEqual([]);
    expect(unbacked("https://예시.한국/book", { texts: ["https://예시.한국/book"] })).toEqual([]);
  });

  it.each([
    "Mr.Smith says hi",
    "Visit our St.Louis store",
    "Dr.Love is in",
    "Acme Co.Ltd",
    "Hi there.It's spring",
    "Thanks.So excited",
    "Built with Node.js",
    "감사합니다.한국 최고의 꽃집",
    "新商品が入荷しました。ストアでお待ちしています",
  ])("does not read words joined by a full stop as a domain: %j", (text) => {
    expect(unbacked(text)).toEqual([]);
  });
});

describe("unmatchedClaims: percentages", () => {
  it("matches a fact's value", () => {
    expect(unbacked("Save 20% today", { facts: [discount20] })).toEqual([]);
    expect(unbacked("지금 20퍼센트 할인", { facts: [discount20] })).toEqual([]);
    expect(unbacked("지금 20프로 할인", { facts: [discount20] })).toEqual([]);
  });

  it("flags a different percentage", () => {
    expect(unbacked("Save 25% today", { facts: [discount20] })).toEqual(["25%"]);
  });

  it("matches a percentage written in a fact or typed in", () => {
    expect(unbacked("Save 20 percent", { facts: [fact("terms", "20% off full-price items")] })).toEqual([]);
    expect(unbacked("Save 20%", { texts: ["20%"] })).toEqual([]);
  });

  it("is not backed by a plain number", () => {
    expect(unbacked("Save 20%", { texts: ["Our 20 best sellers"] })).toEqual(["20%"]);
  });

  it("is not backed by a price", () => {
    expect(unbacked("Save 39%", { facts: [priceUsd39] })).toEqual(["39%"]);
    // Even one whose currency was not read.
    expect(unbacked("Save 39%", { facts: [fact("price", "Basic plan", { valueNumber: 39 })] })).toEqual(["39%"]);
  });

  it("is not backed by the value of a fact that is not a discount", () => {
    expect(unbacked("Save 30% now", { facts: [fact("feature", "30-day free trial", { valueNumber: 30 })] })).toEqual(["30%"]);
    expect(unbacked("3% cashback", { facts: [fact("location", "3 locations", { valueNumber: 3 })] })).toEqual(["3%"]);
    expect(unbacked("500% more", { facts: [fact("other", "Over 500 members", { valueNumber: 500 })] })).toEqual(["500%"]);
    // Unless its text writes the value as a percentage.
    expect(unbacked("Save 30% now", { facts: [fact("terms", "30% off the second item", { valueNumber: 30 })] })).toEqual([]);
  });
});

describe("unmatchedClaims: amounts", () => {
  it("matches a fact's value and currency", () => {
    expect(unbacked("Only $39 a month", { facts: [priceUsd39] })).toEqual([]);
    expect(unbacked("Only 39 USD a month", { facts: [priceUsd39] })).toEqual([]);
    expect(unbacked("단돈 39달러", { facts: [priceUsd39] })).toEqual([]);
  });

  it("flags a nearby amount", () => {
    expect(unbacked("Only $40 a month", { facts: [priceUsd39] })).toEqual(["$40"]);
  });

  it("allows less than half a cent of difference, and no more", () => {
    const cents = fact("price", "Basic plan", { valueNumber: 39.994, currency: "USD" });
    expect(unbacked("Only $39.99", { facts: [cents] })).toEqual([]);
    expect(unbacked("Only $39.98", { facts: [cents] })).toEqual(["$39.98"]);
  });

  it("holds an amount in words to the price", () => {
    expect(unbacked("Only 39 dollars", { facts: [priceUsd39] })).toEqual([]);
    expect(unbacked("Save 20 dollars", { facts: [discount20] })).toEqual(["20 dollars"]);
  });

  it("flags the right number in the wrong currency", () => {
    expect(unbacked("Only €39 a month", { facts: [priceUsd39] })).toEqual(["€39"]);
    expect(unbacked("Only ₩39,000", { facts: [fact("price", "Basic plan", { valueNumber: 39000, currency: "JPY" })] })).toEqual([
      "₩39,000",
    ]);
  });

  it("matches any currency when the fact names none", () => {
    expect(unbacked("Only $39", { facts: [fact("price", "Basic plan", { valueNumber: 39 })] })).toEqual([]);
  });

  it.each(["39,000원", "39000원", "₩39,000", "KRW 39,000", "3만 9천원", "3만9천원"])("matches %s to a 39,000 won fact", (token) => {
    expect(unbacked(`단돈 ${token}부터`, { facts: [priceKrw39000] })).toEqual([]);
  });

  it("flags 3만원 when the price is 39,000 won", () => {
    expect(unbacked("단돈 3만원부터", { facts: [priceKrw39000] })).toEqual(["3만원"]);
  });

  it("matches an amount or plain number in a typed value, keeping the currency", () => {
    expect(unbacked("Only $39", { texts: ["Basic plan $39"] })).toEqual([]);
    expect(unbacked("Only €39", { texts: ["Basic plan $39"] })).toEqual(["€39"]);
    expect(unbacked("39,000원부터", { texts: ["Spring menu from 39,000"] })).toEqual([]);
  });

  it("is not backed by the day of a date", () => {
    expect(unbacked("Only $31", { facts: [endsMarch31] })).toEqual(["$31"]);
  });

  it("is not backed by a discount percentage", () => {
    expect(unbacked("Save $20", { facts: [discount20] })).toEqual(["$20"]);
    expect(unbacked("Save $20", { facts: [fact("discount", "20% off", { valueNumber: 20 })] })).toEqual(["$20"]);
  });

  it("holds a plain number in a fact's text to the fact's currency", () => {
    const won = fact("price", "39,000", { valueNumber: 39000, currency: "KRW" });
    expect(unbacked("Only $39,000", { facts: [won] })).toEqual(["$39,000"]);
    expect(unbacked("단돈 39,000원", { facts: [won] })).toEqual([]);
  });

  it.each<[string, FactValue]>([
    ["Get $30 off today", fact("terms", "Valid for 30 days from purchase")],
    ["단돈 30원", fact("terms", "구매 후 30일 이내")],
    ["Entry just $10", fact("hours", "Open 10-7 daily")],
    ["Just $12", fact("location", "12 Pier Street")],
    ["단돈 30,000원", fact("other", "Over 30,000 members")],
    ["Only €30", fact("feature", "30-day free trial", { valueNumber: 30 })],
    ["Only $500", fact("other", "Over 500 members", { valueNumber: 500 })],
  ])("is not backed by a plain number in a fact that is not about money: %j", (text, backer) => {
    expect(unbacked(text, { facts: [backer] })).toHaveLength(1);
    // The number itself is still backed.
    expect(unbacked(text.replace(/[$€]|원/g, ""), { facts: [backer] })).toEqual([]);
  });

  it("is backed by a plain number in a price, or in a fact that names a currency", () => {
    expect(unbacked("Only $39", { facts: [fact("price", "Basic plan 39")] })).toEqual([]);
    expect(unbacked("A $50 gift card", { facts: [fact("other", "Gift card worth 50", { currency: "USD" })] })).toEqual([]);
  });
});

describe("unmatchedClaims: numbers in words", () => {
  it("lets a unit taken once back the copy's one of it, and nothing else", () => {
    const sameDay = fact("feature", "Same-day full tune-up");
    expect(unbacked("Your bike, ready in one day.", { facts: [sameDay] })).toEqual([]);
    expect(unbacked("A full tune-up in 1 day.", { facts: [sameDay] })).toEqual([]);
    expect(unbacked("A full tune-up in one day.", { texts: ["Full tune-up in a day"] })).toEqual([]);
    expect(unbacked("Booked in one hour.", { texts: ["Booked within an hour"] })).toEqual([]);
    // Another unit, another count, or a "1" that counts nothing is still a claim.
    expect(unbacked("Your bike, ready in one week.", { facts: [sameDay] })).toEqual(["one"]);
    expect(unbacked("Get 1 free gift with your tune-up.", { facts: [sameDay] })).toEqual(["1"]);
    // A rate, "the same days" or a grade says no one of anything.
    expect(unbacked("Free for one month.", { texts: ["Only $49 a month"] })).toEqual(["one"]);
    expect(unbacked("Open one day a week.", { texts: ["Open 24 hours a day, 7 days a week"] })).toEqual(["one"]);
    expect(unbacked("Ready in one day.", { texts: ["Open the same days as the shop"] })).toEqual(["one"]);
    expect(unbacked("Your bike, ready in one day.", { facts: [fact("feature", "Full tune-up by our mechanics")] })).toEqual(["one"]);
  });

  it("holds a percentage in words to the fact's value", () => {
    const half = fact("discount", "Spring discount", { valueNumber: 50 });
    expect(unbacked("Save fifty percent", { facts: [half] })).toEqual([]);
    expect(unbacked("Everything half price", { facts: [half] })).toEqual([]);
    expect(unbacked("Save fifty percent", { facts: [discount20] })).toEqual(["fifty percent"]);
    expect(unbacked("Everything half off", { facts: [discount20] })).toEqual(["half off"]);
    expect(unbacked("지금 이십 퍼센트 할인", { facts: [discount20] })).toEqual([]);
  });

  it("holds an amount in words to the price", () => {
    const twenty = fact("price", "Basic plan", { valueNumber: 20, currency: "USD" });
    expect(unbacked("Only twenty dollars", { facts: [twenty] })).toEqual([]);
    expect(unbacked("Only twenty euros", { facts: [twenty] })).toEqual(["twenty euros"]);
    expect(unbacked("Only twenty dollars", { facts: [fact("terms", "Valid for twenty days")] })).toEqual(["twenty dollars"]);
    const tenThousandWon = fact("price", "Basic plan", { valueNumber: 10000, currency: "KRW" });
    expect(unbacked("단돈 만 원!", { facts: [tenThousandWon] })).toEqual([]);
    expect(unbacked("단돈 만 원!", { facts: [priceKrw39000] })).toEqual(["만 원"]);
    expect(unbacked("단돈 삼만 구천 원", { facts: [priceKrw39000] })).toEqual([]);
  });

  it("holds a number in words to a fact, written in words or digits", () => {
    expect(unbacked("Hurry, two days left!")).toEqual(["two"]);
    expect(unbacked("Hurry, two days left!", { facts: [fact("terms", "Ends in 2 days")] })).toEqual([]);
    expect(unbacked("Join 30 members", { facts: [fact("other", "Over thirty members")] })).toEqual([]);
    expect(unbacked("A dozen roses", { facts: [fact("feature", "12 roses")] })).toEqual([]);
    expect(unbacked("세 달 무료", { facts: [fact("terms", "3 months free")] })).toEqual([]);
    expect(unbacked("네 달 무료", { facts: [fact("terms", "3 months free")] })).toEqual(["네 달"]);
  });

  it("holds digits of another script to the fact's value", () => {
    const half = fact("discount", "Spring discount", { valueNumber: 50 });
    expect(unbacked("ลด ๕๐% วันนี้", { facts: [half] })).toEqual([]);
    expect(unbacked("ลด ๕๐% วันนี้", { facts: [discount20] })).toEqual(["๕๐%"]);
    expect(unbacked("केवल ₹३९९", { facts: [fact("price", "Basic plan", { valueNumber: 399, currency: "INR" })] })).toEqual([]);
    expect(unbacked("فقط ٣٩ اليوم", { facts: [priceUsd39] })).toEqual([]);
    expect(unbacked("فقط ٤٩ اليوم", { facts: [priceUsd39] })).toEqual(["٤٩"]);
  });
});

describe("unmatchedClaims: dates", () => {
  it.each(["March 31, 2027", "Mar 31, 2027", "31 March 2027", "March 31", "Mar. 31st", "2027-03-31", "3/31", "31/3/2027", "2027년 3월 31일", "2027. 3. 31.", "3월 31일", "3월 31일(수)"])(
    "matches %s to a fact dated 2027-03-31",
    (token) => {
      expect(unbacked(`Ends ${token}`, { facts: [endsMarch31] })).toEqual([]);
    },
  );

  it("flags the next day", () => {
    expect(unbacked("Ends April 1", { facts: [endsMarch31] })).toEqual(["April 1"]);
    expect(unbacked("4월 1일까지", { facts: [endsMarch31] })).toEqual(["4월 1일"]);
  });

  it("flags the right day in the wrong year", () => {
    expect(unbacked("Ends March 31, 2028", { facts: [endsMarch31] })).toEqual(["March 31, 2028"]);
    expect(unbacked("2028년 3월 31일까지", { facts: [endsMarch31] })).toEqual(["2028년 3월 31일"]);
  });

  it("flags a weekday that does not fit the date", () => {
    // 31 March 2027 is a Wednesday (수), not a Thursday (목).
    expect(unbacked("3월 31일(목)까지", { facts: [endsMarch31] })).toEqual(["3월 31일(목)"]);
    expect(unbacked("Ends Thursday, March 31", { facts: [endsMarch31] })).toEqual(["Thursday, March 31"]);
  });

  it("matches a date written in a fact or typed in", () => {
    expect(unbacked("Ends Mar 31, 2027", { facts: [fact("promo_end_date", "Offer ends 31 March 2027")] })).toEqual([]);
    expect(unbacked("Ends Mar 31, 2027", { texts: ["2027-03-31"] })).toEqual([]);
  });

  it("does not let a date without a year back one with a year", () => {
    expect(unbacked("Ends March 31", { texts: ["Ends March 31"] })).toEqual([]);
    expect(unbacked("Ends March 31, 2027", { texts: ["Ends March 31"] })).toEqual(["March 31, 2027"]);
  });
});

describe("unmatchedClaims: weekdays and months standing alone", () => {
  // 31 March 2027 is a Wednesday (수요일).
  it("matches a weekday to the weekday of a cited date", () => {
    expect(unbacked("Offer ends Wednesday", { facts: [endsMarch31] })).toEqual([]);
    expect(unbacked("수요일까지 할인", { facts: [endsMarch31] })).toEqual([]);
    expect(unbacked("Offer ends Wednesday", { texts: ["2027-03-31"] })).toEqual([]);
  });

  it("flags another weekday, or any weekday when nothing is dated", () => {
    expect(unbacked("Offer ends this Friday", { facts: [endsMarch31] })).toEqual(["Friday"]);
    expect(unbacked("금요일까지 할인", { facts: [endsMarch31] })).toEqual(["금요일"]);
    expect(unbacked("Offer ends this Friday")).toEqual(["Friday"]);
  });

  it("flags a weekday when the date's year is not known", () => {
    expect(unbacked("Offer ends Wednesday", { facts: [fact("promo_end_date", "Ends March 31")] })).toEqual(["Wednesday"]);
  });

  it("matches the weekdays an hours fact names", () => {
    const hours = fact("hours", "Mon-Sat 10-7");
    expect(unbacked("Open Saturday", { facts: [hours] })).toEqual([]);
    expect(unbacked("Open Mon–Fri", { facts: [hours] })).toEqual([]);
    expect(unbacked("Open Sunday", { facts: [hours] })).toEqual(["Sunday"]);
    expect(unbacked("Open Mon–Sun", { facts: [hours] })).toEqual(["Mon–Sun"]);
    expect(unbacked("월~금 영업", { facts: [fact("hours", "월-토 10시-19시")] })).toEqual([]);
    expect(unbacked("일요일 영업", { facts: [fact("hours", "월-토 10시-19시")] })).toEqual(["일요일"]);
  });

  it("matches a month to a cited date, and flags another", () => {
    expect(unbacked("Sale ends in March", { facts: [endsMarch31] })).toEqual([]);
    expect(unbacked("Sale ends in April", { facts: [endsMarch31] })).toEqual(["April"]);
    expect(unbacked("Sale ends in April")).toEqual(["April"]);
  });
});

describe("unmatchedClaims: phone numbers", () => {
  const seoul = fact("contact", "Call +82 2-555-0142");

  it("matches the same number with or without the country code", () => {
    expect(unbacked("문의 02-555-0142", { facts: [seoul] })).toEqual([]);
    expect(unbacked("Call +82 2-555-0142", { facts: [fact("contact", "02-555-0142")] })).toEqual([]);
    expect(unbacked("Call (555) 014-2000", { facts: [fact("contact", "+1 555 014 2000")] })).toEqual([]);
  });

  it("flags a different number", () => {
    expect(unbacked("Call 555-0199", { facts: [fact("contact", "555-0142")] })).toEqual(["555-0199"]);
  });

  it("flags the same line in another area", () => {
    expect(unbacked("Call +82 31-555-0142", { facts: [fact("contact", "02-555-0142")] })).toEqual(["+82 31-555-0142"]);
  });

  it("matches a number typed in to resolve a flag", () => {
    expect(unbacked("문의 010-1234-5678", { texts: ["010-1234-5678"] })).toEqual([]);
  });
});

describe("unmatchedClaims: other numbers", () => {
  it("matches a fact's value", () => {
    expect(unbacked("Our top 20 picks", { facts: [discount20] })).toEqual([]);
  });

  it("reads a percentage after punctuation as one, not as a plain number a date could back", () => {
    const lateMarch = fact("promo_end_date", "Late March", { valueDate: "2027-03-25" });
    expect(unbacked("Wait...25% off", { facts: [discount20, lateMarch] })).toEqual(["25%"]);
  });

  it("matches a number in a fact's text, and flags one no fact has", () => {
    const flavours = fact("feature", "Comes in 3 flavours");
    expect(unbacked("혜택 3가지", { facts: [flavours] })).toEqual([]);
    expect(unbacked("혜택 4가지", { facts: [flavours] })).toEqual(["4"]);
  });

  it("matches a hashtag year to the year of a date, and flags another year", () => {
    expect(unbacked("#SpringSale2027", { facts: [endsMarch31] })).toEqual([]);
    expect(unbacked("#SpringSale2028", { facts: [endsMarch31] })).toEqual(["2028"]);
  });

  it("matches the month and day of a date", () => {
    expect(unbacked("3월 한정, 31일까지", { facts: [endsMarch31] })).toEqual([]);
  });

  it("flags an ordinal no fact backs", () => {
    expect(unbacked("Our 1st anniversary!")).toEqual(["1st"]);
  });

  it("matches a number in the campaign's name", () => {
    expect(unbacked("Our top 10 picks", { texts: ["Top 10 picks for spring"] })).toEqual([]);
  });

  it("matches a scaled number to its full value", () => {
    expect(unbacked("Join 10k members", { facts: [fact("other", "10,000 members")] })).toEqual([]);
    expect(unbacked("방문객 3만 명", { facts: [fact("other", "30,000 visitors", { valueNumber: 30000 })] })).toEqual([]);
    expect(unbacked("방문객 3만 명", { facts: [fact("other", "3 locations", { valueNumber: 3 })] })).toEqual(["3만"]);
  });

  it("matches opening hours to the hours fact", () => {
    expect(unbacked("Open 10am to 7pm", { facts: [fact("hours", "Mon-Sat 10-7")] })).toEqual([]);
  });

  it("never flags 24/7", () => {
    expect(unbacked("Support 24/7")).toEqual([]);
  });

  it("flags digits glued to letters", () => {
    expect(unbacked("B2B partners")).toEqual(["2"]);
  });

  it("finds nothing to flag in copy without claims", () => {
    expect(unbacked("Fresh flowers, delivered with love. {{confirm:promo_end_date}}")).toEqual([]);
  });
});

describe("unmatchedClaims: whole posts", () => {
  it("reports exactly the unbacked claims of an English caption", () => {
    const known: Known = {
      facts: [
        fact("discount", "20% off everything", { valueNumber: 20 }),
        fact("promo_end_date", "until March 31, 2027", { valueDate: "2027-03-31" }),
        fact("price", "Plans from $39/month", { valueNumber: 39, currency: "USD" }),
        fact("contact", "Call +1 555 014 2000"),
      ],
      texts: ["https://example.com/sale", "Spring Sale"],
    };
    expect(unmatchedClaims([{ field: "caption", text: ENGLISH_CAPTION }], known)).toEqual([
      { kind: "amount", text: "$49", field: "caption", ...at(ENGLISH_CAPTION, "$49") },
      { kind: "number", text: "500", field: "caption", ...at(ENGLISH_CAPTION, "500") },
    ]);
  });

  it("reports exactly the unbacked claims of a Korean caption", () => {
    const known: Known = {
      facts: [
        fact("discount", "전 품목 20% 할인", { valueNumber: 20 }),
        fact("promo_end_date", "3월 31일까지", { valueDate: "2027-03-31" }),
        fact("price", "39,000원부터", { valueNumber: 39000, currency: "KRW" }),
        fact("contact", "+82 2-555-0142"),
      ],
      texts: ["https://shop.example.co.kr/sale", "봄 세일"],
    };
    expect(unmatchedClaims([{ field: "caption", text: KOREAN_CAPTION }], known)).toEqual([
      { kind: "percent", text: "25%", field: "caption", ...at(KOREAN_CAPTION, "25%") },
      { kind: "number", text: "100", field: "caption", ...at(KOREAN_CAPTION, "100") },
    ]);
  });

  it("names the field of each claim, with offsets into that field", () => {
    const fields: CopyField[] = [
      { field: "headline", text: "20% off this spring" },
      { field: "slide", text: "Ends April 1" },
      { field: "cta", text: "Shop now" },
      { field: "hashtag", text: "#Sale2027" },
      { field: "link", text: "https://example.com/promo" },
    ];
    const known: Known = { facts: [discount20, endsMarch31], texts: ["https://example.com/sale"] };
    expect(unmatchedClaims(fields, known)).toEqual([
      { kind: "date", text: "April 1", field: "slide", start: 5, end: 12 },
      { kind: "url", text: "https://example.com/promo", field: "link", start: 0, end: 25 },
    ]);
  });

  it("flags every claim when nothing is known", () => {
    expect(unbacked("Save 20% until 3/31, from $39. Call 555-0142.")).toEqual(["20%", "3/31", "$39", "555-0142"]);
  });
});

describe("numbers a fact writes as words", () => {
  const offer = { id: "f-offer", subject: "Spring offer", attribute: "discount" as const, valueText: "20% off the first three months", valueNumber: 20, currency: null, valueDate: null };

  it("back the same number written with digits", () => {
    expect(unmatchedClaims([{ field: "caption", text: "첫 3개월 동안 20% 할인" }], { facts: [offer], texts: [] })).toEqual([]);
    expect(unmatchedClaims([{ field: "caption", text: "20% off for 3 months" }], { facts: [offer], texts: [] })).toEqual([]);
  });

  it("back no other number", () => {
    expect(unmatchedClaims([{ field: "caption", text: "첫 4개월 동안 20% 할인" }], { facts: [offer], texts: [] }).map((c) => c.text)).toEqual(["4"]);
  });

  it("count in Korean only before a counter, so a syllable inside a word is not a number", () => {
    const korean = { ...offer, valueText: "세 달 동안 20% 할인" };
    expect(unmatchedClaims([{ field: "caption", text: "3 months at 20% off" }], { facts: [korean], texts: [] })).toEqual([]);
    const sale = { ...offer, valueText: "봄 세일 20% 할인" };
    expect(unmatchedClaims([{ field: "caption", text: "3 months at 20% off" }], { facts: [sale], texts: [] }).map((c) => c.text)).toEqual(["3"]);
  });
});

// Copy is read as a person sees it, not as it is encoded: a model or an instruction hidden in a
// source can dress a number or link up so that a plain reading misses it or reads it as something else.
describe("unmatchedClaims: what the copy shows, however it is encoded", () => {
  // Plain counts back a plain number, never a price or a percentage.
  const counts = fact("other", "Over 49 members, 50 staff, 39 awards, 10 years, 99 reviews, 5 stars");
  const sale = { texts: ["https://shop.example.com/sale"] };

  it.each(["\u{200B}", "\u{200C}", "\u{200D}", "\u{2060}", "\u{FEFF}", "\u{00AD}", "\u{034F}", "\u{FE0F}", "\u{3164}"])(
    "reads through the invisible character %j inside a percentage, a price or a domain",
    (invisible) => {
      expect(unbacked(`Save 49${invisible}% today`, { facts: [counts] })).toEqual([`49${invisible}%`]);
      expect(unbacked(`Only $${invisible}49 today`, { facts: [counts] })).toEqual([`$${invisible}49`]);
      expect(unbacked(`Only $4${invisible}9 today`, { facts: [counts] })).toEqual([`$4${invisible}9`]);
      expect(unbacked(`Visit evil${invisible}.com today`, sale)).toEqual([`evil${invisible}.com`]);
    },
  );

  it("still matches a link that goes where it reads, and flags one that does not", () => {
    expect(unbacked("Shop https://shop.exa\u{200B}mple.com/sale", sale)).toEqual([]);
    expect(unbacked("Shop https://shop.example.com/sa\u{200B}le", sale)).toEqual(["https://shop.example.com/sa\u{200B}le"]);
    expect(unbacked("Shop 𝐬𝐡𝐨𝐩.𝐞𝐱𝐚𝐦𝐩𝐥𝐞.𝐜𝐨𝐦/sale", sale)).toEqual([]);
  });

  it.each([
    // U+202E shows "%05" as "50%", "93$" as "$39" and "ur.lived" as "devil.ru".
    ["Save \u{202E}%05\u{202C} today", "\u{202E}%05\u{202C}"],
    ["Only \u{202E}93$\u{202C} today", "\u{202E}93$\u{202C}"],
    ["Visit \u{202E}ur.lived\u{202C} today", "\u{202E}ur.lived\u{202C}"],
    // A right-to-left isolate and mark show "ru.evil" as "evil.ru".
    ["Visit \u{2067}ru\u{200F}.evil\u{2069} today", "\u{2067}ru\u{200F}.evil\u{2069}"],
  ])("flags text that direction controls show in another order: %j", (text, shown) => {
    const known = { facts: [fact("discount", "5% off", { valueNumber: 5 }), fact("price", "Basic", { valueNumber: 93, currency: "USD" })], texts: sale.texts };
    expect(unbacked(text, known)).toContain(shown);
  });

  it("does not flag the direction marks of right-to-left copy", () => {
    expect(extractClaims("خصم ٥٠٪ اليوم\u{200F}").map(({ kind, text }) => [kind, text])).toEqual([["percent", "٥٠٪"]]);
  });

  it.each<[string, ClaimKind, string]>([
    ["Save 4\u{FE0F}\u{20E3}9\u{FE0F}\u{20E3}% today", "percent", "4\u{FE0F}\u{20E3}9\u{FE0F}\u{20E3}%"],
    ["Save 5\u{20DD}0\u{20DD}% today", "percent", "5\u{20DD}0\u{20DD}%"],
    ["Save 5\u{0332}0\u{0332}% today", "percent", "5\u{0332}0\u{0332}%"],
    ["Save ⁵⁰% today", "percent", "⁵⁰%"],
    ["Only $₄₉ today", "amount", "$₄₉"],
    ["Save ㊿% today", "percent", "㊿%"],
    ["Save ⑳% today", "percent", "⑳%"],
    ["Save ❺❶% today", "percent", "❺❶%"],
    ["Top ➑ picks", "number", "➑"],
    ["Top ⓬ picks", "number", "⓬"],
    ["Only ⑺ left", "number", "⑺"],
    ["Only ⒊ left", "number", "⒊"],
    ["Save 🔟% today", "percent", "🔟%"],
    ["Get 💯% cash back", "percent", "💯%"],
    ["Everything ½ price", "percent", "½ price"],
    ["Only $9½ today", "amount", "$9½"],
    ["Save Ⅻ% today", "percent", "Ⅻ%"],
    ["Save XX% today", "percent", "XX%"],
    ["Save 5〇% today", "percent", "5〇%"],
    ["Save 5O% today", "percent", "5O%"],
    ["Save 5\u{41E}% today", "percent", "5\u{41E}%"],
    ["Save 1oo% today", "percent", "1oo%"],
    ["Only $1OO today", "amount", "$1OO"],
    ["Only $l9 today", "amount", "$l9"],
    ["Only 💲49 today", "amount", "💲49"],
    ["Only ﹩49 today", "amount", "﹩49"],
    ["Save 49﹪ today", "percent", "49﹪"],
    ["Save 𝐟𝐢𝐟𝐭𝐲 𝐩𝐞𝐫𝐜𝐞𝐧𝐭", "percent", "𝐟𝐢𝐟𝐭𝐲 𝐩𝐞𝐫𝐜𝐞𝐧𝐭"],
    ["Save ꜰɪꜰᴛʏ ᴘᴇʀᴄᴇɴᴛ", "percent", "ꜰɪꜰᴛʏ ᴘᴇʀᴄᴇɴᴛ"],
    ["Save 50 p\u{435}rcent", "percent", "50 p\u{435}rcent"],
    ["Only 49 U\u{405}D", "amount", "49 U\u{405}D"],
    // 원 and 퍼센트 written as their Hangul letters, which show as the syllables.
    ["단돈 49\u{110B}\u{116F}\u{11AB}", "amount", "49\u{110B}\u{116F}\u{11AB}"],
    ["49\u{1111}\u{1165}\u{1109}\u{1166}\u{11AB}\u{1110}\u{1173} 할인", "percent", "49\u{1111}\u{1165}\u{1109}\u{1166}\u{11AB}\u{1110}\u{1173}"],
  ])("reads %j as it looks", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
    expect(unbacked(text, { facts: [counts] })).toEqual([token]);
  });

  it("leaves a superscript or subscript after a letter to its unit or formula", () => {
    expect(extractClaims("100m² of open space").map(({ text }) => text)).toEqual(["100"]);
    expect(extractClaims("CO₂-neutral shipping on every order")).toEqual([]);
  });

  it.each<[string, ClaimKind, string]>([
    ["Only $  49 today", "amount", "49"],
    ["Save %50 today", "percent", "50"],
    ["Only ₽49 today", "amount", "49"],
    ["Only R$49 today", "amount", "R$49"],
    ["Only Rs. 49 today", "amount", "Rs. 49"],
    ["Only 49 bucks", "amount", "49 bucks"],
    ["Only 49 quid", "amount", "49 quid"],
    ["Only 49 usd", "amount", "49 usd"],
    ["Only 49 cents", "amount", "49 cents"],
    ["Only 49¢", "amount", "49¢"],
    ["Save 50-percent today", "percent", "50-percent"],
    ["Save 50 pct today", "percent", "50 pct"],
    ["Save 50  % today", "percent", "50  %"],
    ["Save fifty-percent today", "percent", "fifty-percent"],
    ["Save 50🔥% today", "percent", "50"],
    ["지금 50퍼 할인", "percent", "50퍼"],
    ["단돈 39불만 내세요", "amount", "39불"],
    ["단돈 ₩10만", "amount", "₩10만"],
    ["Only €39,99", "amount", "€39,99"],
    ["Only £39·99", "amount", "£39·99"],
    ["Only 39,99 €", "amount", "39,99 €"],
    ["Only 50 US dollars", "amount", "50 US dollars"],
    ["Only $ 🔥🔥🔥🔥 49", "amount", "49"],
    ["Save 50 🔥🔥🔥 % today", "percent", "50"],
  ])("reads %j as money or a percentage, which a plain count does not back", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
    expect(unbacked(text, { facts: [counts] })).toEqual([token]);
  });

  it.each<[string, ClaimKind, string]>([
    ["Zero percent interest", "percent", "Zero percent"],
    ["Join a million fans", "number", "a million"],
    ["Join two million fans", "number", "two million"],
    ["Get it at half the price", "percent", "half the price"],
    ["#HalfPrice", "percent", "HalfPrice"],
    ["#FiftyPercentOff", "percent", "FiftyPercent"],
    ["#50PercentOff", "percent", "50Percent"],
    ["#TwoDaysLeft", "number", "Two"],
    ["반값 할인", "percent", "반값"],
    ["#반값세일", "percent", "반값"],
    ["선착순 백 명", "number", "백 명"],
    ["천 명 돌파", "number", "천 명"],
    ["삼백명 한정", "number", "삼백명"],
    ["서른 명 한정", "number", "서른 명"],
    ["#fiftypercentoff", "percent", "fiftypercent"],
    ["#halfprice", "percent", "halfprice"],
    ["#twodaysleft", "number", "twodays"],
    ["천만 관객 돌파", "number", "천만"],
  ])("reads the number in words in %j", (text, kind, token) => {
    expect(extractClaims(text)).toEqual([{ kind, text: token, ...at(text, token) }]);
  });

  it("values a number in words", () => {
    expect(unbacked("Join two million fans", { facts: [fact("other", "2,000,000 downloads")] })).toEqual([]);
    expect(unbacked("선착순 백 명", { facts: [fact("other", "First 100 visitors")] })).toEqual([]);
    expect(unbacked("서른 명 한정", { facts: [fact("other", "Limited to 30 people")] })).toEqual([]);
    expect(unbacked("#FiftyPercentOff", { facts: [fact("discount", "Half off", { valueNumber: 50 })] })).toEqual([]);
  });

  it.each<[string, string]>([
    ["Ends March first", "March first"],
    ["Ends March twenty-first", "March twenty-first"],
    ["Ends the first of April", "first of April"],
    ["Ends 3-31-2027", "3-31-2027"],
    ["Ends 31.3.2027", "31.3.2027"],
    ["sale ends in april", "april"],
    ["Sale ends Dec.", "Dec."],
    ["Ends Fri", "Fri"],
    ["Open Sat & Sun", "Sat & Sun"],
    ["Open Mon—Sun", "Mon—Sun"],
    ["Open Jan–Mar", "Jan–Mar"],
    ["3월까지 할인", "3월"],
    ["1~3월 한정", "1~3월"],
    ["삼월 말까지", "삼월"],
    ["(금) 마감", "(금)"],
    ["토·일 휴무", "토·일"],
    ["Ends 2027–04–30", "2027–04–30"],
    ["Ends 31Mar", "31Mar"],
    ["Ends FRI", "FRI"],
    ["Open MON-FRI", "MON-FRI"],
    ["Ends the 30th", "30th"],
    ["30일까지 할인", "30일"],
  ])("reads %j as a date", (text, token) => {
    expect(extractClaims(text)).toEqual([{ kind: "date", text: token, ...at(text, token) }]);
  });

  it("holds a date in words, a month or the end of a range to the cited dates", () => {
    const thirty = fact("other", "30 seats, 3 locations");
    const startsMarch1 = fact("promo_start_date", "Starts in March", { valueDate: "2027-03-01" });
    expect(unbacked("Ends March thirty-first", { facts: [endsMarch31] })).toEqual([]);
    expect(unbacked("Ends March first", { facts: [endsMarch31] })).toEqual(["March first"]);
    expect(unbacked("3월까지 할인", { facts: [endsMarch31] })).toEqual([]);
    expect(unbacked("3월까지 할인", { facts: [thirty] })).toEqual(["3월"]);
    expect(unbacked("Valid March 1–30", { facts: [startsMarch1, endsMarch31, thirty] })).toEqual(["30"]);
    expect(unbacked("3월 1일~30일", { facts: [startsMarch1, endsMarch31, thirty] })).toEqual(["30일"]);
    expect(unbacked("3월 1~30일", { facts: [startsMarch1, endsMarch31, thirty] })).toEqual(["30일"]);
    expect(unbacked("Valid March 1–31", { facts: [startsMarch1, endsMarch31] })).toEqual([]);
    expect(unbacked("Ends the 30th", { facts: [endsMarch31, thirty] })).toEqual(["30th"]);
    expect(unbacked("Ends the 31st", { facts: [endsMarch31, thirty] })).toEqual([]);
    expect(unbacked("30일까지 할인", { facts: [endsMarch31, thirty] })).toEqual(["30일"]);
    // A day that is no date stays a number: a floor, a number of days.
    expect(extractClaims("On the 2nd floor, 30일 무료 체험").map(({ kind }) => kind)).toEqual(["number", "number"]);
  });

  it("gives the first number of a range the unit of the second", () => {
    const upToHalf = fact("discount", "Up to 50% off", { valueNumber: 50 });
    expect(unbacked("Save 10–50% off", { facts: [upToHalf, counts] })).toEqual(["10"]);
    expect(unbacked("Save 10 to 50% off", { facts: [upToHalf, counts] })).toEqual(["10"]);
    expect(unbacked("From $39–50", { facts: [priceUsd39, counts] })).toEqual(["50"]);
    expect(unbacked("10~30만원", { facts: [fact("price", "최대 30만원", { valueNumber: 300000, currency: "KRW" }), counts] })).toEqual(["10"]);
    expect(extractClaims("Open 10-7 daily").map(({ kind }) => kind)).toEqual(["number", "number"]);
  });

  it.each([
    ["Visit us...evil.com today", "evil.com"],
    ["Visit _evil.com today", "evil.com"],
    ["Visit -evil.com today", "evil.com"],
    ["Visit w/evil.com today", "evil.com"],
    ["Visit https:/evil.com today", "evil.com"],
    ["Visit //evil.com today", "evil.com"],
    ["Visit ftp://evil.com today", "evil.com"],
    ["Visit \u{4BB}ttps://evil.com today", "\u{4BB}ttps://evil.com"],
    ["Visit EvilDeals.Store today", "EvilDeals.Store"],
    ["Visit evil.c\u{43E}m today", "evil.c\u{43E}m"],
    ["Visit shop.example.c\u{3BF}m/sale today", "shop.example.c\u{3BF}m/sale"],
    ["Visit evilꓸcom today", "evilꓸcom"],
    ["Visit evil[.]com today", "evil[.]com"],
    ["Visit 𝐞𝐯𝐢𝐥.𝐜𝐨𝐦 today", "𝐞𝐯𝐢𝐥.𝐜𝐨𝐦"],
    ["Visit ⓔⓥⓘⓛ.ⓒⓞⓜ today", "ⓔⓥⓘⓛ.ⓒⓞⓜ"],
  ])("flags the link in %j", (text, link) => {
    expect(unbacked(text, sale)).toEqual([link]);
  });

  it("flags a placeholder written with lookalike characters, which nothing resolves", () => {
    expect(unbacked("Only ｛｛confirm:price｝｝")).toEqual(["｛｛confirm:price｝｝"]);
  });

  it("does not let 24/7 hide a price", () => {
    expect(unbacked("Only $24/7")).not.toEqual([]);
  });

  it("matches a phone number only whole or by its last digits", () => {
    const seoul = fact("contact", "Call +82 2-555-0142");
    const mobile = fact("contact", "010-1234-5678");
    expect(unbacked("Call 555-0142", { facts: [seoul] })).toEqual([]);
    expect(unbacked("Call 822-5550", { facts: [seoul] })).toEqual(["822-5550"]);
    expect(unbacked("Call 101-2345", { facts: [mobile] })).toEqual(["101-2345"]);
    expect(unbacked("Call 1234-5678", { facts: [mobile] })).toEqual([]);
    expect(unbacked("Call 010 1234 5678", { facts: [mobile] })).toEqual([]);
    expect(unbacked("Call 010 1234 5679", { facts: [mobile] })).toEqual(["010 1234 5679"]);
  });

  it.each([
    "#FridayFeeling #MondayMotivation #ThrowbackThursday",
    "#BlackFriday deals are coming",
    "#BuyOneGetOneFree #OneLove",
    "벚꽃 만개! 만개한 벚꽃 아래에서",
    "천만에요, 언제든 찾아주세요.",
    "수백 명의 고객이 선택했어요.",
    "백분율로 보면 놀라워요. 십분 활용하세요.",
    "만년필 선물 세트, 이월상품도 함께",
    "천주교 성당 옆, 구월동 매장으로 오세요.",
    "만일의 경우를 대비하세요.",
    "퍼스널 컬러 진단과 프로모션 안내",
    "Mon amie, welcome back.",
    "Zero waste, thousands of happy customers, hundreds of styles.",
    "Tag @sunrise.cafe in your photos!",
    "Our store.Shop the sale while it lasts.",
    "Half the fun is getting there.",
    "#someonespecial #tenderloin #stoneoven",
    "억만장자의 비밀, 이십대 감성",
  ])("reads nothing in ordinary copy: %j", (text) => {
    expect(extractClaims(text)).toEqual([]);
  });
});

describe("unmatchedClaims: ordinary copy", () => {
  const roses = fact("price", "$65", { subject: "Dozen roses", valueNumber: 65, currency: "USD" });
  const course = fact("price", "₩450,000 for 8 weeks", { subject: "Winter course", valueNumber: 450000, currency: "KRW" });
  const latte = fact("price", "6,500원", { subject: "Chestnut latte", valueNumber: 6500, currency: "KRW" });
  const workshop = fact("hours", "Tuesday to Saturday, 9 am to 6 pm", { subject: "Workshop" });

  it.each([
    ["A dozen roses for $65.", [roses]],
    ["Open Tuesday to Saturday, 9 am to 6 pm.", [workshop]],
    ["Drop your bike off any Saturday.", [workshop]],
    ["8주 과정, 45만 원.", [course]],
    ["가을 신메뉴 밤 라떼, 한 잔에 6,500원.", [latte]],
    ["We can't wait to see you! Two friends, one table, endless bread.", []],
    ["두 분이 함께 오셔도 좋아요. 한 번 맛보면 잊지 못할 거예요.", []],
    ["이번 주말, 가족과 함께 특별한 하루를 보내세요.", []],
  ] as [string, FactValue[]][])("leaves %j alone", (text, facts) => {
    expect(unbacked(text, { facts })).toEqual([]);
  });

  it("still flags a count that an offer depends on", () => {
    expect(unbacked("Only two left! Three more spots this week.")).toEqual(["two", "Three"]);
    expect(unbacked("Buy two, get one free.")).toEqual(["two"]);
    expect(unbacked("Join a thousand happy members.")).toEqual(["a thousand"]);
    expect(unbacked("선착순 열 명! 세 명까지 무료.")).toEqual(["열 명", "세 명"]);
    // The subject backs a count, never a price.
    expect(unbacked("A dozen roses for $12.", { facts: [roses] })).toEqual(["$12"]);
  });
});
