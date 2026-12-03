"use client";

import { BellIcon } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { markNotificationsRead } from "@/lib/notifications/actions";
import { reach } from "@/lib/reach";

/** A link to the notifications page with the unread count on the bell. */
export function NotificationBell({ workspace, unread }: { workspace: string; unread: number }) {
  const t = useTranslations("notifications");
  const pathname = usePathname();
  const href = `/${workspace}/notifications`;
  return (
    <Link
      href={href}
      aria-label={t("bellLabel", { count: unread })}
      aria-current={pathname === href ? "page" : undefined}
      className={buttonVariants({ variant: "ghost", size: "icon-sm", className: "relative" })}
      data-testid="notification-bell"
      data-unread={unread}
    >
      <BellIcon aria-hidden />
      {unread > 0 && (
        // The link's name already says the count; this is the picture of it.
        <span
          aria-hidden
          className="absolute -top-1.5 -right-1.5 flex h-[1.125rem] min-w-[1.125rem] items-center justify-center rounded-full bg-primary px-1 text-xs leading-none font-medium text-primary-foreground tabular-nums"
        >
          {unread > 9 ? "9+" : unread}
        </span>
      )}
    </Link>
  );
}

/**
 * Marks every notification in the workspace read. The button goes away once
 * nothing is unread, so focus moves to `focusId` (the page heading).
 */
export function MarkAllRead({ workspace, focusId }: { workspace: string; focusId: string }) {
  const t = useTranslations("notifications");
  const common = useTranslations("common");
  const [pending, startTransition] = useTransition();
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={pending}
      data-testid="mark-all-read"
      onClick={() =>
        startTransition(async () => {
          const result = await reach(() => markNotificationsRead({ workspace, ids: null }));
          if (!result) toast.error(t("errors.network"));
          else if (result.error) toast.error(common("unexpectedError"));
          else requestAnimationFrame(() => document.getElementById(focusId)?.focus());
        })
      }
    >
      {t("markAllRead")}
    </Button>
  );
}
