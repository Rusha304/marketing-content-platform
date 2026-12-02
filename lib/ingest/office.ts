import { parseOffice } from "officeparser";
import { limits } from "@/lib/config";
import type { Page } from "@/lib/ingest/chunk";

interface Node {
  type?: string;
  text?: string;
  children?: Node[];
  notes?: Node[];
  metadata?: { slideNumber?: number };
}

function textOf(node: Node | undefined): string {
  if (!node) return "";
  const own = node.text ?? "";
  const children = (node.children ?? []).map(textOf).filter(Boolean).join("\n");
  return [own, children].filter(Boolean).join("\n");
}

/**
 * Slides keep their numbers, with speaker notes added to the slide's text.
 * Word documents have no fixed pages, so their text has no page number.
 */
export async function readOffice(bytes: Uint8Array): Promise<{ pages: Page[]; kind: "pptx" | "docx" }> {
  const ast = (await parseOffice(Buffer.from(bytes))) as unknown as {
    type: string;
    content: Node[];
    to: (format: "text") => Promise<{ value: string }>;
  };

  if (ast.type === "pptx") {
    const pages = ast.content
      .filter((node) => node.type === "slide")
      .slice(0, limits.ingest.maxPages)
      .map((slide, index) => {
        const notes = (slide.notes ?? []).map(textOf).filter(Boolean).join("\n");
        const body = textOf({ children: slide.children });
        return {
          page: slide.metadata?.slideNumber ?? index + 1,
          text: notes ? `${body}\n\nSpeaker notes: ${notes}` : body,
        };
      });
    return { pages, kind: "pptx" };
  }

  if (ast.type === "docx") {
    const { value } = await ast.to("text");
    return { pages: [{ page: null, text: value }], kind: "docx" };
  }

  throw new Error(`Unexpected office document type: ${ast.type}`);
}
