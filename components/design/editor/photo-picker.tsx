"use client";

import { useTranslations } from "next-intl";
import { useCallback, useEffect, useId, useRef, useState, useTransition } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { searchPhotos, type PhotoChoice } from "@/lib/design/actions";
import { reach } from "@/lib/reach";

/** Picks an image from the workspace's asset library. */
export function PhotoPicker({
  workspace,
  open,
  onClose,
  onChoose,
  campaign,
}: {
  workspace: string;
  /** The graphic's campaign: its own photos are offered with the business ones. */
  campaign?: string;
  open: boolean;
  onClose: () => void;
  onChoose: (photo: PhotoChoice) => void;
}) {
  const t = useTranslations("design");
  const common = useTranslations("common");
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState("");
  const [result, setResult] = useState<{ photos: PhotoChoice[]; page: number; pageCount: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const element = dialog.current;
    if (!element) return;
    if (open && !element.open) element.showModal();
    if (!open && element.open) element.close();
  }, [open]);

  const load = useCallback(
    (text: string, page: number) =>
      startTransition(async () => {
        const found = await reach(() => searchPhotos({ workspace, campaign, query: text, page }));
        if (!found || "error" in found) {
          setFailed(true);
          return;
        }
        setFailed(false);
        setResult((previous) => ({
          photos: page > 1 && previous ? [...previous.photos, ...found.photos] : found.photos,
          page,
          pageCount: found.pageCount,
        }));
      }),
    [workspace, campaign],
  );

  // The first page loads when the picker first opens.
  useEffect(() => {
    if (open && !result && !pending && !failed) load("", 1);
  }, [open, result, pending, failed, load]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${id}-title`}
      onClose={onClose}
      onCancel={onClose}
      className="m-auto w-[min(40rem,calc(100vw-2rem))] rounded-lg border bg-background p-0 text-foreground shadow-lg backdrop:bg-black/40"
    >
      <div className="flex max-h-[80vh] flex-col gap-3 p-4">
        <h2 id={`${id}-title`} className="text-lg font-medium">
          {t("changePhoto")}
        </h2>
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            load(query, 1);
          }}
          className="flex gap-2"
        >
          <label htmlFor={`${id}-query`} className="sr-only">
            {t("photoSearch")}
          </label>
          <Input
            id={`${id}-query`}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={t("photoSearchPlaceholder")}
            maxLength={200}
          />
          <Button type="submit" variant="outline" disabled={pending}>
            {t("photoSearch")}
          </Button>
        </form>
        <div className="min-h-40 overflow-y-auto" aria-busy={pending}>
          {!result && pending && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3" role="status" aria-label={common("loading")}>
              {Array.from({ length: 6 }, (_, index) => (
                <div key={index} className="aspect-square animate-pulse rounded-md bg-muted motion-reduce:animate-none" />
              ))}
            </div>
          )}
          {result && result.photos.length === 0 && !failed && <p className="text-sm text-muted-foreground">{t("noPhotos")}</p>}
          {result && result.photos.length > 0 && (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3" data-testid="photo-choices">
              {result.photos.map((photo, index) => (
                <li key={photo.id}>
                  <button
                    type="button"
                    onClick={() => onChoose(photo)}
                    className="group flex w-full flex-col gap-1 rounded-md p-1 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring"
                    aria-label={`${t("choosePhoto")}: ${photo.description || t("photoNumber", { number: index + 1 })}`}
                  >
                    {/* Signed, short-lived storage links; next/image would need the host configured. Fetched */}
                    {/* with CORS like the canvas fetches it, so a cached copy serves both. */}
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={photo.url} alt="" crossOrigin="anonymous" className="aspect-square w-full rounded-md bg-muted object-cover" />
                    <span className="line-clamp-2 text-xs text-muted-foreground">{photo.description}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {failed && (
            <div className="flex items-center gap-2 pt-2" role="alert">
              <p className="text-sm text-destructive">{common("unexpectedError")}</p>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => load(query, result ? result.page + 1 : 1)}>
                {t("retry")}
              </Button>
            </div>
          )}
        </div>
        <div className="flex justify-between gap-2">
          {result && result.page < result.pageCount ? (
            <Button type="button" variant="outline" disabled={pending} onClick={() => load(query, result.page + 1)}>
              {t("morePhotos")}
            </Button>
          ) : (
            <span />
          )}
          <Button type="button" variant="ghost" onClick={onClose}>
            {t("cancel")}
          </Button>
        </div>
      </div>
    </dialog>
  );
}
