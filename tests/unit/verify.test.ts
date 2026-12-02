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

  it("checks what a malformed token holds, since it is published as written", () => {
    expect(extractClaims("Now {{confirm:$19 until April 1}}").map(({ kind, text }) => [kind, text])).toEqual([
      ["amount", "$19"],
      ["date", "April 1"],
    ]);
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
