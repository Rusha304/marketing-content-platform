import { useTranslations } from "next-intl";
import { PdfFrame } from "@/components/library/pdf-frame";
import { VideoPreview } from "@/components/library/video-preview";
import type { PreviewKind, TextSection } from "@/lib/library/preview";

/**
 * The file itself on its page: a PDF's pages in the browser's viewer, a
 * picture shown large, a video that plays in place, or for PowerPoint and
 * Word the text read from it. Pictures and videos load through the app's
 * /file route, so each view gets a fresh ten-minute link and a refresh of the
 * page does not reload them. A PDF's frame cannot go through that route (the
 * app's own responses refuse to be framed), so it gets a link made with the
 * page.
 */
export function FilePreview({
  href,
  frameSrc = null,
  kind,
  name,
  slides = false,
  text = null,
}: {
  /** The file's /file route. */
  href: string;
  /** For a PDF: a short-lived storage link to show in the frame. */
  frameSrc?: string | null;
  kind: PreviewKind;
  name: string;
  slides?: boolean;
  text?: { sections: TextSection[]; truncated: boolean } | null;
}) {
  const t = useTranslations("library");
  if (kind === "none") return null;

  return (
    <section className="flex flex-col gap-3" aria-labelledby="preview-title" data-preview={kind}>
      <h2 id="preview-title" className="text-lg font-medium">
        {t("preview.title")}
      </h2>

      {kind === "pdf" && (
        <>
          {frameSrc && <PdfFrame src={frameSrc} title={t("preview.frameTitle", { name })} />}
          <p className="text-sm text-muted-foreground">{t("preview.frameHelp")}</p>
        </>
      )}

      {kind === "image" && (
        // A redirect to a short-lived storage link; next/image would need the host configured.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={href}
          alt={t("assetAlt", { name })}
          decoding="async"
          className="max-h-[75vh] w-auto max-w-full self-start rounded-lg bg-muted object-contain"
          data-testid="file-preview"
        />
      )}

      {kind === "video" && <VideoPreview src={href} label={name} />}

      {kind === "text" &&
        (!text || text.sections.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("preview.textEmpty")}</p>
        ) : (
          <>
            <p className="text-sm text-muted-foreground">{t("preview.textNote")}</p>
            <div
              role="region"
              // Focusable, so the keyboard can scroll it.
              tabIndex={0}
              aria-label={t("preview.textLabel", { name })}
              className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto rounded-lg border p-4 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring"
              data-testid="file-preview"
            >
              {text.sections.map((section, index) => (
                <div key={index} className="flex flex-col gap-1">
                  {section.page !== null && (
                    <h3 className="text-sm font-medium">
                      {t(slides ? "preview.slide" : "preview.page", { page: section.page })}
                    </h3>
                  )}
                  <p className="break-words whitespace-pre-line">{section.text}</p>
                </div>
              ))}
            </div>
            {text.truncated && <p className="text-sm text-muted-foreground">{t("preview.textMore")}</p>}
          </>
        ))}
    </section>
  );
}
