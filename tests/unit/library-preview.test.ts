import { describe, expect, it } from "vitest";
import { chunkPages } from "@/lib/ingest/chunk";
import {
  linkExpiry,
  assetDownloadName,
  canOpenFile,
  downloadName,
  opensInTab,
  overlapLength,
  passedChecks,
  previewKind,
  savedName,
  stitchChunks,
  wantsDownload,
  withDownload,
} from "@/lib/library/preview";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

describe("preview kind", () => {
  it.each([
    ["application/pdf", "pdf"],
    ["image/png", "image"],
    ["image/jpeg", "image"],
    ["image/webp", "image"],
    ["video/mp4", "video"],
    ["video/quicktime", "video"],
    [PPTX, "text"],
    [DOCX, "text"],
    ["text/html", "none"],
    [null, "none"],
  ])("%s shows as %s", (mime, kind) => {
    expect(previewKind(mime)).toBe(kind);
  });

  it("opens in a tab only what a browser shows", () => {
    for (const mime of ["application/pdf", "image/png", "image/jpeg", "image/webp", "video/mp4"]) expect(opensInTab(mime)).toBe(true);
    for (const mime of [PPTX, DOCX, "video/quicktime", null]) expect(opensInTab(mime)).toBe(false);
  });
});

describe("who may open a file", () => {
  it("opens only uploaded files whose bytes passed the checks", () => {
    expect(canOpenFile({ kind: "file", status: "ready" })).toBe(true);
    expect(canOpenFile({ kind: "file", status: "needs_model" })).toBe(true);
    for (const status of ["uploading", "pending", "processing", "failed"]) {
      expect(canOpenFile({ kind: "file", status })).toBe(false);
    }
    expect(canOpenFile({ kind: "url", status: "ready" })).toBe(false);
  });

  it("treats a missing status as not checked", () => {
    expect(passedChecks(null)).toBe(false);
    expect(passedChecks(undefined)).toBe(false);
  });
});

describe("download links", () => {
  it("asks for a download only with download=1", () => {
    expect(wantsDownload(new URLSearchParams("download=1"))).toBe(true);
    expect(wantsDownload(new URLSearchParams(""))).toBe(false);
    expect(wantsDownload(new URLSearchParams("download=0"))).toBe(false);
    expect(wantsDownload(new URLSearchParams("download=yes"))).toBe(false);
  });

  it("keeps the original name, Korean and spaces included", () => {
    expect(downloadName("봄 메뉴 2026.pdf", "application/pdf")).toBe("봄 메뉴 2026.pdf");
    expect(downloadName("Photo.JPEG", "image/jpeg")).toBe("Photo.JPEG");
    expect(downloadName("clip.mov", "video/quicktime")).toBe("clip.mov");
  });

  it("puts back an extension the name lost", () => {
    expect(downloadName("Spring deck", PPTX)).toBe("Spring deck.pptx");
    expect(downloadName("brochure.pdf. ", "application/pdf")).toBe("brochure.pdf");
  });

  it("drops control characters and path separators, and falls back to the stored name", () => {
    expect(downloadName("a/b\\c\u0000d\n.docx", DOCX)).toBe("a-b-cd.docx");
    expect(downloadName("   ", "image/png", "photo.png")).toBe("photo.png");
    expect(downloadName("", null)).toBe("file");
  });

  it("shows what a browser can show, and saves the rest under its name", () => {
    const pdf = { mime: "application/pdf", title: "brochure.pdf", storagePath: "ws/id/brochure.pdf" };
    expect(savedName({ ...pdf, download: false })).toBeNull();
    expect(savedName({ ...pdf, download: true })).toBe("brochure.pdf");
    expect(savedName({ mime: DOCX, title: "Menu.docx", storagePath: "ws/id/Menu.docx", download: false })).toBe("Menu.docx");
    expect(savedName({ mime: "video/quicktime", title: "", storagePath: "ws/id/clip.mov", download: false })).toBe("clip.mov");
  });

  it("puts the saved name on the signed link once encoded, so storage reads it back whole", () => {
    const signed = "https://proj.supabase.co/storage/v1/object/sign/sources/ws/id/menu.pdf?token=abc.def";
    const link = new URL(withDownload(signed, "봄 메뉴 & 가격 #2 + 50%.pdf"));
    expect(link.searchParams.get("token")).toBe("abc.def");
    expect(link.searchParams.get("download")).toBe("봄 메뉴 & 가격 #2 + 50%.pdf");
    expect(link.hash).toBe("");
    expect(withDownload("https://x.test/file", "a.pdf")).toBe("https://x.test/file?download=a.pdf");
  });

  it("names an uploaded image after itself and a video's frame after its video", () => {
    expect(assetDownloadName({ bucket: "sources", storagePath: "ws/id/photo.png", mime: "image/png", sourceTitle: "Terrace photo.png" })).toBe("Terrace photo.png");
    expect(assetDownloadName({ bucket: "assets", storagePath: "ws/id/frame-2.webp", mime: "image/webp", sourceTitle: "Spring promo.mp4" })).toBe(
      "Spring promo-frame-2.webp",
    );
    expect(assetDownloadName({ bucket: "assets", storagePath: "ws/id/og.jpg", mime: "image/jpeg", sourceTitle: null })).toBe("og.jpg");
  });
});

describe("stitching the text read from a file", () => {
  it("finds the repeat between two chunks only on whole words", () => {
    expect(overlapLength("One. Two three.", "Two three. Four.")).toBe("Two three.".length);
    // "ten" ends one chunk and "tenth" starts the next: not a repeat.
    expect(overlapLength("Count to ten", "tenth floor")).toBe(0);
    expect(overlapLength("Nothing shared.", "Different text.")).toBe(0);
  });

  it("joins one page's chunks without repeating the overlap", () => {
    const sections = stitchChunks([
      { page: 1, content: "Lunch menu. Pasta is 12,000 won." },
      { page: 1, content: "Pasta is 12,000 won. Salad is 9,000 won." },
      { page: 2, content: "Open daily." },
    ]);
    expect(sections).toEqual([
      { page: 1, text: "Lunch menu. Pasta is 12,000 won. Salad is 9,000 won." },
      { page: 2, text: "Open daily." },
    ]);
  });

  it("keeps chunks that share nothing on separate lines, and skips empty ones", () => {
    expect(stitchChunks([{ page: null, content: "First part." }, { page: null, content: "  " }, { page: null, content: "Second part." }])).toEqual([
      { page: null, text: "First part.\nSecond part." },
    ]);
    expect(stitchChunks([])).toEqual([]);
  });

  it("gives back the text the chunker was given, in English and Korean", () => {
    const sentences = Array.from({ length: 120 }, (_, i) => (i % 2 ? `봄 메뉴 ${i}번은 ${i * 1000}원입니다. ` : `Item ${i} costs ${i * 3} dollars today. `));
    const text = sentences.join("").trim();
    const chunks = chunkPages([{ page: 1, text }], { targetTokens: 60, overlapTokens: 20 });
    expect(chunks.length).toBeGreaterThan(3);
    expect(stitchChunks(chunks)).toEqual([{ page: 1, text }]);
  });

  it("gives back text with prices, dotted dates and sentences that end with no space", () => {
    const sentences = Array.from({ length: 90 }, (_, i) =>
      i % 3 === 0 ? `Item ${i} costs USD ${i}.${(i * 7) % 100} per box today. ` : i % 3 === 1 ? `Sale ends 2026.03.${(i % 28) + 1}. ` : `봄 메뉴 ${i}번。새로 나왔어요。 `,
    );
    const text = sentences.join("").trim();
    for (const [target, overlap] of [[60, 20], [120, 30], [800, 100]] as const) {
      const chunks = chunkPages([{ page: 1, text }], { targetTokens: target, overlapTokens: overlap });
      expect(stitchChunks(chunks)).toEqual([{ page: 1, text }]);
    }
  });

  it("reads when a storage link runs out", () => {
    const payload = btoa(JSON.stringify({ url: "sources/a.pdf", exp: 1_900_000_000 })).replace(/=+$/, "");
    expect(linkExpiry(`https://db.example.test/storage/v1/object/sign/sources/a.pdf?token=h.${payload}.s`)).toBe(1_900_000_000_000);
    expect(linkExpiry("https://db.example.test/a.pdf")).toBeNull();
    expect(linkExpiry("not a link")).toBeNull();
  });
});
