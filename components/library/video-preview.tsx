"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { cn } from "cn";

/**
 * A video that plays in place, from a link that is fetched only when it is
 * shown. A format the browser cannot play (QuickTime in some browsers) says
 * so and points to the download instead.
 */
export function VideoPreview({ src, label, className }: { src: string; label: string; className?: string }) {
  const t = useTranslations("library.preview");
  const [failed, setFailed] = useState(false);
  if (failed) return <p className="text-sm text-muted-foreground">{t("videoUnplayable")}</p>;
  return (
    <video
      src={src}
      controls
      playsInline
      preload="metadata"
      aria-label={label}
      onError={() => setFailed(true)}
      className={cn("max-h-[75vh] w-full rounded-lg bg-muted", className)}
      data-testid="file-preview"
    />
  );
}
