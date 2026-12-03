import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { exceedsImageLimits, imageDimensions } from "@/lib/ingest/image";
import { inspectOffice } from "@/lib/ingest/office-safety";
import { containsEicar, inspectPdf } from "@/lib/ingest/pdf-safety";
import { hugePng, office, pdfs } from "../fixtures/malicious/build";

describe("Office files", () => {
  it("lets a normal document through and collects its outside links", () => {
    const result = inspectOffice(office.benign());
    expect(result).toEqual({ ok: true, links: ["https://harbor-bakery.example.test/spring?ref=menu&x=1"] });
  });

  it.each([
    ["a macro project", office.macro, "macros"],
    ["a macro-enabled content type", office.macroContentType, "macros"],
    ["a remote template", office.remoteTemplate, "remoteTemplate"],
    ["a remote template in a UTF-16 part", office.remoteTemplateUtf16, "remoteTemplate"],
    ["a remote template spelled with character references", office.remoteTemplateEscaped, "remoteTemplate"],
    ["an embedded OLE object", office.oleObject, "embeddedObject"],
    ["an ActiveX control", office.activeX, "activeX"],
    ["more than 2,000 parts", office.tooManyEntries, "tooManyEntries"],
  ] as const)("refuses %s", (_, build, threat) => {
    expect(inspectOffice(build())).toMatchObject({ ok: false, threat });
  });

  it("refuses a zip bomb while inflating, without trusting declared sizes", () => {
    const bomb = office.zipBomb();
    expect(bomb.byteLength).toBeLessThan(2 * 1024 * 1024);
    expect(inspectOffice(bomb)).toMatchObject({ ok: false, threat: "zipBomb" });
    // Inflating up to the 100 MB limit is real work; under a full parallel run it can pass 5 s.
  }, 30_000);

  it("calls a file that is not a zip unreadable rather than throwing", () => {
    expect(inspectOffice(new TextEncoder().encode("not a zip at all"))).toMatchObject({ ok: false });
  });
});

describe("PDFs", () => {
  it("lets a normal PDF through (an OpenAction that only opens a page is fine) and collects its links", () => {
    expect(inspectPdf(pdfs.benign())).toEqual({ ok: true, links: ["https://harbor-bakery.example.test/spring"] });
  });

  it.each([
    ["JavaScript", pdfs.javascript, "javascript"],
    ["JavaScript with #-escaped names", pdfs.obfuscatedName, "javascript"],
    ["JavaScript hidden in a compressed object stream", pdfs.hiddenInObjectStream, "javascript"],
    ["a Launch action", pdfs.launch, "launch"],
    ["an embedded file", pdfs.embeddedFile, "embeddedFile"],
    ["a form that submits elsewhere", pdfs.submitForm, "submitForm"],
    ["a zip hiding in the PDF", pdfs.polyglot, "polyglot"],
    ["an object stream in a filter the scan cannot decode", pdfs.hexObjectStream, "tooComplex"],
  ] as const)("refuses %s", (_, build, threat) => {
    expect(inspectPdf(build())).toMatchObject({ ok: false, threat });
  });
});

describe("links in PDFs", () => {
  it("are found inside compressed object streams and in hex strings", () => {
    const result = inspectPdf(pdfs.hiddenLinks());
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.links.sort()).toEqual(["https://other.example.test/", "https://paypa1.example.test/login"]);
  });
});

describe("other checks", () => {
  it("reads JPEG sizes past 0xFF fill bytes", () => {
    // SOI, fill bytes, then a baseline frame header declaring 600 x 400.
    const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xff, 0xff, 0xc0, 0, 17, 8, 0x01, 0x90, 0x02, 0x58, 3, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(imageDimensions(jpeg)).toEqual({ width: 600, height: 400 });
  });

  it("finds the EICAR test signature anywhere in a file", () => {
    expect(containsEicar(pdfs.eicar())).toBe(true);
    expect(containsEicar(pdfs.benign())).toBe(false);
  });

  it("refuses images whose header declares an enormous canvas", () => {
    expect(exceedsImageLimits(imageDimensions(hugePng()))).toBe(true);
    expect(exceedsImageLimits(imageDimensions(hugePng(4_000, 3_000)))).toBe(false);
    expect(exceedsImageLimits(imageDimensions(hugePng(12_001, 10)))).toBe(true);
    expect(exceedsImageLimits(imageDimensions(hugePng(8_000, 6_000)))).toBe(true);
  });
});

describe("the real fixture files still pass", () => {
  const read = (name: string) => new Uint8Array(readFileSync(new URL(`../fixtures/${name}`, import.meta.url)));
  it.each(["notes.docx", "deck.pptx"])("%s", (name) => {
    expect(inspectOffice(read(name))).toMatchObject({ ok: true });
  });
  it.each(["brochure.pdf", "scanned.pdf", "scanned-bakery.pdf", "scanned-yoga.pdf"])("%s", (name) => {
    expect(inspectPdf(read(name))).toMatchObject({ ok: true });
    expect(containsEicar(read(name))).toBe(false);
  });
  it.each(["photo.jpg", "photo.png", "photo.webp"])("%s", (name) => {
    expect(exceedsImageLimits(imageDimensions(read(name)))).toBe(false);
  });
});
