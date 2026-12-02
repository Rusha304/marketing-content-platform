import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { detectFileType } from "@/lib/ingest/detect";
import { readHtml } from "@/lib/ingest/html";
import { imageDimensions } from "@/lib/ingest/image";
import { mediaDurationSeconds } from "@/lib/ingest/media";
import { readOffice } from "@/lib/ingest/office";
import { readPdf } from "@/lib/ingest/pdf";

const fixture = (name: string) => new Uint8Array(readFileSync(`tests/fixtures/${name}`));

describe("detectFileType", () => {
  it.each([
    ["brochure.pdf", "application/pdf", "document"],
    ["deck.pptx", "application/vnd.openxmlformats-officedocument.presentationml.presentation", "document"],
    ["notes.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document", "document"],
    ["photo.png", "image/png", "image"],
    ["photo.jpg", "image/jpeg", "image"],
    ["photo.webp", "image/webp", "image"],
    ["clip.mp4", "video/mp4", "video"],
    ["clip.mov", "video/quicktime", "video"],
  ])("recognises %s from its bytes", async (name, mime, kind) => {
    expect(await detectFileType(fixture(name))).toEqual({ mime, kind });
  });

  it("refuses a file pretending to be something else", async () => {
    const script = new TextEncoder().encode("<script>alert(1)</script>");
    expect(await detectFileType(script)).toBeNull();
  });
});

describe("readPdf", () => {
  it("keeps the text of each page with its number", async () => {
    const pdf = await readPdf(fixture("brochure.pdf"));
    expect(pdf.pageCount).toBe(3);
    expect(pdf.looksScanned).toBe(false);
    expect(pdf.pages.map((p) => p.page)).toEqual([1, 2, 3]);
    expect(pdf.pages[1]?.text).toContain("KRW 49,000");
    expect(pdf.pages[2]?.text).toContain("10:00 to 19:00");
  });

  it("flags a scan with no text layer", async () => {
    const pdf = await readPdf(fixture("scanned.pdf"));
    expect(pdf.looksScanned).toBe(true);
  });

  it("leaves the caller's bytes usable", async () => {
    const bytes = fixture("brochure.pdf");
    await readPdf(bytes);
    expect(bytes.byteLength).toBeGreaterThan(0);
  });
});

describe("readOffice", () => {
  it("keeps slide numbers and adds speaker notes", async () => {
    const deck = await readOffice(fixture("deck.pptx"));
    expect(deck.kind).toBe("pptx");
    expect(deck.pages.map((p) => p.page)).toEqual([1, 2]);
    expect(deck.pages[1]?.text).toContain("Starter plan $19 per month");
    expect(deck.pages[1]?.text).toContain("ends December 31, 2026");
  });

  it("reads a Word document without page numbers", async () => {
    const doc = await readOffice(fixture("notes.docx"));
    expect(doc.kind).toBe("docx");
    expect(doc.pages).toHaveLength(1);
    expect(doc.pages[0]?.page).toBeNull();
    expect(doc.pages[0]?.text).toContain("Free shipping on orders over ₩50,000.");
    expect(doc.pages[0]?.text).toContain("가격은 39,000원입니다");
  });
});

describe("imageDimensions", () => {
  it.each(["photo.png", "photo.jpg", "photo.webp"])("reads %s", (name) => {
    expect(imageDimensions(fixture(name))).toEqual({ width: 320, height: 200 });
  });

  it("returns null for something that is not an image", () => {
    expect(imageDimensions(new Uint8Array(40))).toBeNull();
  });
});

describe("video fixtures", () => {
  it.each(["clip.mp4", "clip.mov"])("%s lasts about three seconds", (name) => {
    expect(mediaDurationSeconds(fixture(name))).toBeCloseTo(3, 0);
  });
});

describe("readHtml", () => {
  const html = `<!doctype html><html><head><title>Spring | Shop</title>
    <meta property="og:image" content="/img/hero.jpg"></head>
    <body><nav>Home About</nav><article><h1>Spring sale</h1>
    <p>Everything is 20% off until 2027-03-31.</p><p>Visit our <a href="/stores">stores</a>.</p>
    <ul><li>Free returns</li><li>Gift wrap</li></ul></article><footer>© Shop</footer></body></html>`;

  it("returns the main text, one block per line, and the title", () => {
    const page = readHtml(html, "https://shop.example.test/spring/");
    expect(page.title).toContain("Spring");
    expect(page.pages[0]?.page).toBeNull();
    const text = page.pages[0]?.text ?? "";
    expect(text).toContain("Everything is 20% off until 2027-03-31.");
    expect(text.split("\n")).toContain("Free returns");
    expect(text).not.toContain("Free returnsGift wrap");
  });

  it("resolves the preview image against the page address", () => {
    expect(readHtml(html, "https://shop.example.test/spring/").imageUrl).toBe(
      "https://shop.example.test/img/hero.jpg",
    );
  });

  it("ignores a preview image that is not a web address", () => {
    const page = readHtml(
      `<html><head><meta property="og:image" content="javascript:alert(1)"></head><body><p>Hi</p></body></html>`,
      "https://shop.example.test/",
    );
    expect(page.imageUrl).toBeNull();
  });
});
