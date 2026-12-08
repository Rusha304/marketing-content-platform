"use client";

import { ImageIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo } from "react";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useDesignInputs } from "@/components/design/use-design-inputs";
import { useSceneImages } from "@/components/design/use-scene-images";
import { buttonVariants } from "@/components/ui/button";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { composeScene, frameKinds } from "@/lib/design/compose";
import type { DesignLook, DesignPost, PostDesign } from "@/lib/design/queries";

/** A post's graphic as a thumbnail, with the way into the editor. */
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
  const inputs = useDesignInputs(post, look);
  const ratio = CHANNEL_IMAGES[post.channel as keyof typeof CHANNEL_IMAGES]?.ratios[0] ?? "1:1";
  const scene = useMemo(() => composeScene(design.doc, inputs, 0, ratio), [design.doc, inputs, ratio]);
  const slides = frameKinds(design.doc, inputs).length;
  // Says what drew the graphic: a layout composed for this post, or one of the templates.
  const drawnWith = design.doc.layout
    ? t("aiLayoutShort")
    : t(`templates.${slides > 1 ? "carousel" : design.doc.template === "carousel" ? "announcement" : design.doc.template}`);
  // Only the images this graphic shows are needed here: its photo and any generated background.
  const photo = design.doc.photo === undefined ? post.copy.assetId : design.doc.photo;
  const background = design.doc.art?.background ?? null;
  const urls = useMemo(
    () => Object.fromEntries([photo, background].flatMap((id) => (id && photoUrls[id] ? [[id, photoUrls[id]] as const] : []))),
    [photo, background, photoUrls],
  );
  const { images, loading } = useSceneImages(urls, look.logoUrl);

  return (
    <div className="flex flex-col gap-2" data-testid="post-graphic">
      <div className="overflow-hidden rounded-md border">
        <SceneCanvas
          scene={scene}
          images={images}
          loading={loading}
          label={t("graphicLabel", { channel: channels(post.channel), headline: post.copy.headline })}
        />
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
