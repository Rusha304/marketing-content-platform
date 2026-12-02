import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { getFormatter, getTranslations } from "next-intl/server";
import { Pager } from "@/components/app/pager";
import { buttonVariants } from "@/components/ui/button";
import { ACTIVITY_PAGE_SIZE, listActivity, type ActivityEntry } from "@/lib/activity/queries";
import { getWorkspace } from "@/lib/workspaces/queries";

const HEADING_ID = "activity-title";

export default async function ActivityPage({ params, searchParams }: PageProps<"/[workspace]/settings/activity">) {
  const workspace = await getWorkspace((await params).workspace);
  const t = await getTranslations("activity");

  const header = (
    <div className="flex flex-col gap-1">
      <h2 id={HEADING_ID} className="text-lg font-semibold">
        {t("title")}
      </h2>
      {workspace.role === "owner" && (
        <p className="text-sm text-muted-foreground">{t("description", { timezone: workspace.timezone })}</p>
      )}
    </div>
  );

  // The log is readable by owners only; for anyone else it would just look empty.
  if (workspace.role !== "owner") {
    return (
      <section aria-labelledby={HEADING_ID} className="flex max-w-3xl flex-col gap-4">
        {header}
        <p className="text-sm text-muted-foreground" data-testid="activity-owners-only">
          {t("ownersOnly")}
        </p>
      </section>
    );
  }

  const requested = Number((await searchParams).page ?? 1);
  const [result, roles, channels, format] = await Promise.all([
    // A failed load shows in place, under the header, with a way to try again.
    listActivity(workspace.id, Number.isFinite(requested) ? requested : 1).catch((error: unknown) => {
      unstable_rethrow(error);
      console.error("Could not load activity:", error instanceof Error ? error.message : error);
      return null;
    }),
    getTranslations("roles"),
    getTranslations("campaigns.channels"),
    getFormatter(),
  ]);
  const base = `/${workspace.id}/settings/activity`;
  const pageHref = (target: number) => (target === 1 ? base : `${base}?page=${target}`);
  const when = (iso: string) =>
    format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone: workspace.timezone });

  const sentence = (entry: ActivityEntry) => {
    const values = {
      actorKind: entry.actor.kind,
      actor: entry.actor.kind === "member" ? entry.actor.email : "",
      email: entry.email ?? "",
      role: entry.role ? roles(entry.role) : "",
      fromRole: entry.fromRole ? roles(entry.fromRole) : "",
      // Korean words the sentence differently when the person is unknown.
      targetKnown: entry.targetEmail ? "yes" : "no",
      target: entry.targetEmail ?? "",
      provider: entry.provider ? channels(entry.provider) : "",
      hasName: entry.accountName ? "yes" : "no",
      name: entry.accountName ?? "",
      at: entry.at && !Number.isNaN(Date.parse(entry.at)) ? when(entry.at) : "",
      reason: entry.reason ?? "none",
      parts:
        entry.brandParts.length > 0
          ? format.list(entry.brandParts.map((part) => t(`brandParts.${part}`)))
          : t("brandParts.other"),
      action: entry.action,
    };
    return entry.sentence ? t(`sentences.${entry.sentence}`, values) : t("sentences.other", values);
  };

  return (
    <section aria-labelledby={HEADING_ID} className="flex max-w-3xl flex-col gap-4">
      {header}

      {!result ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border p-6">
          <p className="text-sm">{t("loadError")}</p>
          <Link
            href={pageHref(requested > 1 ? Math.floor(requested) : 1)}
            className={buttonVariants({ variant: "outline", size: "sm" })}
          >
            {t("retry")}
          </Link>
        </div>
      ) : result.items.length === 0 ? (
        <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed p-6" data-testid="activity-empty">
          <p className="font-medium">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
          <Link
            href={`/${workspace.id}/settings/members`}
            className={buttonVariants({ variant: "outline", size: "sm", className: "mt-2" })}
          >
            {t("emptyAction")}
          </Link>
        </div>
      ) : (
        <ul className="divide-y rounded-lg border" data-testid="activity-list">
          {result.items.map((entry) => (
            <li
              key={entry.id}
              className="flex flex-col gap-0.5 px-3 py-3 text-sm"
              data-testid="activity-entry"
              data-action={entry.action}
            >
              <span className="min-w-0 break-words">{sentence(entry)}</span>
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                <time className="shrink-0 tabular-nums" dateTime={entry.createdAt}>
                  {when(entry.createdAt)}
                </time>
                {entry.post && (
                  <Link
                    href={`/${workspace.id}/campaigns/${entry.post.campaignId}/posts/${entry.post.id}`}
                    className="min-w-0 truncate rounded-sm underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
                    title={entry.post.campaignName ?? undefined}
                    data-testid="activity-post-link"
                  >
                    {entry.post.campaignName
                      ? `${entry.post.campaignName} · ${channels(entry.post.channel)}`
                      : t("openPost")}
                  </Link>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      {result && (
        <Pager
          label={t("pagination")}
          page={result.page}
          pageCount={result.pageCount}
          pageSize={ACTIVITY_PAGE_SIZE}
          total={result.total}
          href={pageHref}
          testId="activity-showing"
        />
      )}
    </section>
  );
}
