"use client";

import { DownloadIcon, ExternalLinkIcon, VideoIcon } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { VideoPreview } from "@/components/library/video-preview";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { setBrandLogoForm, type BrandState } from "@/lib/brand/actions";
import type { AssetItem } from "@/lib/library/assets";
import { updateAssetDescription, type FormResult } from "@/lib/library/actions";
import { reach } from "@/lib/reach";

/** Descriptions longer than this are shortened until someone asks for all of it. */
const LONG_DESCRIPTION = 160;

export function AssetCard({
  workspace,
  asset,
  canEdit,
  canSetLogo,
}: {
  workspace: string;
  asset: AssetItem;
  canEdit: boolean;
  canSetLogo: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const [relinked, setRelinked] = useState(false);
  const [editing, setEditing] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [viewing, setViewing] = useState(false);
  const card = useRef<HTMLLIElement>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const id = useId();
  const name = asset.sourceTitle || asset.sourceUrl || "";

  // Puts keyboard focus back on the card's main control after a control that
  // had it goes away. Done after React has drawn the change, when the button
  // exists again.
  const focusAfter = useRef(false);
  const refocus = () => {
    focusAfter.current = true;
  };
  useEffect(() => {
    if (!editing && focusAfter.current) {
      focusAfter.current = false;
      (editButton.current ?? card.current)?.focus();
    }
  });

  const [, saveAction, saving] = useActionState(async (previous: FormResult, formData: FormData) => {
    const result = await reach(() => updateAssetDescription(previous, formData));
    if (!result) {
      toast.error(t("library.fileErrors.network"));
      return previous;
    }
    if (result.ok) {
      toast.success(t("assets.descriptionSaved"));
      setEditing(false);
      refocus();
    } else if (result.error) {
      toast.error(result.error === "notAllowed" ? t("library.readOnly") : t("common.unexpectedError"));
    }
    return result;
  }, {});
  const [, logoAction, settingLogo] = useActionState(async (previous: BrandState, formData: FormData) => {
    const result = await reach(() => setBrandLogoForm(previous, formData));
    if (!result) {
      toast.error(t("library.fileErrors.network"));
      return previous;
    }
    if (result.ok) {
      toast.success(t("brand.logo.set"));
      refocus();
    } else if (result.error) {
      toast.error(result.error === "notAllowed" ? t("brand.errors.notAllowed") : t("common.unexpectedError"));
    }
    return result;
  }, {});

  const long = (asset.description?.length ?? 0) > LONG_DESCRIPTION;

  const media = asset.previewUrl ? (
    // Signed, short-lived storage links; next/image would need the host configured.
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={asset.previewUrl}
      alt={asset.description ?? t("library.assetAlt", { name })}
      loading="lazy"
      decoding="async"
      className="aspect-video w-full bg-muted object-cover"
      onError={() => {
        // The link is short-lived; one that expired before the image scrolled into view gets fresh ones.
        if (relinked) return;
        setRelinked(true);
        router.refresh();
      }}
    />
  ) : (
    <div className="flex aspect-video w-full flex-col items-center justify-center gap-1 bg-muted text-sm text-muted-foreground">
      <VideoIcon aria-hidden className="size-5" />
      {t(`library.assetKinds.${asset.kind}`)}
    </div>
  );

  return (
    <li
      ref={card}
      tabIndex={-1}
      className="flex min-w-0 flex-col overflow-hidden rounded-lg border outline-none focus-visible:ring-3 focus-visible:ring-ring"
      data-testid="asset-card"
      data-kind={asset.kind}
    >
      {asset.canOpen ? (
        <>
          <button
            type="button"
            onClick={() => setViewing(true)}
            className="block w-full cursor-zoom-in outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
            data-testid="asset-view"
          >
            {media}
            <span className="sr-only">{t("assets.viewLarger")}</span>
          </button>
          <AssetViewer workspace={workspace} asset={asset} name={name} open={viewing} onOpenChange={setViewing} />
        </>
      ) : (
        media
      )}

      <div className="flex flex-1 flex-col gap-2 p-3 text-sm">
        {(asset.isLogo || asset.descriptionEdited) && (
          <div className="flex flex-wrap gap-1">
            {asset.isLogo && <Badge>{t("assets.isLogo")}</Badge>}
            {asset.descriptionEdited && <Badge variant="outline">{t("assets.edited")}</Badge>}
          </div>
        )}

        {editing ? (
          <form
            // Submitted by hand: a form action would reset the form afterwards
            // and lose the text when a save fails.
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              startTransition(() => saveAction(data));
            }}
            className="flex flex-col gap-2"
          >
            <input type="hidden" name="workspace" value={workspace} />
            <input type="hidden" name="asset" value={asset.id} />
            <Label htmlFor={`${id}-description`}>{t("assets.descriptionLabel")}</Label>
            <Textarea
              id={`${id}-description`}
              name="description"
              defaultValue={asset.description ?? ""}
              maxLength={1000}
              rows={3}
              autoFocus
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setEditing(false);
                  refocus();
                }
              }}
            />
            <div className="flex gap-2">
              <Button type="submit" size="sm" disabled={saving}>
                {saving ? t("common.loading") : t("common.save")}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setEditing(false);
                  refocus();
                }}
              >
                {t("common.cancel")}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex flex-col items-start gap-1">
            <p
              id={`${id}-text`}
              className={asset.description ? (long && !expanded ? "line-clamp-4" : "") : "text-muted-foreground"}
              data-testid="asset-description"
            >
              {asset.description ?? t("assets.noDescription")}
            </p>
            {long && (
              <button
                type="button"
                aria-expanded={expanded}
                aria-controls={`${id}-text`}
                onClick={() => setExpanded((open) => !open)}
                className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
              >
                {expanded ? t("assets.showLess") : t("assets.showAll")}
              </button>
            )}
          </div>
        )}

        {asset.sourceId && name && (
          <Link
            href={`/${workspace}/library/${asset.sourceId}`}
            className="truncate text-xs text-muted-foreground underline-offset-4 hover:underline"
            title={name}
          >
            {t("assets.from", { name })}
          </Link>
        )}

        {!editing && (canEdit || (canSetLogo && asset.canBeLogo && !asset.isLogo)) && (
          <div className="mt-auto flex flex-wrap gap-2 pt-1">
            {canEdit && (
              <Button ref={editButton} type="button" size="xs" variant="outline" onClick={() => setEditing(true)}>
                {t("assets.editDescription")}
              </Button>
            )}
            {canSetLogo && asset.canBeLogo && !asset.isLogo && (
              <form action={logoAction}>
                <input type="hidden" name="workspace" value={workspace} />
                <input type="hidden" name="source" value={asset.sourceId ?? ""} />
                <Button type="submit" size="xs" variant="outline" disabled={settingLogo}>
                  {t("assets.useAsLogo")}
                </Button>
              </form>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

/**
 * The picture shown large, or the video playing, with Download and Open in
 * new tab. Everything goes through the asset's /file route, which checks the
 * person and the file again and hands out a fresh ten-minute link; nothing
 * loads until the dialog opens.
 */
function AssetViewer({
  workspace,
  asset,
  name,
  open,
  onOpenChange,
}: {
  workspace: string;
  asset: AssetItem;
  name: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useTranslations();
  const href = `/${workspace}/library/assets/${asset.id}/file`;
  const title = name || t(`library.assetKinds.${asset.kind}`);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-3xl" data-testid="asset-viewer">
        <DialogHeader className="min-w-0 pr-8">
          <DialogTitle className="truncate" title={title}>
            {title}
          </DialogTitle>
          {asset.description && <DialogDescription className="line-clamp-3">{asset.description}</DialogDescription>}
        </DialogHeader>
        {asset.kind === "video" ? (
          <VideoPreview src={href} label={title} className="max-h-[70vh] rounded-md" />
        ) : (
          // A redirect to a short-lived storage link; next/image would need the host configured.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={href}
            alt={asset.description ?? t("library.assetAlt", { name })}
            decoding="async"
            className="max-h-[70vh] w-full rounded-md bg-muted object-contain"
          />
        )}
        <DialogFooter>
          {/* Plain links: the routes answer with a redirect to storage. */}
          {asset.opensInTab && (
            <a href={href} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline" })}>
              <ExternalLinkIcon aria-hidden data-icon="inline-start" />
              {t("library.openInNewTab")}
            </a>
          )}
          <a href={`${href}?download=1`} className={buttonVariants()}>
            <DownloadIcon aria-hidden data-icon="inline-start" />
            {t("library.download")}
          </a>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
