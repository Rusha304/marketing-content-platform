import { describe, expect, it } from "vitest";
import { csvCell, csvRow } from "@/lib/csv/write";

describe("CSV cells", () => {
  it("quote what needs quoting", () => {
    expect(csvRow(["plain", 'say "hi"', "a,b", "two\nlines", 3, null])).toBe('plain,"say ""hi""","a,b","two\nlines",3,');
  });

  it("defuse anything a spreadsheet would run as a formula", () => {
    for (const attack of ["=HYPERLINK(\"http://evil.example\")", "+1+1", "-2+3", "@SUM(A1)", "\tcmd", "\r=1"]) {
      expect(csvCell(attack).replace(/^"/, "").startsWith("'"), attack).toBe(true);
    }
    expect(csvCell(-5)).toBe("-5");
    expect(csvCell("email@example.test")).toBe("email@example.test");
  });
});
