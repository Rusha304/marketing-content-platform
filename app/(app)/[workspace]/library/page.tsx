import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { StatusBadge } from "@/components/library/status-badge";
import { Uploader } from "@/components/library/uploader";
import { env } from "@/lib/env";
import { IN_PROGRESS, listSources } from "@/lib/library/queries";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function LibraryPage({ params }: PageProps<"/[workspace]/library">) {
  const workspace = await getWorkspace((await params).workspace);
  const [sources, t, format] = await Promise.all([
    listSources(workspace.id),
    getTranslations("library"),
    getFormatter(),
  ]);
  const canEdit = workspace.role !== "reviewer";

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>

      {canEdit ? (
        <Uploader workspace={workspace.id} publicKey={env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY} />
      ) : (
        <p className="text-sm text-muted-foreground">{t("readOnly")}</p>
      )}

      <AutoRefresh active={sources.some((source) => IN_PROGRESS.has(source.status))} />

      {sources.length === 0 ? (
        <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed p-6">
          <p className="font-medium">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm" data-testid="library-table">
            <thead className="border-b bg-muted/40 text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">{t("columns.name")}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t("columns.usedAs")}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t("columns.status")}</th>
                <th scope="col" className="px-3 py-2 text-right font-medium">{t("columns.facts")}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t("columns.added")}</th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {sources.map((source) => {
                const name = source.title || source.url || "—";
                return (
                  <tr key={source.id} className="align-top" data-testid="source-row" data-name={name}>
                    <td className="max-w-80 px-3 py-2">
                      <Link
                        href={`/${workspace.id}/library/${source.id}`}
                        className="line-clamp-2 font-medium underline-offset-4 hover:underline [overflow-wrap:anywhere]"
                        title={name}
                      >
                        {name}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {t(`kinds.${source.kind}`)}
                        {source.page_count ? ` · ${t("pages", { count: source.page_count })}` : ""}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">{t(`roles.${source.role}`)}</td>
                    <td className="px-3 py-2">
                      <StatusBadge status={source.status} />
                      {source.status === "failed" && source.error && (
                        <p className="mt-1 max-w-64 text-xs text-destructive">{source.error}</p>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{source.factCount}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground tabular-nums">
                      {format.dateTime(new Date(source.created_at), { dateStyle: "medium", timeZone: workspace.timezone })}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
