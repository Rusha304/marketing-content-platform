import Link from "next/link";
import { unstable_rethrow } from "next/navigation";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { MarkAllRead } from "@/components/app/notification-bell";
import { Pager } from "@/components/app/pager";
import { buttonVariants } from "@/components/ui/button";
import {
  listNotifications,
  NOTIFICATION_PAGE_SIZE,
  unreadCount,
  type NotificationItem,
  type NotificationPage,
} from "@/lib/notifications/queries";
import { getWorkspace } from "@/lib/workspaces/queries";

const HEADING_ID = "notifications-title";

export default async function NotificationsPage({ params, searchParams }: PageProps<"/[workspace]/notifications">) {
  const workspace = await getWorkspace((await params).workspace);
  const requested = Number((await searchParams).page ?? 1);
  const [result, unread, t, channels, format, locale, security] = await Promise.all([
    // A failed load shows in place, under the header, with a way to try again.
    listNotifications(workspace.id, Number.isFinite(requested) ? requested : 1).catch((error: unknown) => {
      unstable_rethrow(error);
      console.error("Could not load notifications:", error instanceof Error ? error.message : error);
      return null;
    }),
    unreadCount(workspace.id),
    getTranslations("notifications"),
    getTranslations("campaigns.channels"),
    getFormatter(),
    getLocale(),
    getTranslations("security"),
  ]);
  const base = `/${workspace.id}/notifications`;
  const pageHref = (target: number) => (target === 1 ? base : `${base}?page=${target}`);
  const names = new Intl.DisplayNames([locale], { type: "language" });
  const languageName = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };

  const sentence = (item: NotificationItem) => {
    if (item.kind === "account_needs_reconnect") return t("accountNeedsReconnect");
    if (item.kind === "security_alert") return t("securityAlert", { what: item.security ? security(`kinds.${item.security.kind}`) : security("title") });
    if (!item.post) return t("unavailable");
    return t(`sentences.${item.kind}`, {
      actor: item.actorEmail ?? t("someone"),
      // Korean words the sentence differently when the person is unknown.
      known: item.actorEmail ? "yes" : "no",
      channel: channels(item.post.channel),
      language: languageName(item.post.language),
    });
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex min-w-0 flex-col gap-1">
          <h1 id={HEADING_ID} tabIndex={-1} className="rounded-md text-2xl font-medium tracking-tight outline-none focus-visible:ring-3 focus-visible:ring-ring">
            {t("title")}
          </h1>
          <p className="text-muted-foreground">{t("description")}</p>
        </div>
        {result && result.total > 0 && (
          <div className="flex shrink-0 items-center gap-3 text-sm">
            <span className="text-muted-foreground tabular-nums" data-testid="unread-summary">
              {t("unreadSummary", { count: unread })}
            </span>
            {unread > 0 && <MarkAllRead workspace={workspace.id} focusId={HEADING_ID} />}
          </div>
        )}
      </div>

      {!result ? (
        <div role="alert" className="flex flex-col items-start gap-3 rounded-lg border p-6">
          <p className="text-sm">{t("loadError")}</p>
          <Link href={pageHref(requested > 1 ? Math.floor(requested) : 1)} className={buttonVariants({ variant: "outline", size: "sm" })}>
            {t("retry")}
          </Link>
        </div>
      ) : result.items.length === 0 ? (
        <div className="flex flex-col items-start gap-1 rounded-lg border border-dashed p-6" data-testid="notifications-empty">
          <p className="font-medium">{t("emptyTitle")}</p>
          <p className="text-sm text-muted-foreground">{t("emptyBody")}</p>
          <Link
            href={`/${workspace.id}/campaigns`}
            className={buttonVariants({ variant: "outline", size: "sm", className: "mt-2" })}
          >
            {t("emptyAction")}
          </Link>
        </div>
      ) : (
        <NotificationList
          workspace={workspace.id}
          result={result}
          sentence={sentence}
          unreadLabel={t("unread")}
          date={(iso) =>
            format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone: workspace.timezone })
          }
        />
      )}

      {result && (
        <Pager
          label={t("pagination")}
          page={result.page}
          pageCount={result.pageCount}
          pageSize={NOTIFICATION_PAGE_SIZE}
          total={result.total}
          href={pageHref}
          testId="notifications-showing"
        />
      )}
    </>
  );
}

function NotificationList({
  workspace,
  result,
  sentence,
  unreadLabel,
  date,
}: {
  workspace: string;
  result: NotificationPage;
  sentence: (item: NotificationItem) => string;
  unreadLabel: string;
  date: (iso: string) => string;
}) {
  return (
    <ul className="divide-y overflow-hidden rounded-lg border" data-testid="notification-list">
      {result.items.map((item) => {
        const body = (
          <>
            {/* The dot keeps its space on read rows so the text lines up. */}
            <span
              aria-hidden
              className={`mt-1.5 size-2 shrink-0 rounded-full ${item.read ? "bg-transparent" : "bg-primary"}`}
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className={`break-words ${item.read ? "" : "font-medium"}`}>
                {!item.read && <span className="sr-only">{`${unreadLabel}, `}</span>}
                {sentence(item)}
              </span>
              <span className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-xs text-muted-foreground">
                {item.campaign && (
                  <span className="min-w-0 truncate" title={item.campaign.name}>
                    {item.campaign.name}
                  </span>
                )}
                <time className="shrink-0 tabular-nums" dateTime={item.createdAt}>
                  {date(item.createdAt)}
                </time>
              </span>
            </span>
          </>
        );
        const rowClass = "flex gap-3 px-3 py-3 text-sm";
        return (
          <li key={item.id} data-testid="notification" data-kind={item.kind} data-read={item.read}>
            {item.kind === "security_alert" ? (
              <Link
                href={`/${workspace}/security`}
                className={`${rowClass} outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset`}
              >
                {body}
              </Link>
            ) : item.kind === "account_needs_reconnect" ? (
              <Link
                href={`/${workspace}/settings/accounts`}
                className={`${rowClass} outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset`}
              >
                {body}
              </Link>
            ) : item.post && item.campaign ? (
              <Link
                href={`/${workspace}/campaigns/${item.campaign.id}/posts/${item.post.id}`}
                className={`${rowClass} outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset`}
              >
                {body}
              </Link>
            ) : (
              <div className={rowClass}>{body}</div>
            )}
          </li>
        );
      })}
    </ul>
  );
}
