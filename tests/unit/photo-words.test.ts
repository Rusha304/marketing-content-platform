import { describe, expect, it } from "vitest";
import { mostlyWords, offeredAsPhoto, wordsMatchCampaign } from "@/lib/campaigns/photo-words";

const pasta = { name: "Pasta Weekends", keyMessage: "Fresh pasta every weekend, with a Saturday sale on sauces" };
const spring = { name: "Spring Sale", keyMessage: null };

describe("offeredAsPhoto", () => {
  it("leaves out a leftover test square whose words belong to another campaign", () => {
    for (const role of ["graphic", "other", null]) {
      expect(offeredAsPhoto({ role, description: "Magenta square with the words 'Spring sale' in white bold type." }, pasta)).toBe(false);
    }
    expect(offeredAsPhoto({ role: "other", description: "A magenta square with the words “Spring sale”." }, pasta)).toBe(false);
    expect(offeredAsPhoto({ role: "other", description: 'Bold white text reading "Spring sale" on a pink background.' }, pasta)).toBe(false);
  });

  it("offers the same image to the campaign its words belong to", () => {
    expect(offeredAsPhoto({ role: "graphic", description: "Magenta square with the words 'Spring sale'." }, spring)).toBe(true);
  });

  it("leaves out plain blocks of colour and placeholders", () => {
    expect(offeredAsPhoto({ role: "other", description: "A solid magenta square." }, pasta)).toBe(false);
    expect(offeredAsPhoto({ role: "scene", description: "A plain pink background, no subject." }, pasta)).toBe(false);
    expect(offeredAsPhoto({ role: "scene", description: "Placeholder image with a grey cross." }, pasta)).toBe(false);
    expect(offeredAsPhoto({ role: "product", description: "Lorem ipsum test image of a jar." }, pasta)).toBe(false);
    expect(offeredAsPhoto({ role: "texture", description: "Linen texture in cream." }, pasta)).toBe(false);
    expect(offeredAsPhoto({ role: "logo", description: "The Pasta Weekends wordmark." }, pasta)).toBe(false);
  });

  it("keeps product photos with packaging text and scenes with a sign in them", () => {
    expect(
      offeredAsPhoto({ role: "product", description: "A bottle of olive oil with a label reading 'Casa Verde' on a plain white background." }, pasta),
    ).toBe(true);
    expect(offeredAsPhoto({ role: "scene", description: "A storefront with a sign reading 'Open' above the door." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "scene", description: "Close-up photo of fresh tagliatelle on a floured board." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "scene", description: "A square plate of ravioli on a wooden table." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "scene", description: "A wheat field at sunset." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "scene", description: "A town square at dusk, lanterns on." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "other", description: "A wooden butcher block beside a rolling pin." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "people", description: "A chef holding a chalkboard sign reading 'Spring sale'." }, pasta)).toBe(true);
  });

  it("keeps images with nothing to judge, and the offline describer's", () => {
    expect(offeredAsPhoto({ role: null, description: null }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "scene", description: "Image spring-sale.png (800×800)." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "scene", description: "Image brochure.png (1200×800)." }, pasta)).toBe(true);
  });

  it("offers a sign or flyer whose words are this campaign's", () => {
    expect(offeredAsPhoto({ role: "other", description: "The shop's chalkboard sign reading 'Pasta Weekends start Friday'." }, pasta)).toBe(true);
    expect(offeredAsPhoto({ role: "graphic", description: "A flyer for the Christmas market with a red bauble." }, pasta)).toBe(false);
  });
});

describe("mostlyWords", () => {
  it("reads what the description is about, not what the subject carries", () => {
    expect(mostlyWords({ role: "scene", description: "The words 'Grand opening' in gold on black." })).toBe(true);
    expect(mostlyWords({ role: "other", description: "A chalkboard sign reading 'Open'." })).toBe(true);
    expect(mostlyWords({ role: "other", description: "A jar of pesto with its label, beside basil leaves." })).toBe(false);
    expect(mostlyWords({ role: "scene", description: "A flat lay of pasta shapes on a blue background." })).toBe(false);
  });
});

describe("wordsMatchCampaign", () => {
  it("matches quoted words, folding plurals and ignoring generic promo words", () => {
    expect(wordsMatchCampaign("A sign reading 'Pasta weekend'", pasta)).toBe(true);
    expect(wordsMatchCampaign("A card reading 'Big sale today'", pasta)).toBe(false);
    expect(wordsMatchCampaign("A card reading ‘Spring sale’", spring)).toBe(true);
    expect(wordsMatchCampaign(null, pasta)).toBe(false);
  });

  it("finds Korean words inside the campaign's text", () => {
    const korean = { name: "주말 파스타 축제", keyMessage: null };
    expect(wordsMatchCampaign("A pink card with the words '파스타 축제에 오세요'", korean)).toBe(true);
    expect(wordsMatchCampaign("A pink card with the words '봄 세일'", korean)).toBe(false);
  });

  it("keeps a graphic with no words in it, such as a drawing", () => {
    expect(offeredAsPhoto({ role: "graphic", description: "A watercolour drawing of a bowl of fresh pasta with basil." }, { name: "Pasta Weekends", keyMessage: null })).toBe(true);
    expect(offeredAsPhoto({ role: "graphic", description: null }, { name: "Pasta Weekends", keyMessage: null })).toBe(false);
  });
});
