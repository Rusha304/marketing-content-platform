"use client";

import { LogOutIcon, MonitorSmartphoneIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { visibleNav } from "@/components/app/nav";
import { WorkspaceSwitcher } from "@/components/app/workspace-switcher";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarRail,
  useSidebar,
} from "@/components/ui/sidebar";
import { signOut } from "@/lib/auth/actions";
import type { WorkspaceSummary } from "@/lib/workspaces/queries";

/** The app's left-hand navigation: the workspace, its sections, and who is signed in. */
export function AppSidebar({
  current,
  workspaces,
  email,
  toReview = 0,
}: {
  current: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
  email: string;
  /** Posts waiting for this member's approval, shown on the Review item. */
  toReview?: number;
}) {
  const t = useTranslations();
  const pathname = usePathname();
  const { isMobile, setOpenMobile } = useSidebar();
  const base = `/${current.id}`;
  const initials = email.slice(0, 2).toUpperCase();

  return (
    <Sidebar collapsible="icon" variant="inset">
      <SidebarHeader className="gap-3">
        <Link
          href={`${base}/dashboard`}
          className="flex items-center gap-2 rounded-md px-1.5 py-1 font-medium tracking-tight outline-none focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <BrandMark />
          <span className="line-clamp-2 text-sm leading-tight group-data-[collapsible=icon]:sr-only">{t("common.appName")}</span>
        </Link>
        <div className="group-data-[collapsible=icon]:hidden">
          <WorkspaceSwitcher current={current} workspaces={workspaces} />
        </div>
      </SidebarHeader>
      <SidebarContent>
        {visibleNav(current.role).map((group) => (
          <SidebarGroup key={group.key}>
            <SidebarGroupLabel>{t(`nav.groups.${group.key}`)}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {group.items.map((item) => {
                  const href = `${base}/${item.segment}`;
                  const active = pathname === href || pathname.startsWith(`${href}/`);
                  const badge = item.key === "review" && toReview > 0 ? toReview : null;
                  return (
                    <SidebarMenuItem key={item.key}>
                      <SidebarMenuButton
                        isActive={active}
                        tooltip={badge ? t("nav.reviewWaiting", { count: badge }) : t(`nav.${item.key}`)}
                        render={
                          <Link
                            href={href}
                            aria-current={active ? "page" : undefined}
                            onClick={() => {
                              if (isMobile) setOpenMobile(false);
                            }}
                          />
                        }
                      >
                        <item.icon aria-hidden />
                        <span>{t(`nav.${item.key}`)}</span>
                        {badge && <span className="sr-only">{t("nav.reviewWaiting", { count: badge })}</span>}
                      </SidebarMenuButton>
                      {badge && (
                        <SidebarMenuBadge aria-hidden data-testid="review-badge" className="bg-brand-soft text-brand-strong">
                          {badge > 99 ? "99+" : badge}
                        </SidebarMenuBadge>
                      )}
                    </SidebarMenuItem>
                  );
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        ))}
      </SidebarContent>
      <SidebarFooter>
        <div className="flex items-center gap-2 rounded-lg p-1.5 group-data-[collapsible=icon]:p-0">
          <Avatar className="size-7 shrink-0 group-data-[collapsible=icon]:hidden">
            <AvatarFallback className="bg-brand-soft text-xs font-medium text-brand-strong">{initials}</AvatarFallback>
          </Avatar>
          <span className="min-w-0 flex-1 truncate text-xs text-sidebar-foreground/80 group-data-[collapsible=icon]:hidden" title={email} data-testid="account-email">
            {email}
          </span>
          <Link
            href="/account/sessions"
            className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "size-7 group-data-[collapsible=icon]:hidden" })}
            aria-label={t("sessions.link")}
            title={t("sessions.link")}
          >
            <MonitorSmartphoneIcon aria-hidden className="size-3.5" />
          </Link>
          <form action={signOut}>
            <Button type="submit" variant="ghost" size="sm" className="gap-1.5 text-xs group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:p-0">
              <LogOutIcon aria-hidden className="size-3.5" />
              <span className="group-data-[collapsible=icon]:sr-only">{t("auth.signOut")}</span>
            </Button>
          </form>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </Sidebar>
  );
}

/** The product's mark: a speech bubble made of two offset squares in the brand colour. */
export function BrandMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className={className ?? "size-6 shrink-0"}>
      {/* Aurelle: an "A" whose crossbar is a rising arc, on a warm tile. */}
      <rect x="1.5" y="1.5" width="21" height="21" rx="6" className="fill-brand" />
      <path d="M7 18 L12 5.8 L17 18" className="stroke-background" fill="none" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <path d="M8.9 14.2 Q12 12 15.1 14.2" className="stroke-background" fill="none" strokeWidth="1.6" strokeLinecap="round" />
    </svg>
  );
}
