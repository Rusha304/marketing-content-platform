"use client";

import { ImageIcon, PencilIcon } from "lucide-react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import { useMemo, useState } from "react";
import { CopyEditor, type EditableCopy } from "@/components/review/copy-editor";
import { ChannelFrame } from "@/components/review/channel-frame";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useDesignInputs } from "@/components/design/use-design-inputs";
import { useSceneImages } from "@/components/design/use-scene-images";
import { Button, buttonVariants } from "@/components/ui/button";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { composeScene, frameKinds } from "@/lib/design/compose";
import type { DesignLook, DesignPost, PostDesign } from "@/lib/design/queries";

/** The post as its channel would show it, with the way to edit its copy and graphic. */
export function PostPreview({
  workspace,
  campaign,
  accountName,
  post,
  design,
  photoUrls,
  look,
  copy,
  editable,
  lockedHelp,
}: {
  workspace: string;
  campaign: string;
  accountName: string;
  post: DesignPost;
  design: PostDesign;
  photoUrls: Record<string, string>;
  look: DesignLook;
  copy: EditableCopy;
  /** The copy and graphic can be changed now (an owner or editor, and the post not locked). */
  editable: boolean;
  /** Shown instead of the edit buttons when the post is approved and locked. */
  lockedHelp: string | null;
}) {
  const t = useTranslations("review.copy");
  const channels = useTranslations("campaigns.channels");
  const design_ = useTranslations("design");
  const [editing, setEditing] = useState(false);
  const [slide, setSlide] = useState(0);
  const inputs = useDesignInputs(post, look);
  const slides = frameKinds(design.doc, inputs).length;
  const current = Math.min(slide, slides - 1);
  const ratio = CHANNEL_IMAGES[post.channel].ratios[0] ?? "1:1";
  const scene = useMemo(() => composeScene(design.doc, inputs, current, ratio), [design.doc, inputs, current, ratio]);
  // Every image the graphic draws: its photo and any generated background, as
  // on the campaign page and in the export, so the reviewer approves what goes out.
  const photo = design.doc.photo === undefined ? post.copy.assetId : design.doc.photo;
  const background = design.doc.art?.background ?? null;
  const urls = useMemo(
    () => Object.fromEntries([photo, background].flatMap((id) => (id && photoUrls[id] ? [[id, photoUrls[id]] as const] : []))),
    [photo, background, photoUrls],
  );
  const { images, loading } = useSceneImages(urls, look.logoUrl);

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <ChannelFrame
        channel={post.channel}
        language={post.copy.language}
        accountName={accountName}
        copy={{ headline: copy.headline, caption: copy.caption, cta: copy.cta, link: copy.link, hashtags: copy.hashtags }}
        graphic={
          <SceneCanvas
            scene={scene}
            images={images}
            loading={loading}
            label={design_("graphicLabel", { channel: channels(post.channel), headline: post.copy.headline })}
          />
        }
        slideCount={slides}
        slide={current}
        onSlide={setSlide}
      />
      {editable ? (
        editing ? (
          <CopyEditor workspace={workspace} campaign={campaign} post={post.id} language={post.copy.language} copy={copy} onClose={() => setEditing(false)} />
        ) : (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setEditing(true)}>
              <PencilIcon aria-hidden />
              {t("edit")}
            </Button>
            <Link href={`/${workspace}/campaigns/${campaign}/posts/${post.id}/design`} className={buttonVariants({ variant: "outline", size: "sm" })}>
              <ImageIcon aria-hidden />
              {t("editGraphic")}
            </Link>
          </div>
        )
      ) : (
        lockedHelp && <p className="text-sm text-muted-foreground">{lockedHelp}</p>
      )}
    </div>
  );
}
