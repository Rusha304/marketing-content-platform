import { cookies } from "next/headers";
import { AppSidebar } from "@/components/app/app-sidebar";
import { CommandPalette } from "@/components/app/command-palette";
import { LanguageSwitcher } from "@/components/app/language-switcher";
import { NotificationBell } from "@/components/app/notification-bell";
import { SectionCrumb } from "@/components/app/section-crumb";
import { ThemeMenu } from "@/components/app/theme-menu";
import { Separator } from "@/components/ui/separator";
import { SidebarProvider, SidebarTrigger } from "@/components/ui/sidebar";
import { unreadCount } from "@/lib/notifications/queries";
import { awaitingMyApproval } from "@/lib/review/queue";
import { getWorkspace, listMyWorkspaces } from "@/lib/workspaces/queries";

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/[workspace]">) {
  const { workspace: id } = await params;
  const [workspace, workspaces, unread, jar] = await Promise.all([getWorkspace(id), listMyWorkspaces(), unreadCount(id), cookies()]);
  const toReview = await awaitingMyApproval(workspace.id, workspace.role);
  const current = { id: workspace.id, name: workspace.name, role: workspace.role };
  // The sidebar remembers whether it was collapsed.
  const sidebarOpen = jar.get("sidebar_state")?.value !== "false";

  return (
    <SidebarProvider defaultOpen={sidebarOpen}>
      <AppSidebar current={current} workspaces={workspaces} email={workspace.userEmail ?? ""} toReview={toReview} />
      <div className="relative flex min-w-0 flex-1 flex-col bg-background md:m-2 md:ml-0 md:rounded-xl md:border md:shadow-xs">
        <header className="sticky top-0 z-20 flex h-14 shrink-0 items-center gap-2 border-b bg-background px-3 md:rounded-t-xl md:px-4">
          <SidebarTrigger className="-ml-1" />
          <Separator orientation="vertical" className="mr-1 data-[orientation=vertical]:h-4" />
          <SectionCrumb workspace={workspace.id} name={workspace.name} />
          <div className="ml-auto flex items-center gap-1.5">
            <CommandPalette current={current} workspaces={workspaces} />
            <NotificationBell workspace={workspace.id} unread={unread} />
            <ThemeMenu />
            <LanguageSwitcher className="hidden sm:flex" />
          </div>
        </header>
        <main id="main" className="mx-auto flex w-full max-w-7xl flex-1 flex-col gap-6 px-4 py-6 md:px-6 md:py-8">
          {children}
        </main>
      </div>
    </SidebarProvider>
  );
}
