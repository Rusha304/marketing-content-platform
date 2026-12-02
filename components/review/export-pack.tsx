"use client";

import { CopyIcon, DownloadIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { download, zipFiles } from "@/lib/design/browser/export";

/**
 * Everything needed to post by hand, on any channel (X included, or an
 * account that cannot be connected): the text, and the approved images.
 */
export function ExportPack({ text, images, stem }: { text: string; images: { slide: number; ratio: string; url: string }[]; stem: string }) {
  const t = useTranslations("publishing.exportPack");
  const common = useTranslations("common");
  const [busy, setBusy] = useState(false);

  const fetchAll = async () => {
    setBusy(true);
    try {
      const files = await Promise.all(
        images.map(async (image) => {
          const response = await fetch(image.url);
          if (!response.ok) throw new Error(String(response.status));
          return { name: `${stem}-${image.slide + 1}-${image.ratio.replace(":", "x")}.jpg`, blob: await response.blob() };
        }),
      );
      if (files.length === 1) download(files[0]!.blob, files[0]!.name);
      else download(await zipFiles(files), `${stem}.zip`);
    } catch {
      toast.error(common("unexpectedError"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-2" aria-label={t("title")} data-testid="export-pack">
      <h2 className="text-sm font-medium">{t("title")}</h2>
      <p className="text-xs text-muted-foreground">{t("help")}</p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            toast.success(t("copied"));
          }}
        >
          <CopyIcon aria-hidden />
          {t("copy")}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={busy || images.length === 0} onClick={fetchAll}>
          <DownloadIcon aria-hidden />
          {t("download")}
        </Button>
      </div>
      {images.length === 0 && <p className="text-xs text-muted-foreground">{t("noImages")}</p>}
    </section>
  );
}
