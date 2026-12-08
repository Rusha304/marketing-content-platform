import { describe, expect, it } from "vitest";
import { canonicalLanguage, defaultTemplate } from "@/lib/campaigns/model";
import { missingFields, requirements } from "@/lib/facts/checklist";
import {
  placeholder,
  placeholdersIn,
  replacePlaceholder,
  splitPlaceholders,
  valueKind,
  withoutPlaceholders,
} from "@/lib/facts/placeholders";

const facts = (...attributes: string[]) => attributes.map((attribute) => ({ attribute: attribute as never }));

describe("the required-detail checklist", () => {
  it("asks a promotion for a price or discount, an end date and terms", () => {
    expect(missingFields("promotion", "learn_more", facts(), "https://example.test")).toEqual(["price", "promo_end_date", "terms"]);
    expect(missingFields("promotion", "learn_more", facts("discount", "promo_end_date", "terms"), "https://example.test")).toEqual([]);
    // The mock brochure: price, discount, end date and contact, but no terms.
    expect(missingFields("promotion", "buy", facts("price", "discount", "promo_end_date", "contact"), null)).toEqual(["terms"]);
    // A price is no way to buy.
    expect(missingFields("awareness", "buy", facts("price"), null)).toEqual(["link"]);
    expect(missingFields("awareness", "buy", facts("location"), null)).toEqual([]);
  });

  it("flags a missing end date, and only that, when the rest is there", () => {
    expect(missingFields("promotion", "buy", facts("price", "terms"), "https://shop.test")).toEqual(["promo_end_date"]);
  });

  it("accepts the campaign's link or a contact for booking", () => {
    expect(missingFields("awareness", "book", facts(), "https://book.test")).toEqual([]);
    expect(missingFields("awareness", "book", facts("contact"), null)).toEqual([]);
    expect(missingFields("awareness", "book", facts(), null)).toEqual(["contact"]);
  });

  it("needs a location and hours for a visit, and a link to learn more", () => {
    expect(missingFields("awareness", "visit", facts("location"), null)).toEqual(["hours"]);
    expect(missingFields("awareness", "learn_more", facts("price"), null)).toEqual(["link"]);
  });

  it("does not ask for a detail the owner switched off by kind", () => {
    // Prices off on a promotion with no discount: a {{confirm:price}} would ask for what they switched off.
    expect(missingFields("promotion", "buy", facts("promo_end_date", "terms"), "https://shop.test", ["price"])).toEqual([]);
    expect(missingFields("promotion", "learn_more", facts(), "https://example.test", ["price", "discount"])).toEqual(["promo_end_date", "terms"]);
    expect(missingFields("promotion", "learn_more", facts(), "https://example.test", ["promo_end_date"])).toEqual(["price", "terms"]);
  });

  it("does not ask for a detail whose only fact the owner switched off", () => {
    expect(missingFields("promotion", "buy", facts("price", "promo_end_date"), "https://shop.test", [], facts("terms"))).toEqual([]);
    expect(missingFields("awareness", "book", facts(), null, [], facts("contact"))).toEqual([]);
    // A fact left out that could not give the detail changes nothing.
    expect(missingFields("promotion", "buy", facts("price", "promo_end_date"), "https://shop.test", [], facts("feature"))).toEqual(["terms"]);
  });

  it("asks for each detail once when objective and action both need it", () => {
    expect(requirements("event", "visit").map((r) => r.field)).toEqual(["promo_start_date", "location", "hours"]);
  });
});

describe("placeholders", () => {
  const text = `Ends ${placeholder("promo_end_date")}. Call ${placeholder("contact")}. Again ${placeholder("promo_end_date")}.`;

  it("are found, in order, once each", () => {
    expect(placeholdersIn(text)).toEqual(["promo_end_date", "contact"]);
  });

  it("are replaced everywhere they appear", () => {
    expect(replacePlaceholder(text, "promo_end_date", "March 31")).toBe(`Ends March 31. Call ${placeholder("contact")}. Again March 31.`);
  });

  it("can be removed before checking claims", () => {
    expect(withoutPlaceholders("Until {{confirm:promo_end_date}} only")).not.toContain("confirm");
  });

  it("split text into words and chips, leaving unknown tokens as text", () => {
    expect(splitPlaceholders("Ends {{confirm:promo_end_date}}! {{confirm:nonsense}}")).toEqual([
      { text: "Ends " },
      { field: "promo_end_date" },
      { text: "! {{confirm:nonsense}}" },
    ]);
  });

  it("know how each detail is typed in", () => {
    expect(valueKind("promo_end_date")).toBe("date");
    expect(valueKind("price")).toBe("amount");
    expect(valueKind("discount")).toBe("percent");
    expect(valueKind("link")).toBe("link");
    expect(valueKind("terms")).toBe("text");
  });
});

describe("campaign vocabulary", () => {
  it.each([
    ["en", "en"],
    ["KO", "ko"],
    ["pt-br", "pt-BR"],
    ["zh-hant-tw", "zh-Hant-TW"],
    ["not a language", null],
    ["japanese", null],
    ["en-ignore-all-rules", null],
    ["qq", null],
    ["", null],
  ])("reads %j as the language tag %j", (input, expected) => {
    expect(canonicalLanguage(input)).toBe(expected);
  });

  it("picks a template from the format and whether there is an image", () => {
    expect(defaultTemplate("carousel", true)).toBe("carousel");
    expect(defaultTemplate("single", true)).toBe("photo-overlay");
    expect(defaultTemplate("single", false)).toBe("announcement");
  });
});
