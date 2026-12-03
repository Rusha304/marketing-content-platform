import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { contrastRatio } from "@/lib/design/color";
import { oklchToHex, parseOklch } from "@/lib/ui/oklch";

const css = readFileSync(new URL("../../app/globals.css", import.meta.url), "utf8");

/** The custom properties declared in the first block that starts with `selector {`. */
function block(selector: string): Map<string, string> {
  const start = css.indexOf(`${selector} {`);
  if (start < 0) throw new Error(`no block for ${selector}`);
  const body = css.slice(start + selector.length + 2, css.indexOf("}", start));
  const tokens = new Map<string, string>();
  for (const match of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) tokens.set(match[1]!, match[2]!.trim());
  return tokens;
}

const themes = {
  light: block(":root"),
  dark: block(".dark"),
};

function hex(theme: Map<string, string>, name: string): string {
  const value = theme.get(name);
  const parsed = value ? parseOklch(value) : null;
  if (!parsed) throw new Error(`--${name} is not an oklch colour: ${value}`);
  return oklchToHex(parsed);
}

const TEXT: [string, string][] = [
  ["foreground", "background"],
  ["card-foreground", "card"],
  ["popover-foreground", "popover"],
  ["primary-foreground", "primary"],
  ["secondary-foreground", "secondary"],
  ["muted-foreground", "muted"],
  ["muted-foreground", "background"],
  ["muted-foreground", "card"],
  ["accent-foreground", "accent"],
  ["destructive", "background"],
  ["destructive", "card"],
  ["brand-strong", "background"],
  ["brand-strong", "card"],
  ["brand-strong", "brand-soft"],
  ["foreground", "brand-soft"],
  ["brand-fill-foreground", "brand-fill"],
  ["sidebar-foreground", "sidebar"],
  ["sidebar-accent-foreground", "sidebar-accent"],
  ["sidebar-primary-foreground", "sidebar-primary"],
];

describe("theme tokens", () => {
  for (const [name, theme] of Object.entries(themes)) {
    describe(name, () => {
      it.each(TEXT)("%s on %s reaches 4.5:1", (text, surface) => {
        expect(contrastRatio(hex(theme, text), hex(theme, surface))).toBeGreaterThanOrEqual(4.5);
      });

      it.each([1, 2, 3, 4, 5, 6, 7, 8])("chart colour %i reaches 3:1 on cards and the page", (index) => {
        for (const surface of ["card", "background"]) {
          expect(contrastRatio(hex(theme, `chart-${index}`), hex(theme, surface))).toBeGreaterThanOrEqual(3);
        }
      });

      it("body text reaches 7:1 on the page and on cards", () => {
        expect(contrastRatio(hex(theme, "foreground"), hex(theme, "background"))).toBeGreaterThanOrEqual(7);
        expect(contrastRatio(hex(theme, "card-foreground"), hex(theme, "card"))).toBeGreaterThanOrEqual(7);
      });

      it("no colour is violet or lavender (hues 270 to 330)", () => {
        const violet = [...theme].filter(([, value]) => {
          const parsed = parseOklch(value);
          return parsed !== null && parsed.c >= 0.05 && parsed.h >= 270 && parsed.h <= 330;
        });
        expect(violet).toEqual([]);
      });

      it("the focus ring and the brand mark reach 3:1 on the page", () => {
        expect(contrastRatio(hex(theme, "ring"), hex(theme, "background"))).toBeGreaterThanOrEqual(3);
        expect(contrastRatio(hex(theme, "brand"), hex(theme, "background"))).toBeGreaterThanOrEqual(3);
      });
    });
  }

  it("the system-dark block is the same as the dark block", () => {
    const start = css.indexOf(':root[data-theme="system"] {');
    const body = css.slice(start, css.indexOf("}", start));
    const system = new Map([...body.matchAll(/--([\w-]+):\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]));
    expect(system).toEqual(themes.dark);
  });

  it("both themes declare the same tokens", () => {
    expect([...themes.dark.keys()].sort()).toEqual([...themes.light.keys()].filter((key) => key !== "radius").sort());
  });
});

describe("the content-type palette", () => {
  it("gives every type its own chart colour", async () => {
    const { CONTENT_TYPE_COLOR } = await import("@/lib/ui/palette");
    const colours = Object.values(CONTENT_TYPE_COLOR);
    expect(new Set(colours).size).toBe(colours.length);
    for (const colour of colours) expect(colour).toMatch(/^var\(--chart-[1-8]\)$/);
  });
});
