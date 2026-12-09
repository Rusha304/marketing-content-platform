"use client";

import { useTranslations } from "next-intl";
import { splitPlaceholders } from "@/lib/facts/placeholders";

/** Splits text around each sentence to mark, keeping their order. */
function marked(text: string, sentences: readonly string[]): { text: string; mark: boolean }[] {
  const out: { text: string; mark: boolean }[] = [];
  let rest = text;
  while (rest) {
    let at = -1;
    let hit = "";
    for (const sentence of sentences) {
      const index = sentence ? rest.indexOf(sentence) : -1;
      if (index >= 0 && (at < 0 || index < at)) {
        at = index;
        hit = sentence;
      }
    }
    if (at < 0) {
      out.push({ text: rest, mark: false });
      break;
    }
    if (at > 0) out.push({ text: rest.slice(0, at), mark: false });
    out.push({ text: hit, mark: true });
    rest = rest.slice(at + hit.length);
  }
  return out;
}

/**
 * Post copy with each {{confirm:...}} placeholder shown as a highlighted chip
 * naming the detail to confirm, and each sentence in `unsure` (one the facts
 * do not back) underlined, so a person sees it where it is.
 */
export function CopyText({ text, className, testId, unsure = [] }: { text: string; className?: string; testId?: string; unsure?: readonly string[] }) {
  const t = useTranslations("campaigns.flags");
  return (
    <p className={className} data-testid={testId}>
      {splitPlaceholders(text).map((part, i) =>
        "field" in part ? (
          <mark
            key={i}
            data-testid="placeholder-chip"
            data-field={part.field}
            // Calm, like the "Details your posts need" card that asks for it: ink on the muted surface, a dashed edge for a gap.
            className="mx-0.5 rounded-md border border-dashed border-foreground/30 bg-muted px-1.5 py-0.5 text-xs font-medium whitespace-nowrap text-foreground"
          >
            {t("chip", { field: t(`fields.${part.field}`) })}
          </mark>
        ) : (
          <span key={i} className="whitespace-pre-line">
            {marked(part.text, unsure).map((piece, j) =>
              piece.mark ? (
                <mark
                  key={j}
                  data-testid="unsure-sentence"
                  className="rounded-sm bg-amber-100/70 text-inherit underline decoration-amber-500 decoration-dotted underline-offset-4 dark:bg-amber-900/40"
                >
                  {piece.text}
                </mark>
              ) : (
                piece.text
              ),
            )}
          </span>
        ),
      )}
    </p>
  );
}
