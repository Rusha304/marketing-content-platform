import { describe, expect, it } from "vitest";
import { applyArt, artLook } from "@/lib/design/art";
import { ArtDirection } from "@/lib/design/art-schema";
import { RATIO_KEYS } from "@/lib/design/scene";
import { buildScene } from "@/lib/design/templates";
import { TEMPLATE_KEYS } from "@/lib/campaigns/model";

const NAVY = { primary: "#0b3d91", secondary: "#5b7bb5", accent: "#e8a33d", background: "#ffffff", text: "#13213c" };
const content = { headline: "Another year of dividends", subhead: "For our policyholders", body: "", cta: "Learn more", badge: null, photo: null };

function scene(template: (typeof TEMPLATE_KEYS)[number], mode: "light" | "dark" | "brand" | "tint", ratio: (typeof RATIO_KEYS)[number], tone: "dark" | "light" | null) {
  const art = ArtDirection.parse({ mode, decor: "minimal" });
  const look = artLook({ colors: NAVY, fonts: { heading: "fraunces", body: "noto-sans-kr" }, hasLogo: true, logoTone: tone }, art);
  const built = buildScene(template, template === "carousel" ? "cover" : "single", ratio, look, content);
  return applyArt(built, art, { colors: look.colors, hasLogo: true, logoTone: tone });
}

describe("a plate behind the logo", () => {
  it("is added where a dark logo would sit on a dark field, and sits right under the logo", () => {
    let plated = 0;
    for (const template of TEMPLATE_KEYS) {
      for (const ratio of RATIO_KEYS) {
        for (const mode of ["light", "dark", "brand", "tint"] as const) {
          const layers = scene(template, mode, ratio, "dark").layers;
          const plate = layers.findIndex((layer) => layer.id === "logo-plate");
          const logo = layers.findIndex((layer) => layer.type === "logo");
          if (plate < 0) continue;
          plated++;
          expect(plate).toBe(logo - 1);
          const box = layers[plate]!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.y).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(1);
          expect(box.y + box.height).toBeLessThanOrEqual(1);
        }
      }
    }
    // Some template draws its own deep field under the logo.
    expect(plated).toBeGreaterThan(0);
  });

  it("is not added on a light page for a dark logo, nor when the logo's tone is not known", () => {
    expect(scene("split", "light", "1:1", "dark").layers.some((layer) => layer.id === "logo-plate")).toBe(false);
    for (const template of TEMPLATE_KEYS) {
      expect(scene(template, "dark", "1:1", null).layers.some((layer) => layer.id === "logo-plate")).toBe(false);
    }
  });
});
