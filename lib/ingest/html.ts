import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import type { Page } from "@/lib/ingest/chunk";

export interface WebPage {
  title: string;
  pages: Page[];
  imageUrl: string | null;
}

const BLOCKS = "h1, h2, h3, h4, h5, h6, p, li, blockquote, td, th, figcaption, pre";

/**
 * The main content of a page as text, one block per line, with its title and
 * preview image. Web pages have no page numbers.
 */
export function readHtml(html: string, pageUrl: string): WebPage {
  // A base element lets relative links resolve against where the page lives.
  const withBase = html.replace(/<head(\s[^>]*)?>/i, (head) => `${head}<base href="${pageUrl}">`);
  const { document } = parseHTML(withBase);

  const og = document.querySelector('meta[property="og:image"]')?.getAttribute("content");
  let imageUrl: string | null = null;
  if (og) {
    try {
      const resolved = new URL(og, pageUrl);
      if (resolved.protocol === "https:" || resolved.protocol === "http:") imageUrl = resolved.href;
    } catch {
      imageUrl = null;
    }
  }
  const fallbackTitle =
    document.querySelector('meta[property="og:title"]')?.getAttribute("content") ??
    document.querySelector("title")?.textContent ??
    "";

  // Readability changes the document it reads, so it gets a copy.
  const article = new Readability(document.cloneNode(true) as unknown as Document).parse();
  let text = "";
  if (article?.content) {
    const { document: content } = parseHTML(`<html><body>${article.content}</body></html>`);
    const blocks = [...content.querySelectorAll(BLOCKS)]
      .filter((el) => !el.querySelector(BLOCKS))
      .map((el) => el.textContent?.replace(/\s+/g, " ").trim() ?? "")
      .filter(Boolean);
    text = blocks.length ? blocks.join("\n") : (article.textContent ?? "");
  } else {
    text = document.body?.textContent ?? "";
  }

  return {
    title: (article?.title || fallbackTitle).trim().slice(0, 300),
    pages: [{ page: null, text }],
    imageUrl,
  };
}
