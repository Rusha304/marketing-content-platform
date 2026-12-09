import { ArrowLeftIcon, DownloadIcon, ExternalLinkIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { FactTable } from "@/components/library/fact-table";
import { FilePreview } from "@/components/library/file-preview";
import { SourceError } from "@/components/library/source-error";
import { DeleteButton, RetryButton, SuggestedRole } from "@/components/library/source-actions";
import { StatusBadge } from "@/components/library/status-badge";
import { SourceSecurity } from "@/components/security/source-security";
import { buttonVariants } from "@/components/ui/button";
import { isSlides, opensInTab, previewKind } from "@/lib/library/preview";
import { IN_PROGRESS, canOpenFile, getSource, sourceFileLink, sourceText } from "@/lib/library/queries";
import { canRetry } from "@/lib/library/retry";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function SourcePage({ params }: PageProps<"/[workspace]/library/[source]">) {
  const { workspace: workspaceId, source: sourceId } = await params;
  const workspace = await getWorkspace(workspaceId);
  const [{ source, facts, assets, quarantined }, t] = await Promise.all([getSource(workspace.id, sourceId), getTranslations()]);
  const canEdit = workspace.role !== "reviewer";
  const name = source.title || source.url || "—";
  const openable = canOpenFile(source);
  // Addressed by the source id alone, so a campaign's files open this same page.
  const fileHref = `/${workspace.id}/library/${source.id}/file`;
  const preview = openable ? previewKind(source.mime) : "none";
  const [text, frameSrc] = await Promise.all([
    preview === "text" ? sourceText(workspace.id, source.id) : null,
    preview === "pdf" ? sourceFileLink(workspace.id, source.id) : null,
  ]);

  return (
    <>
      <Link
        href={`/${workspace.id}/library`}
        className="inline-flex items-center gap-1 self-start text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeftIcon aria-hidden className="size-4" />
        {t("library.backToLibrary")}
      </Link>

      <AutoRefresh active={IN_PROGRESS.has(source.status)} />

      <header className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start gap-3">
          <h1 className="min-w-0 flex-1 text-2xl font-medium tracking-tight [overflow-wrap:anywhere]">{name}</h1>
          <StatusBadge status={source.status} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t(`library.kinds.${source.kind}`)} · {t(`library.roles.${source.role}`)}
          {source.page_count ? ` · ${t("library.pages", { count: source.page_count })}` : ""}
        </p>
        {source.url && (
          <a href={source.url} className="text-sm underline underline-offset-4 [overflow-wrap:anywhere]" rel="noreferrer noopener" target="_blank">
            {source.url}
          </a>
        )}
        {source.status === "failed" && (
          <SourceError code={source.error_code} params={source.error_params} className="text-sm text-destructive" />
        )}
        {source.status === "needs_model" && <p className="text-sm text-muted-foreground">{t("library.statusHelp.needs_model")}</p>}
        {(canEdit || openable) && (
          <div className="flex flex-wrap gap-2">
            {/* Plain links, not next/link: prefetching them would mint storage links nobody asked for. */}
            {openable && opensInTab(source.mime) && (
              <a href={fileHref} target="_blank" rel="noopener noreferrer" className={buttonVariants({ variant: "outline", size: "sm" })}>
                <ExternalLinkIcon aria-hidden data-icon="inline-start" />
                {t("library.openInNewTab")}
              </a>
            )}
            {openable && (
              <a href={`${fileHref}?download=1`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                <DownloadIcon aria-hidden data-icon="inline-start" />
                {t("library.download")}
              </a>
            )}
            {canEdit &&
              canRetry({ status: source.status, kind: source.kind, errorCode: source.error_code, errorParams: source.error_params }) && (
                <RetryButton workspace={workspace.id} source={source.id} />
              )}
            {canEdit && <DeleteButton workspace={workspace.id} source={source.id} name={name} />}
          </div>
        )}
      </header>

      {source.suggested_role && source.suggested_role !== source.role && source.status === "ready" && (
        <SuggestedRole workspace={workspace.id} source={source.id} role={source.suggested_role} canEdit={canEdit} />
      )}

      <SourceSecurity workspace={workspace.id} source={source.id} security={source.security} held={quarantined} isOwner={workspace.role === "owner"} />

      <FilePreview
        key={source.id}
        href={fileHref}
        frameSrc={frameSrc}
        kind={preview}
        name={name}
        slides={isSlides(source.mime)}
        text={text}
      />

      {source.summary && (
        <section className="flex flex-col gap-1">
          <h2 className="text-sm font-medium">{t("library.summary")}</h2>
          <p className="text-sm text-muted-foreground">{source.summary}</p>
        </section>
      )}

      {source.role === "fact_source" && (
        <section className="flex flex-col gap-3" aria-labelledby="facts-title">
          <div className="flex flex-col gap-1">
            <h2 id="facts-title" className="text-lg font-medium">{t("facts.title")}</h2>
            <p className="text-sm text-muted-foreground">{t("facts.description")}</p>
          </div>
          {facts.length > 0 ? (
            <FactTable workspace={workspace.id} facts={facts} canEdit={canEdit} />
          ) : (
            <p className="text-sm text-muted-foreground">
              {IN_PROGRESS.has(source.status) ? t("facts.pendingEmpty") : t("facts.empty")}
            </p>
          )}
        </section>
      )}

      <section className="flex flex-col gap-3" aria-labelledby="assets-title">
        <h2 id="assets-title" className="text-lg font-medium">{t("library.assetsTitle")}</h2>
        {assets.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("library.noAssets")}</p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4" data-testid="asset-list">
            {assets.map((asset) => (
              <li key={asset.id} className="flex flex-col gap-1 rounded-lg border p-2 text-xs">
                {asset.previewUrl ? (
                  // Signed, short-lived storage links; next/image would need the host configured.
                  // eslint-disable-next-line @next/next/no-img-element
                  <img
                    src={asset.previewUrl}
                    alt={asset.description ?? t("library.assetAlt", { name })}
                    className="aspect-video w-full rounded-md bg-muted object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex aspect-video items-center justify-center rounded-md bg-muted text-muted-foreground">
                    {t(`library.assetKinds.${asset.kind}`)}
                  </div>
                )}
                {asset.description && <span className="line-clamp-2 text-muted-foreground">{asset.description}</span>}
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
