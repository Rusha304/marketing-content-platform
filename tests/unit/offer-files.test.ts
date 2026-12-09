import { createTranslator } from "next-intl";
import { describe, expect, it } from "vitest";
import { splitOfferFiles } from "@/lib/campaigns/model";
import en from "@/messages/en.json";
import ko from "@/messages/ko.json";

// The new-campaign form says when Library files are left out because they
// look like an old offer, so a missing file is never a mystery.

describe("business files a new campaign uses", () => {
  it("leaves out the files that look like an old offer, and says which", () => {
    const files = [{ id: "menu" }, { id: "flyer" }, { id: "prices" }];
    expect(splitOfferFiles(files, new Set(["flyer"]))).toEqual({ used: [{ id: "menu" }, { id: "prices" }], leftOut: [{ id: "flyer" }] });
    expect(splitOfferFiles(files, new Set())).toEqual({ used: files, leftOut: [] });
  });

  it("says how many were left out, with a way to the Library, in English and Korean", () => {
    const link = (chunks: string) => `[${chunks}]`;
    const english = createTranslator({ locale: "en", messages: en, namespace: "campaigns.form.material" });
    expect(english.markup("offersLeftOut", { count: 1, library: link })).toBe(
      "1 file that looks like an old offer is left out. Keep it as a business file in the [Library] to use it.",
    );
    expect(english.markup("offersLeftOut", { count: 2, library: link })).toBe(
      "2 files that look like old offers are left out. Keep them as business files in the [Library] to use them.",
    );
    const korean = createTranslator({ locale: "ko", messages: ko, namespace: "campaigns.form.material" });
    expect(korean.markup("offersLeftOut", { count: 2, library: link })).toContain("2개");
    expect(korean.markup("offersLeftOut", { count: 2, library: link })).toContain("[자료실]");
  });
});
