"use client";

import { ChevronLeftIcon, ChevronRightIcon, ImageIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState, type KeyboardEvent } from "react";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useDesignInputs } from "@/components/design/use-design-inputs";
import { useSceneImages } from "@/components/design/use-scene-images";
import { Button, buttonVariants } from "@/components/ui/button";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { composeScene, drawnImages, frameKinds } from "@/lib/design/compose";
import { drawnImageUrls } from "@/lib/design/cutout-key";
import type { DesignLook, DesignPost, PostDesign } from "@/lib/design/queries";
import { clampSlide, slideForKey, stepSlide } from "@/lib/design/slide-step";
import { cn } from "cn";

// Overlaid on the graphic: round, see-through enough to keep the picture in view, 36 px to hit.
// An arrow with nowhere to go fades out, so it never sits over the graphic's words; it stays focusable
// (and shows, faint, while it has keyboard focus), so pressing Next on the last slide keeps focus where it was.
const ARROW =
  "absolute top-1/2 -translate-y-1/2 rounded-full bg-background/80 shadow-sm transition-opacity duration-150 ease-(--ease-out) hover:bg-background dark:bg-background/80 dark:hover:bg-background aria-disabled:pointer-events-none aria-disabled:opacity-0 aria-disabled:focus-visible:opacity-40";

/** A post's graphic as a thumbnail, with the way into the editor; a carousel steps through its slides. */
export function PostGraphic({
  workspace,
  campaign,
  post,
  design,
  photoUrls,
  look,
  canEdit,
}: {
  workspace: string;
  campaign: string;
  post: DesignPost;
  design: PostDesign;
  photoUrls: Record<string, string>;
  look: DesignLook;
  canEdit: boolean;
}) {
  const t = useTranslations("design");
  const channels = useTranslations("campaigns.channels");
  const frames = useTranslations("frames");
  const inputs = useDesignInputs(post, look);
  const ratio = CHANNEL_IMAGES[post.channel as keyof typeof CHANNEL_IMAGES]?.ratios[0] ?? "1:1";
  const slides = frameKinds(design.doc, inputs).length;
  const [chosen, setChosen] = useState(0);
  // Fades only once someone moves, so the first drawing appears as it always has.
  const [moved, setMoved] = useState(false);
  const slide = clampSlide(chosen, slides);
  const scene = useMemo(() => composeScene(design.doc, inputs, slide, ratio), [design.doc, inputs, slide, ratio]);
  const go = (next: number) => {
    setChosen(next);
    setMoved(true);
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    const next = slideForKey(event.key, slide, slides);
    if (next === null) return;
    event.preventDefault();
    go(next);
  };
  // Says what drew the graphic: a layout composed for this post, or one of the templates.
  const drawnWith = design.doc.aiPost && slides === 1
    ? t("aiPostShort")
    : design.doc.layout
    ? t("aiLayoutShort")
    : t(`templates.${slides > 1 ? "carousel" : design.doc.template === "carousel" ? "announcement" : design.doc.template}`);
  // Only the images this graphic shows are needed here: its photo, any generated background and an AI-made post's plates.
  const shown = drawnImages(design.doc, post.copy.assetId).join(" ");
  // A cutout of the photo only when the scene draws one.
  const urls = useMemo(() => drawnImageUrls(photoUrls, shown.split(" "), scene), [shown, photoUrls, scene]);
  const { images, loading } = useSceneImages(urls, look.logoUrl);

  return (
    <div className="flex flex-col gap-2" data-testid="post-graphic">
      <div
        className={cn(
          "relative overflow-hidden rounded-md border",
          slides > 1 && "outline-none focus-visible:ring-3 focus-visible:ring-ring",
          // While the next slide is fitted it is hidden, then it fades in (instant with reduced motion).
          moved &&
            "[&>[data-ready=false]]:opacity-0 [&>[data-ready=true]]:transition-opacity [&>[data-ready=true]]:duration-150 [&>[data-ready=true]]:ease-(--ease-out)",
        )}
        {...(slides > 1
          ? { role: "group", tabIndex: 0, "aria-label": frames("slides"), "aria-keyshortcuts": "ArrowLeft ArrowRight", onKeyDown }
          : {})}
        data-testid="post-graphic-frame"
        data-slide={slide}
      >
        <SceneCanvas
          scene={scene}
          images={images}
          loading={loading}
          label={t("graphicLabel", { channel: channels(post.channel), headline: post.copy.headline })}
        />
        {slides > 1 && (
          <>
            <Button
              variant="outline"
              size="icon-lg"
              className={cn(ARROW, "left-2")}
              aria-label={frames("previousSlide")}
              disabled={slide === 0}
              focusableWhenDisabled
              onClick={() => go(stepSlide(slide, -1, slides))}
            >
              <ChevronLeftIcon aria-hidden />
            </Button>
            <Button
              variant="outline"
              size="icon-lg"
              className={cn(ARROW, "right-2")}
              aria-label={frames("nextSlide")}
              disabled={slide === slides - 1}
              focusableWhenDisabled
              onClick={() => go(stepSlide(slide, 1, slides))}
            >
              <ChevronRightIcon aria-hidden />
            </Button>
            <span
              aria-hidden
              className="pointer-events-none absolute top-2 right-2 rounded-full bg-background/80 px-2 py-0.5 text-xs text-foreground tabular-nums"
              data-testid="slide-counter"
            >
              {slide + 1} / {slides}
            </span>
            <p role="status" className="sr-only">
              {frames("slideStatus", { current: slide + 1, total: slides })}
            </p>
          </>
        )}
      </div>
      <div className="flex items-center gap-2">
        <Link
          href={`/${workspace}/campaigns/${campaign}/posts/${post.id}/design`}
          className={buttonVariants({ variant: "outline", size: "sm" })}
        >
          <ImageIcon aria-hidden />
          {canEdit ? t("editGraphic") : t("viewGraphic")}
        </Link>
        <span className="min-w-0 truncate text-xs text-muted-foreground tabular-nums" data-testid="graphic-layout">
          {slides > 1 ? `${drawnWith} · ${t("slideCount", { count: slides })}` : drawnWith}
        </span>
      </div>
    </div>
  );
}
