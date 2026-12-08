"use client";

import { LaptopIcon, SmartphoneIcon } from "lucide-react";
import { useFormatter, useTranslations } from "next-intl";
import { useTransition } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { endMySession } from "@/lib/account/actions";
import { describeAgent } from "@/lib/account/agent";
import type { AccountSession } from "@/lib/account/queries";
import { reach } from "@/lib/reach";

/** The account's sessions; any but this one can be ended here. */
export function SessionList({ sessions, now }: { sessions: AccountSession[]; now: string }) {
  return (
    <ul className="flex flex-col divide-y rounded-xl border bg-card" data-testid="sessions">
      {sessions.map((session) => (
        <SessionItem key={session.id} session={session} now={new Date(now)} />
      ))}
    </ul>
  );
}

function SessionItem({ session, now }: { session: AccountSession; now: Date }) {
  const t = useTranslations("sessions");
  const providers = useTranslations("providers");
  const format = useFormatter();
  const [pending, start] = useTransition();
  const agent = describeAgent(session.userAgent);
  const device = t("device", { browser: agent.browser ?? t("unknownBrowser"), os: agent.os ?? t("unknownOs") });
  const mobile = agent.os === "iOS" || agent.os === "Android";
  const Icon = mobile ? SmartphoneIcon : LaptopIcon;
  // dateStyle cannot be combined with timeZoneName, so the parts are named one by one.
  const started = format.dateTime(new Date(session.createdAt), {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

  return (
    <li className="flex items-center gap-3 px-4 py-3" data-testid="session" data-current={session.current}>
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-center gap-2">
          <span className="truncate font-medium">{device}</span>
          {session.current && <Badge variant="secondary">{t("current")}</Badge>}
          {session.provider && (
            <Badge variant="outline">{t(session.demo ? "viaDemo" : "via", { provider: providers(session.provider) })}</Badge>
          )}
          {session.revoked && (
            <Badge variant="outline" className="border-destructive/40 text-destructive">
              {t("revoked")}
            </Badge>
          )}
        </span>
        <span className="text-xs text-muted-foreground tabular-nums">
          {t("started", { date: started })}
          {" · "}
          {t("lastActive", { date: format.relativeTime(new Date(session.lastActiveAt), now) })}
        </span>
      </div>
      {!session.current && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={pending}
          aria-label={t("endLabel", { device, date: started })}
          onClick={() =>
            start(async () => {
              const result = await reach(() => endMySession({ session: session.id }));
              if (result?.ok) toast.success(t("ended"));
              else toast.error(t("endFailed"));
            })
          }
        >
          {t("end")}
        </Button>
      )}
    </li>
  );
}
