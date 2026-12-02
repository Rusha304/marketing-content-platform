import { extractText, getDocumentProxy } from "unpdf";
import { limits } from "@/lib/config";
import type { Page } from "@/lib/ingest/chunk";

export interface PdfText {
  pages: Page[];
  pageCount: number;
  /** Most pages carry almost no text, so this is probably a scan. */
  looksScanned: boolean;
}

const SCANNED_PAGE_CHARS = 50;

export async function readPdf(bytes: Uint8Array): Promise<PdfText> {
  // PDF.js takes over the buffer it is given, so it gets a copy.
  const pdf = await getDocumentProxy(bytes.slice());
  try {
    const { totalPages, text } = await extractText(pdf, { mergePages: false });
    const kept = text.slice(0, limits.ingest.maxPages);
    const pages = kept.map((pageText, index) => ({ page: index + 1, text: pageText }));
    const sparse = kept.filter((pageText) => pageText.trim().length < SCANNED_PAGE_CHARS).length;
    return { pages, pageCount: totalPages, looksScanned: kept.length > 0 && sparse / kept.length > 0.5 };
  } finally {
    await pdf.loadingTask.destroy();
  }
}
