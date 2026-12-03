import { useTranslations } from "next-intl";
import { limits } from "@/lib/config";
import type { Json } from "@/lib/db/types";

const CODES = [
  "duplicate",
  "unsupportedType",
  "tooLarge",
  "videoTooLong",
  "videoUnreadable",
  "uploadMissing",
  "scanTooLarge",
  "urlRefused",
  "unsafeFile",
  "unsafeLink",
  "imageTooLarge",
  "quota",
  "failed",
] as const;

const REASONS = ["blocked", "too_many_redirects", "bad_redirect", "http_status", "content_type", "too_large"] as const;

/**
 * Why a source failed, in the reader's language. The job runner stores a code
 * and parameters, never the sentence, so an unknown code reads as a generic
 * failure.
 */
export function SourceError({ code, params, className }: { code: string | null; params: Json; className?: string }) {
  const t = useTranslations("library");
  const security = useTranslations("security");
  const known = CODES.find((candidate) => candidate === code) ?? "failed";
  const values = params && typeof params === "object" && !Array.isArray(params) ? params : {};

  let text: string;
  if (known === "urlRefused") {
    const reason = REASONS.find((candidate) => candidate === values.reason) ?? "blocked";
    text = t("sourceErrors.urlRefused", { reason: t(`urlReasons.${reason}`) });
  } else if (known === "unsafeFile" || known === "unsafeLink") {
    // The reason is a code from the checks; one the app has no words for reads generically.
    const reason = typeof values.reason === "string" && security.has(`reasons.${values.reason}` as never) ? security(`reasons.${values.reason}` as "reasons.macros") : security("reasons.unknown");
    text = t(`sourceErrors.${known}`, { reason });
  } else if (known === "imageTooLarge") {
    text = t("sourceErrors.imageTooLarge", {
      side: typeof values.side === "number" ? values.side : 12_000,
      megapixels: typeof values.megapixels === "number" ? values.megapixels : 40,
    });
  } else if (known === "videoTooLong") {
    const seconds = typeof values.seconds === "number" ? values.seconds : limits.upload.videoSeconds;
    text = t("sourceErrors.videoTooLong", { seconds });
  } else {
    text = t(`sourceErrors.${known}`);
  }
  return (
    <p className={className} data-testid="source-error">
      {text}
    </p>
  );
}
