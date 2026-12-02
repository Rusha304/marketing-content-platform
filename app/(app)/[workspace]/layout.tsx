import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { NotificationBell } from "@/components/app/notification-bell";
import { WorkspaceSwitcher } from "@/components/app/workspace-switcher";
import { Button } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";
import { unreadCount } from "@/lib/notifications/queries";
import { getWorkspace, listMyWorkspaces } from "@/lib/workspaces/queries";

export default async function WorkspaceLayout({
  children,
  params,
}: LayoutProps<"/[workspace]">) {
  const { workspace: id } = await params;
  const [workspace, workspaces, t, unread] = await Promise.all([
    getWorkspace(id),
    listMyWorkspaces(),
    getTranslations(),
    unreadCount(id),
  ]);
  const current = { id: workspace.id, name: workspace.name, role: workspace.role };

  return (
    <div className="flex flex-1 flex-col">
      <header className="border-b">
        <div className="mx-auto flex w-full max-w-5xl flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2">
          <WorkspaceSwitcher current={current} workspaces={workspaces} />
          <nav aria-label={t("common.appName")} className="flex items-center gap-1 text-sm">
            <Link className="rounded-md px-2 py-1 hover:bg-muted" href={`/${id}/dashboard`}>
              {t("nav.dashboard")}
            </Link>
            <Link className="rounded-md px-2 py-1 hover:bg-muted" href={`/${id}/library`}>
              {t("nav.library")}
            </Link>
            <Link className="rounded-md px-2 py-1 hover:bg-muted" href={`/${id}/campaigns`}>
              {t("nav.campaigns")}
            </Link>
            <Link className="rounded-md px-2 py-1 hover:bg-muted" href={`/${id}/calendar`}>
              {t("nav.calendar")}
            </Link>
            <Link className="rounded-md px-2 py-1 hover:bg-muted" href={`/${id}/brand`}>
              {t("nav.brand")}
            </Link>
            <Link className="rounded-md px-2 py-1 hover:bg-muted" href={`/${id}/settings`}>
              {t("nav.settings")}
            </Link>
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <NotificationBell workspace={workspace.id} unread={unread} />
            <LanguageSwitcher />
            <span
              className="hidden max-w-40 truncate text-sm text-muted-foreground sm:inline"
              title={workspace.userEmail}
              data-testid="account-email"
            >
              {workspace.userEmail}
            </span>
            <form action={signOut}>
              <Button type="submit" variant="outline" size="sm">
                {t("auth.signOut")}
              </Button>
            </form>
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">{children}</main>
    </div>
  );
}
