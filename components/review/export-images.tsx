"use client";

import "@/components/design/brand-fonts";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { createContext, use, useCallback, useRef, useState } from "react";
import { useDesignPlaceholder } from "@/components/design/use-design-inputs";
import { Button } from "@/components/ui/button";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { loadImage, prepareInBrowser, renderBlob } from "@/lib/design/browser/export";
import { composeScene, frameKinds } from "@/lib/design/compose";
import type { SceneImages } from "@/lib/design/render";
import { put } from "@/lib/library/upload-client";
import { reach } from "@/lib/reach";
import { exportPlan, recordRender, renderUploadUrl } from "@/lib/review/actions";
import { readSnapshot, snapshotDesign, snapshotInputs } from "@/lib/review/snapshot";

type Progress = { state: "idle" } | { state: "running"; done: number; total: number } | { state: "done"; version: string } | { state: "failed" };

/**
 * Exports an approved version's images from its snapshot: every slide in every
 * size its channel takes, uploaded to the public renders bucket and recorded,
 * skipping those already there, so running it again finishes the rest.
 * `run` resolves to whether every image is there now; asked again while a run
 * for that version is going, it waits for that run instead of starting another.
 */
export function useExportVersion(workspace: string, publicKey: string) {
  const placeholder = useDesignPlaceholder();
  const router = useRouter();
  const [progress, setProgress] = useState<Progress>({ state: "idle" });
  const running = useRef<{ version: string; result: Promise<boolean> } | null>(null);

  const exportVersion = useCallback(
    async (version: string): Promise<boolean> => {
      setProgress({ state: "running", done: 0, total: 0 });
      try {
        const plan = await reach(() => exportPlan({ workspace, version }));
        if (!plan || "error" in plan) throw new Error("plan");
        const snapshot = readSnapshot(plan.snapshot);
        if (!snapshot) throw new Error("snapshot");
        const images: SceneImages = { photos: {}, logo: plan.logoUrl ? await loadImage(plan.logoUrl).catch(() => null) : null };
        for (const [id, url] of Object.entries(plan.photoUrls)) {
          const image = await loadImage(url).catch(() => null);
          if (image) images.photos[id] = image;
        }
        const doc = snapshotDesign(snapshot);
        const inputs = snapshotInputs(snapshot, placeholder, Boolean(images.logo));
        const frames = frameKinds(doc, inputs).flatMap((_, slide) =>
          CHANNEL_IMAGES[snapshot.post.channel].ratios.map((ratio) => ({ slide, ratio })),
        );
        const todo = frames.filter((frame) => !plan.done.includes(`${frame.slide}:${frame.ratio}`));
        let done = frames.length - todo.length;
        setProgress({ state: "running", done, total: frames.length });
        for (const frame of todo) {
          const upload = await reach(() => renderUploadUrl({ workspace, version, slide: frame.slide, ratio: frame.ratio }));
          if (!upload || "error" in upload) throw new Error("upload");
          // Uploaded already (another browser got there first): only recording it is left.
          if (!("exists" in upload)) {
            const prepared = await prepareInBrowser(composeScene(doc, inputs, frame.slide, frame.ratio), images);
            const blob = await renderBlob(prepared, images);
            await put(upload.url, blob, publicKey).catch((error: unknown) => {
              // Uploaded by someone else between signing and now.
              if (!(error instanceof Error && error.message === "400")) throw error;
            });
          }
          const recorded = await reach(() => recordRender({ workspace, version, slide: frame.slide, ratio: frame.ratio }));
          if (!recorded?.ok) throw new Error("record");
          done += 1;
          setProgress({ state: "running", done, total: frames.length });
        }
        setProgress({ state: "done", version });
        router.refresh();
        return true;
      } catch {
        setProgress({ state: "failed" });
        return false;
      }
    },
    [workspace, publicKey, placeholder, router],
  );

  const run = useCallback(
    (version: string): Promise<boolean> => {
      if (running.current?.version === version) return running.current.result;
      const result = exportVersion(version).finally(() => {
        if (running.current?.result === result) running.current = null;
      });
      running.current = { version, result };
      return result;
    },
    [exportVersion],
  );

  return { progress, run };
}

type Exporter = ReturnType<typeof useExportVersion>;
const ExportContext = createContext<Exporter | null>(null);

/**
 * One exporter for a post's page: the review and publishing panels share its
 * progress, and a second click joins the export already running.
 */
export function ExportProvider({ workspace, publicKey, children }: { workspace: string; publicKey: string; children: React.ReactNode }) {
  const exporter = useExportVersion(workspace, publicKey);
  return <ExportContext value={exporter}>{children}</ExportContext>;
}

export function usePageExporter(): Exporter {
  const exporter = use(ExportContext);
  if (!exporter) throw new Error("usePageExporter is used inside an ExportProvider");
  return exporter;
}

/** How far exporting has got, with a way to run it (again). */
export function ExportStatus({
  progress,
  missing,
  canRun,
  onRun,
}: {
  progress: Progress;
  /** True when the current version still lacks some of its images. */
  missing: boolean;
  canRun: boolean;
  onRun: () => void;
}) {
  const t = useTranslations("review.export");
  if (progress.state === "running") {
    return (
      <p className="text-sm text-muted-foreground tabular-nums" role="status" data-testid="export-progress">
        {t("running", { done: progress.done, total: progress.total || "…" })}
      </p>
    );
  }
  if (progress.state === "done") {
    return (
      <p className="text-sm text-muted-foreground" role="status" data-testid="export-done">
        {t("done")}
      </p>
    );
  }
  // A failure is only worth showing while images are still missing: they may have been exported since.
  if (missing) {
    return (
      <div className="flex flex-wrap items-center gap-2" role={progress.state === "failed" ? "alert" : undefined}>
        <p className="text-sm text-muted-foreground">{progress.state === "failed" ? t("failed") : t("missing")}</p>
        {canRun && (
          <Button type="button" variant="outline" size="sm" onClick={onRun}>
            {t("run")}
          </Button>
        )}
      </div>
    );
  }
  return null;
}
