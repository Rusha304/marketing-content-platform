import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Pager } from "@/components/app/pager";
import { AssetCard } from "@/components/library/asset-card";
import { LibraryTabs } from "@/components/library/library-tabs";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { limits } from "@/lib/config";
import { listAssets } from "@/lib/library/assets";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function AssetsPage({ params, searchParams }: PageProps<"/[workspace]/library/assets">) {
  const workspace = await getWorkspace((await params).workspace);
  const search = await searchParams;
  const query = typeof search.q === "string" ? search.q.trim().slice(0, 200) : "";
  const kind = search.kind === "image" || search.kind === "video" ? search.kind : null;
  const requested = Number(search.page ?? 1);
  const [{ assets, total, page, pageCount }, t, library] = await Promise.all([
    listAssets(workspace.id, { query, kind, page: Number.isFinite(requested) ? requested : 1 }),
    getTranslations("assets"),
    getTranslations("library"),
  ]);
  const base = `/${workspace.id}/library/assets`;
  const pageHref = (target: number) => {
    const next = new URLSearchParams();
    if (query) next.set("q", query);
    if (kind) next.set("kind", kind);
    if (target > 1) next.set("page", String(target));
    const text = next.toString();
    return text ? `${base}?${text}` : base;
  };
  const filtered = Boolean(query || kind);

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{library("title")}</h1>
        <p className="text-muted-foreground">{library("description")}</p>
      </div>
      <LibraryTabs workspace={workspace.id} current="assets" />
      <p className="text-sm text-muted-foreground">{t("description")}</p>

      <form role="search" method="get" action={base} className="flex flex-wrap items-end gap-3">
        <div className="flex min-w-48 flex-1 flex-col gap-2">
          <Label htmlFor="asset-search">{t("searchLabel")}</Label>
          <Input
            key={query}
            id="asset-search"
            name="q"
            type="search"
            defaultValue={query}
            maxLength={200}
            placeholder={t("searchPlaceholder")}
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="asset-kind">{t("kindLabel")}</Label>
          <NativeSelect key={kind ?? "all"} id="asset-kind" name="kind" defaultValue={kind ?? ""} className="w-32">
            <option value="">{t("kinds.all")}</option>
            <option value="image">{t("kinds.image")}</option>
            <option value="video">{t("kinds.video")}</option>
          </NativeSelect>
        </div>
        <Button type="submit" variant="outline">
          {t("search")}
        </Button>
        {filtered && (
          <Link href={base} className="self-center text-sm text-muted-foreground underline underline-offset-4">
            {t("clear")}
          </Link>
        )}
      </form>

      {assets.length === 0 ? (
        filtered ? (
          <p className="text-sm text-muted-foreground" data-testid="assets-empty">
            {query ? t("noResults", { query }) : t(`noKindResults.${kind ?? "image"}`)}
          </p>
        ) : (
          <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed p-6" data-testid="assets-empty">
            <div className="flex flex-col gap-1">
              <p className="font-medium">{t("emptyTitle")}</p>
              <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
            </div>
            {workspace.role !== "reviewer" && (
              <Link href={`/${workspace.id}/library`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                {t("emptyAction")}
              </Link>
            )}
          </div>
        )
      ) : (
        <ul aria-label={t("grid")} className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {assets.map((asset) => (
            <AssetCard
              key={asset.id}
              workspace={workspace.id}
              asset={asset}
              canEdit={workspace.role !== "reviewer"}
              canSetLogo={workspace.role === "owner"}
            />
          ))}
        </ul>
      )}

      <Pager
        label={library("pagination")}
        page={page}
        pageCount={pageCount}
        pageSize={limits.library.assetPageSize}
        total={total}
        href={pageHref}
        testId="assets-showing"
      />
    </>
  );
}
