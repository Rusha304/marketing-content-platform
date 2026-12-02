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
  const known = CODES.find((candidate) => candidate === code) ?? "failed";
  const values = params && typeof params === "object" && !Array.isArray(params) ? params : {};

  let text: string;
  if (known === "urlRefused") {
    const reason = REASONS.find((candidate) => candidate === values.reason) ?? "blocked";
    text = t("sourceErrors.urlRefused", { reason: t(`urlReasons.${reason}`) });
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
