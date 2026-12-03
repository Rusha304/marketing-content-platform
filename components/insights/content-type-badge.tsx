import { CONTENT_TYPE_COLOR } from "@/lib/ui/palette";
import type { ContentType } from "@/lib/analytics/taxonomy";
import { cn } from "cn";

/** A content type's colour dot and name. The name always shows: colour is never the only cue. */
export function ContentTypeBadge({ type, label, className }: { type: ContentType; label: string; className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm", className)} data-content-type={type}>
      <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: CONTENT_TYPE_COLOR[type] }} />
      {label}
    </span>
  );
}
