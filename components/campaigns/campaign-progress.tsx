"use client";

import { BookOpenCheckIcon, CheckIcon, PaletteIcon, PenLineIcon, RotateCwIcon, ScanEyeIcon, SparklesIcon, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useMemo, useSyncExternalStore } from "react";
import { drawFailures, noDrawFailures, postOfDrawing, subscribeDrawFailures } from "@/components/campaigns/preview-drawing";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { STAGES, type PendingPost, type Stage } from "@/lib/campaigns/stages";
import { cn } from "cn";

const ICONS: Record<Stage, LucideIcon> = {
  writing: PenLineIcon,
  written: BookOpenCheckIcon,
  designing: PaletteIcon,
  reviewing: ScanEyeIcon,
  polishing: SparklesIcon,
  ready: CheckIcon,
};

/**
 * Where the campaign's posts are: a stepper through the pipeline, with a
 * count for the stage underway and a placeholder card per post not shown yet.
 * Motion is a soft pulse on the current step and a shimmer on placeholders,
 * both off when the person prefers reduced motion.
 */
export function CampaignProgress({
  stage,
  total,
  shown,
  pending,
  needsPage,
  steps = STAGES,
  action,
}: {
  stage: Stage;
  /** The steps to show, in order (see stepsFor). */
  steps?: readonly Stage[];
  /** What the person can do at this stage (open the written posts), beside the title. */
  action?: React.ReactNode;
  /** Posts the campaign will have once written. */
  total: number;
  /** Posts already through review. */
  shown: number;
  pending: PendingPost[];
  /** Whether posts wait for this page to draw them, so it must stay open. */
  needsPage: boolean;
}) {
  const t = useTranslations("campaigns.progress");
  const current = steps.indexOf(stage);
  const counts = {
    designing: pending.filter((post) => post.state === "designing").length,
    reviewing: pending.filter((post) => post.state === "awaiting_preview" || post.state === "reviewing").length,
    polishing: pending.filter((post) => post.state === "fixing").length,
  };
  const percent = total > 0 ? Math.round(((shown + (stage === "writing" || stage === "written" ? 0 : 0.35 * pending.length)) / total) * 100) : 5;
  // Posts this page gave up drawing (see PreviewDrafter), each with a way to start again.
  const failures = useSyncExternalStore(subscribeDrawFailures, drawFailures, noDrawFailures);
  const retries = useMemo(() => new Map([...failures].map(([key, retry]) => [postOfDrawing(key), retry])), [failures]);
  const stuck = pending.filter((post) => post.state === "awaiting_preview" && retries.has(post.id));
  const stillDrawing = pending.some((post) => post.state === "awaiting_preview" && !retries.has(post.id));

  return (
    <section aria-labelledby="progress-title" className="flex flex-col gap-5 rounded-xl border bg-card p-5" data-testid="campaign-progress" data-stage={stage}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id="progress-title" className="text-base font-medium">
            {t("title")}
          </h2>
          <p className="text-sm text-muted-foreground" role="status" aria-live="polite">
            {t(`now.${stage}`, { done: shown, total, designing: counts.designing, reviewing: counts.reviewing, polishing: counts.polishing })}
          </p>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>

      <ol className="grid gap-2" style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}>
        {steps.map((step, index) => {
          const Icon = ICONS[step];
          const done = index < current || stage === "ready";
          const active = index === current && stage !== "ready";
          return (
            <li key={step} className="flex flex-col items-center gap-2 text-center" aria-current={active ? "step" : undefined}>
              <span
                className={cn(
                  "relative flex size-9 items-center justify-center rounded-full border transition-colors duration-300 ease-out",
                  done && "border-primary bg-primary text-primary-foreground",
                  active && "border-primary text-primary",
                  !done && !active && "text-muted-foreground",
                )}
              >
                {active && (
                  <span aria-hidden className="absolute inset-0 animate-ping rounded-full border border-primary/40 motion-reduce:animate-none [animation-duration:1.6s]" />
                )}
                {done ? <CheckIcon aria-hidden className="size-4" /> : <Icon aria-hidden className="size-4" />}
              </span>
              <span className={cn("text-xs", active ? "font-medium text-foreground" : "text-muted-foreground")}>{t(`steps.${step}`)}</span>
            </li>
          );
        })}
      </ol>

      <div className="h-1 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.min(100, percent)} aria-label={t("title")}>
        <div className="h-full rounded-full bg-primary transition-[width] duration-700 ease-out" style={{ width: `${Math.min(100, Math.max(4, percent))}%` }} />
      </div>

      {stuck.length > 0 && (
        <Alert variant="destructive" data-testid="drawing-failed">
          <AlertDescription className="flex flex-wrap items-center gap-3">
            <span className="min-w-0 flex-1">{t("drawFailed", { count: stuck.length })}</span>
            <Button type="button" variant="outline" size="sm" onClick={() => stuck.forEach((post) => retries.get(post.id)?.())}>
              <RotateCwIcon aria-hidden />
              {t("drawAgain")}
            </Button>
          </AlertDescription>
        </Alert>
      )}
      {needsPage && (stuck.length === 0 || stillDrawing) && <p className="text-xs text-muted-foreground">{t("keepOpen")}</p>}

      {pending.length > 0 && (
        <ul className="grid gap-4 lg:grid-cols-2" aria-label={t("pendingLabel")}>
          {pending.map((post, index) => (
            <li
              key={post.id}
              className="flex flex-col gap-3 rounded-lg border p-4 animate-in fade-in-0 slide-in-from-bottom-1 duration-300 ease-out motion-reduce:animate-none"
              style={{ animationDelay: `${Math.min(index, 6) * 50}ms`, animationFillMode: "backwards" }}
              data-testid="pending-post"
              data-state={post.state}
            >
              <div className="flex items-center justify-between gap-2 text-sm">
                <span className="font-medium">{post.label}</span>
                <span className={cn("text-xs", retries.has(post.id) && post.state === "awaiting_preview" ? "text-destructive" : "text-muted-foreground")}>
                  {retries.has(post.id) && post.state === "awaiting_preview"
                    ? t("couldNotDraw")
                    : post.state === "written" && !post.preview
                      ? t("checking")
                      : t(`postState.${post.state}`)}
                </span>
              </div>
              {post.preview ? (
                // Written: its own words where the graphic will go, waiting to be designed.
                <div className="flex aspect-square w-full flex-col justify-end gap-2 rounded-md bg-muted/60 p-5 animate-in fade-in-0 duration-300 ease-(--ease-out) motion-reduce:animate-none" data-testid="written-preview">
                  <p className="line-clamp-4 text-lg font-medium text-balance">{post.preview.headline}</p>
                  {post.preview.line && <p className="line-clamp-2 text-sm text-muted-foreground">{post.preview.line}</p>}
                </div>
              ) : (
                <>
                  <div className="aurelle-shimmer aspect-square w-full rounded-md bg-muted motion-reduce:[animation:none]" />
                  <div className="flex flex-col gap-2">
                    <div className="aurelle-shimmer h-3 w-3/4 rounded bg-muted motion-reduce:[animation:none]" />
                    <div className="aurelle-shimmer h-3 w-1/2 rounded bg-muted motion-reduce:[animation:none]" />
                  </div>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
