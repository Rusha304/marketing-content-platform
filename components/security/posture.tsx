import { CircleAlertIcon, CircleCheckIcon } from "lucide-react";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import type { Posture as PostureData } from "@/lib/security/queries";

/** The workspace's protection at a glance, each gap with where to close it. */
export async function Posture({ workspace, posture }: { workspace: string; posture: PostureData }) {
  const t = await getTranslations("security.posture");
  const where: Record<PostureData["items"][number]["key"], string> = {
    ssoRequired: "#policy-title",
    reauth: "#policy-title",
    secondOwner: `/${workspace}/settings/members`,
    approvalRules: `/${workspace}/settings/approvals`,
    quarantine: "#quarantine-title",
    highAlerts: `/${workspace}/security?open=1`,
  };
  return (
    <section aria-labelledby="posture-title" className="flex flex-col gap-3" data-testid="security-posture">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="posture-title" className="text-lg font-medium">
          {t("title")}
        </h2>
        <span className="text-sm text-muted-foreground tabular-nums">{t("summary", { passing: posture.passing, total: posture.items.length })}</span>
      </div>
      <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
        {posture.items.map((item) => (
          <li key={item.key} className="flex items-start gap-3 rounded-xl border bg-card p-3" data-item={item.key} data-ok={item.ok}>
            {item.ok ? (
              <CircleCheckIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-chart-7" />
            ) : (
              <CircleAlertIcon aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />
            )}
            <div className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm font-medium">{t(`${item.key}.title`)}</span>
              <span className="text-xs text-muted-foreground">
                {item.ok ? t(`${item.key}.ok`, { count: item.count ?? 0 }) : t(`${item.key}.gap`, { count: item.count ?? 0 })}
              </span>
              {!item.ok && (
                <Link href={where[item.key]} className="text-xs font-medium text-brand-strong underline-offset-4 hover:underline">
                  {t("fix")}
                  <span className="sr-only"> {t(`${item.key}.title`)}</span>
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
