import { ShieldAlertIcon, ShieldCheckIcon } from "lucide-react";
import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { Pager } from "@/components/app/pager";
import { AcknowledgeButton } from "@/components/security/security-buttons";
import { Posture } from "@/components/security/posture";
import { SignInPolicy } from "@/components/security/sign-in-policy";
import { buttonVariants } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { listQuarantined, listSecurityEvents, SECURITY_PAGE_SIZE, securityPosture, signInPolicy, type SecurityEventKind } from "@/lib/security/queries";
import { getWorkspace } from "@/lib/workspaces/queries";
import { cn } from "cn";

const KINDS: SecurityEventKind[] = [
  "permission_denied",
  "approval_rule_denied",
  "sso_denied",
  "reauth_required",
  "session_ended",
  "member_suspended",
  "idp_revoked",
  "file_blocked",
  "url_blocked",
  "injection_suspected",
  "rate_limited",
];

export default async function SecurityPage({ params, searchParams }: PageProps<"/[workspace]/security">) {
  const workspace = await getWorkspace((await params).workspace);
  const query = await searchParams;
  const t = await getTranslations("security");
  if (workspace.role !== "owner") {
    return (
      <>
        <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground" data-testid="security-owners-only">
          {t("ownersOnly")}
        </p>
      </>
    );
  }

  const kind = KINDS.find((value) => value === query.kind);
  const open = query.open === "1";
  const page = Math.max(1, Math.floor(Number(query.page ?? 1)) || 1);
  const [events, quarantined, policy, format] = await Promise.all([
    listSecurityEvents(workspace.id, { kind, open, page }),
    listQuarantined(workspace.id),
    signInPolicy(workspace.id),
    getFormatter(),
  ]);
  const base = `/${workspace.id}/security`;
  const href = (target: number) => {
    const params = new URLSearchParams();
    if (kind) params.set("kind", kind);
    if (open) params.set("open", "1");
    if (target > 1) params.set("page", String(target));
    const search = params.toString();
    return search ? `${base}?${search}` : base;
  };
  const reason = (code: string) => (t.has(`reasons.${code}` as never) ? t(`reasons.${code}` as "reasons.macros") : code);
  const when = (iso: string) => format.dateTime(new Date(iso), { dateStyle: "medium", timeStyle: "short", timeZone: workspace.timezone });

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
        <p className="max-w-2xl text-sm text-muted-foreground">{t("description")}</p>
      </div>

      <Posture workspace={workspace.id} posture={await securityPosture(workspace.id, quarantined.length)} />

      <section aria-labelledby="policy-title" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="policy-title" className="text-lg font-medium">
            {t("policy.title")}
          </h2>
          <p className="max-w-2xl text-sm text-muted-foreground">{t("policy.description")}</p>
        </div>
        <SignInPolicy workspace={workspace.id} policy={policy} />
      </section>

      <section aria-labelledby="quarantine-title" className="flex flex-col gap-3">
        <h2 id="quarantine-title" className="text-lg font-medium">
          {t("quarantine.title")}
        </h2>
        {quarantined.length === 0 ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <ShieldCheckIcon aria-hidden className="size-4 text-chart-7" />
            {t("quarantine.empty")}
          </p>
        ) : (
          <ul className="flex flex-col divide-y rounded-xl border bg-card" data-testid="quarantine">
            {quarantined.map((source) => (
              <li key={source.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
                <ShieldAlertIcon aria-hidden className="size-4 shrink-0 text-destructive" />
                <span className="min-w-0 flex-1 truncate font-medium">{source.title}</span>
                <span className="text-muted-foreground">
                  {t("quarantine.chunks", { count: source.chunks })}
                  {source.signals.length > 0 && ` · ${source.signals.map((signal) => (t.has(`signals.${signal}` as never) ? t(`signals.${signal}` as "signals.override") : signal)).join(", ")}`}
                </span>
                <Link href={`/${workspace.id}/library/${source.id}`} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  {t("quarantine.review")}
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="events-title" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="flex items-baseline gap-3">
            <h2 id="events-title" className="text-lg font-medium">
              {t("events.title")}
            </h2>
            {/* A download, not a page: a plain link that skips client navigation. */}
            <a href={`${base}/export`} download className="text-sm text-brand-strong underline-offset-4 hover:underline" data-testid="security-export">
              {t("events.export")}
            </a>
          </div>
          <form method="get" className="flex flex-wrap items-end gap-2 text-sm">
            <label className="flex flex-col gap-1">
              <span className="text-xs text-muted-foreground">{t("events.filterKind")}</span>
              <NativeSelect name="kind" defaultValue={kind ?? ""} className="w-56">
                <option value="">{t("events.allKinds")}</option>
                {KINDS.map((value) => (
                  <option key={value} value={value}>
                    {t(`kinds.${value}`)}
                  </option>
                ))}
              </NativeSelect>
            </label>
            <label className="flex h-8 items-center gap-2">
              <input type="checkbox" name="open" value="1" defaultChecked={open} className="accent-primary" />
              {t("events.openOnly")}
            </label>
            <button type="submit" className={buttonVariants({ variant: "outline", size: "sm" })}>
              {t("events.apply")}
            </button>
          </form>
        </div>
        {events.items.length === 0 ? (
          <p className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground" data-testid="security-empty">
            {t("events.empty")}
          </p>
        ) : (
          <div className="overflow-x-auto rounded-xl border bg-card">
            <table className="w-full min-w-[44rem] text-sm" data-testid="security-events">
              <caption className="sr-only">{t("events.title")}</caption>
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th scope="col" className="px-4 py-2.5 font-medium">{t("events.when")}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{t("events.what")}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{t("events.who")}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-medium">{t("events.times")}</th>
                  <th scope="col" className="px-4 py-2.5 font-medium">{t("events.status")}</th>
                </tr>
              </thead>
              <tbody>
                {events.items.map((event) => (
                  <tr key={event.id} className="border-b align-top last:border-0" data-kind={event.kind} data-reason={event.reason}>
                    <td className="px-4 py-3 whitespace-nowrap text-muted-foreground tabular-nums">{when(event.lastSeen)}</td>
                    <td className="px-4 py-3">
                      <span className="flex items-center gap-2 font-medium">
                        <span
                          aria-hidden
                          className={cn("size-2 shrink-0 rounded-full", event.severity === "high" ? "bg-destructive" : event.severity === "medium" ? "bg-chart-4" : "bg-muted-foreground/50")}
                        />
                        {t(`kinds.${event.kind}`)}
                        <span className="sr-only">{`, ${t(`severity.${event.severity}`)}`}</span>
                      </span>
                      <span className="mt-0.5 block text-muted-foreground">
                        {reason(event.reason)}
                        {event.entityType === "source" && event.entityId && event.sourceTitle && (
                          <>
                            {" · "}
                            <Link href={`/${workspace.id}/library/${event.entityId}`} className="underline-offset-4 hover:underline">
                              {event.sourceTitle}
                            </Link>
                          </>
                        )}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {event.actorEmail ?? (event.actorKnown ? t("events.formerMember") : t("events.system"))}
                    </td>
                    <td className="px-4 py-3 text-right tabular-nums">{event.count}</td>
                    <td className="px-4 py-3">
                      {event.acknowledged ? (
                        <span className="text-muted-foreground">{t("events.reviewed")}</span>
                      ) : (
                        <AcknowledgeButton workspace={workspace.id} event={event.id} />
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager
          label={t("events.pagination")}
          page={Math.min(page, events.pageCount)}
          pageCount={events.pageCount}
          pageSize={SECURITY_PAGE_SIZE}
          total={events.total}
          href={href}
          testId="security-showing"
        />
      </section>
    </>
  );
}
