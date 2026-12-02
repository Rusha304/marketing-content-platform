import type { Json } from "@/lib/db/types";

/**
 * Whether running a source again could succeed. A file refused for what it is
 * (its type, size, length, a duplicate, the quota) has already been removed,
 * so a retry could only fail again; so could an address that is not public.
 * A source waiting for AI, or one that failed for another reason, may work
 * next time.
 */
export function canRetry(source: {
  status: string;
  kind: "file" | "url";
  errorCode: string | null;
  errorParams: Json;
}): boolean {
  if (source.status === "needs_model") return true;
  if (source.status !== "failed") return false;
  if (source.errorCode === null || source.errorCode === "failed") return true;
  if (source.kind === "url" && source.errorCode === "urlRefused") {
    const params = source.errorParams && typeof source.errorParams === "object" && !Array.isArray(source.errorParams) ? source.errorParams : {};
    return params.reason !== "blocked";
  }
  return false;
}
