"use client";

import { ImageIcon, Loader2Icon } from "lucide-react";
import Link from "next/link";
import { unstable_rethrow, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useRef, useState } from "react";
import { toast } from "sonner";
import { SourceError } from "@/components/library/source-error";
import { Button } from "@/components/ui/button";
import { setBrandLogo } from "@/lib/brand/actions";
import type { BrandLogo } from "@/lib/brand/queries";
import { limits } from "@/lib/config";
import { finishUpload, prepareUpload, retrySource } from "@/lib/library/actions";
import { canRetry } from "@/lib/library/retry";
import { mimeOf, put, sha256, sniffImage } from "@/lib/library/upload-client";

const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp"]);
const MB = 1024 * 1024;

/**
 * The kit's logo. Uploading goes through the library, so the file is checked
 * like any other upload; the logo shows once that check is done.
 */
export function LogoPanel({
  workspace,
  publicKey,
  logo,
  canEdit,
}: {
  workspace: string;
  publicKey: string;
  logo: BrandLogo;
  canEdit: boolean;
}) {
  const t = useTranslations();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const id = useId();
  const mb = limits.upload.imageBytes / MB;

  async function applyLogo(sourceId: string | null) {
    setError(null);
    const result = await setBrandLogo(workspace, sourceId);
    if (result.error) {
      setError(
        result.error === "logoNotImage"
          ? t("brand.errors.logoNotImage")
          : result.error === "notAllowed"
            ? t("brand.errors.notAllowed")
            : t("common.unexpectedError"),
      );
      return;
    }
    toast.success(sourceId ? t("brand.logo.set") : t("brand.logo.removed"));
    router.refresh();
  }

  /** Runs a step with the buttons disabled, turning a lost connection into a message. */
  async function guarded(step: () => Promise<unknown>) {
    setError(null);
    setBusy(true);
    try {
      await step();
    } catch (error) {
      unstable_rethrow(error);
      setError(t("library.fileErrors.network"));
    } finally {
      setBusy(false);
    }
  }

  async function retry(sourceId: string) {
    const form = new FormData();
    form.set("workspace", workspace);
    form.set("source", sourceId);
    const result = await retrySource({}, form);
    if (result.error) return setError(t("common.unexpectedError"));
    router.refresh();
  }

  async function upload(file: File) {
    setError(null);
    const mime = mimeOf(file);
    // Checked from the file's first bytes too, so a renamed PDF is refused
    // here rather than quietly dropped once the server reads it.
    if (!IMAGE_TYPES.has(mime) || (await sniffImage(file)) !== mime) return setError(t("brand.logo.notImage"));
    if (file.size > limits.upload.imageBytes) return setError(t("brand.logo.tooLarge", { mb }));
    setBusy(true);
    try {
      const prepared = await prepareUpload({
        workspace,
        role: "asset_only",
        name: file.name,
        mime,
        size: file.size,
        sha256: await sha256(file),
      });
      if (!prepared.ok) {
        // The same image is already in the library: use that one.
        if ("duplicateOf" in prepared) return await applyLogo(prepared.duplicateOf);
        return setError(t(`library.fileErrors.${prepared.error}`, { seconds: limits.upload.videoSeconds }));
      }
      await put(prepared.uploadUrl, new File([file], file.name, { type: mime }), publicKey);
      const finished = await finishUpload(workspace, prepared.sourceId);
      if (!finished.ok) return setError(t("common.unexpectedError"));
      await applyLogo(prepared.sourceId);
    } catch (error) {
      unstable_rethrow(error);
      setError(t("library.fileErrors.network"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1">
        <h2 id={`${id}-title`} className="text-lg font-semibold">
          {t("brand.logo.title")}
        </h2>
        <p className="text-sm text-muted-foreground">{t("brand.logo.help", { mb })}</p>
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <div
          className="flex h-20 w-40 shrink-0 items-center justify-center rounded-lg border bg-[repeating-conic-gradient(var(--muted)_0%_25%,transparent_0%_50%)] bg-[length:16px_16px] p-2"
          data-testid="logo-box"
          data-state={logo.state}
        >
          {logo.state === "ready" && logo.url ? (
            // Signed, short-lived storage link; next/image would need the host configured.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={logo.url} alt={t("brand.logo.alt")} className="max-h-full max-w-full object-contain" data-testid="logo-image" />
          ) : logo.state === "processing" ? (
            <Loader2Icon aria-hidden className="size-5 animate-spin text-muted-foreground" />
          ) : (
            <ImageIcon aria-hidden className="size-6 text-muted-foreground" />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-1 text-sm" aria-live="polite">
          {logo.state === "none" && <p className="text-muted-foreground">{t("brand.logo.none")}</p>}
          {logo.state === "processing" && <p className="text-muted-foreground">{t("brand.logo.processing")}</p>}
          {logo.state === "waiting" && <p className="text-muted-foreground">{t("brand.logo.waiting")}</p>}
          {logo.state === "failed" && (
            <>
              <p className="text-destructive">{t("brand.logo.failed")}</p>
              <SourceError code={logo.errorCode} params={logo.errorParams} className="text-destructive" />
            </>
          )}
          {logo.name && logo.state !== "none" && (
            <p className="truncate text-muted-foreground" title={logo.name}>
              {logo.name}
            </p>
          )}
        </div>
      </div>

      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
            {busy ? t("common.loading") : logo.state === "none" ? t("brand.logo.upload") : t("brand.logo.replace")}
          </Button>
          <input
            ref={input}
            type="file"
            accept=".png,.jpg,.jpeg,.webp"
            hidden
            data-testid="logo-input"
            onChange={(event) => {
              const file = event.target.files?.[0];
              event.target.value = "";
              if (file) void upload(file);
            }}
          />
          {logo.sourceId &&
            canRetry({
              status: logo.state === "waiting" ? "needs_model" : logo.state,
              kind: "file",
              errorCode: logo.errorCode,
              errorParams: logo.errorParams,
            }) && (
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void guarded(() => retry(logo.sourceId!))}>
              {t("library.retry")}
            </Button>
          )}
          {logo.state !== "none" && (
            <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void guarded(() => applyLogo(null))}>
              {t("brand.logo.remove")}
            </Button>
          )}
          <Link href={`/${workspace}/library/assets?kind=image`} className="text-sm text-muted-foreground underline underline-offset-4">
            {t("brand.logo.fromLibrary")}
          </Link>
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </section>
  );
}
