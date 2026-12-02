"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { Channel } from "@/lib/campaigns/model";
import { cancelSchedule, retrySchedule, schedulePost, type PublishActionResult } from "@/lib/publishing/actions";
import type { ScheduleItem } from "@/lib/publishing/queries";
import { utcToZoned } from "@/lib/publishing/zone";
import { reach } from "@/lib/reach";

/** Scheduling a post's approved version, publishing it now, and what became of each. */
export function PublishPanel({
  workspace,
  campaign,
  post,
  channel,
  approved,
  imagesReady,
  accounts,
  schedules,
  canPublish,
  isOwner,
  timeZone,
}: {
  workspace: string;
  campaign: string;
  post: string;
  channel: Channel;
  /** The post has an approved version that is current (approved, scheduled, published or failed). */
  approved: boolean;
  imagesReady: boolean;
  accounts: { id: string; name: string; active: boolean }[];
  schedules: ScheduleItem[];
  canPublish: boolean;
  isOwner: boolean;
  timeZone: string;
}) {
  const t = useTranslations("publishing");
  const channels = useTranslations("campaigns.channels");
  const common = useTranslations("common");
  const format = useFormatter();
  const id = useId();
  const active = accounts.filter((account) => account.active);
  const [account, setAccount] = useState(active[0]?.id ?? "");
  const [at, setAt] = useState(() => utcToZoned(new Date(Date.now() + 3_600_000), timeZone));
  const [aiLabel, setAiLabel] = useState(false);
  const [issues, setIssues] = useState<string[]>([]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const report = (result: PublishActionResult | null, done: string) => {
    if (result?.ok) {
      toast.success(done);
      setIssues([]);
    } else if (result?.issues) setIssues(result.issues);
    else if (result?.error && result.error !== "unexpected") toast.error(t(`errors.${result.error}`));
    else toast.error(common("unexpectedError"));
  };
  const submit = (now: boolean) =>
    startTransition(async () => {
      const result = await reach(() => schedulePost({ workspace, campaign, post, account, at: now ? null : at, aiLabel }));
      report(result, now ? t("done.publishing") : t("done.scheduled"));
    });

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3" data-testid="publish-panel">
      <h2 id={`${id}-title`} className="text-sm font-medium">
        {t("title")}
      </h2>
      {!approved ? (
        <p className="text-sm text-muted-foreground">{t("needsApproval")}</p>
      ) : canPublish ? (
        active.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("noAccount", { channel: channels(channel) })}{" "}
            {isOwner ? (
              <Link href={`/${workspace}/settings/accounts`} className="underline underline-offset-4">
                {t("connectOne")}
              </Link>
            ) : (
              t("askOwner")
            )}
          </p>
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              submit(false);
            }}
            className="flex flex-col gap-3 rounded-lg border p-3"
          >
            {active.length > 1 ? (
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={`${id}-account`}>{t("account")}</Label>
                <NativeSelect id={`${id}-account`} value={account} onChange={(event) => setAccount(event.target.value)}>
                  {active.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.name}
                    </option>
                  ))}
                </NativeSelect>
              </div>
            ) : (
              <p className="text-sm">
                <span className="text-muted-foreground">{t("account")}: </span>
                {active[0]?.name}
              </p>
            )}
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={`${id}-at`}>{t("time", { zone: timeZone })}</Label>
              <Input id={`${id}-at`} type="datetime-local" value={at} onChange={(event) => setAt(event.target.value)} required />
            </div>
            {channel === "instagram" && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" checked={aiLabel} onChange={(event) => setAiLabel(event.target.checked)} className="mt-1 accent-primary" />
                <span>
                  {t("aiLabel")}
                  <span className="block text-xs text-muted-foreground">{t("aiLabelHelp")}</span>
                </span>
              </label>
            )}
            {!imagesReady && <p className="text-sm text-muted-foreground">{t("imagesMissing")}</p>}
            {issues.length > 0 && (
              <div role="alert" className="text-sm text-destructive">
                <p>{t("issues")}</p>
                <ul className="list-disc pl-5">
                  {issues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={pending || !imagesReady}>
                {t("schedule")}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={pending || !imagesReady} onClick={() => submit(true)}>
                {t("publishNow")}
              </Button>
            </div>
          </form>
        )
      ) : null}

      {schedules.length > 0 && (
        <ul className="flex flex-col divide-y rounded-md border text-sm" data-testid="schedules">
          {schedules.map((item) => (
            <li key={item.id} className="flex flex-col gap-1 px-3 py-2" data-status={item.status}>
              <span className="flex flex-wrap items-center gap-x-2">
                <span className="font-medium">{item.accountName || channels(channel)}</span>
                <span className="text-muted-foreground tabular-nums">
                  {format.dateTime(new Date(item.scheduledAt), { dateStyle: "medium", timeStyle: "short", timeZone })}
                </span>
                <span className="text-xs">· {t(`status.${item.status}`)}</span>
              </span>
              {item.permalink && item.status === "published" && (
                <a href={item.permalink} target="_blank" rel="noopener noreferrer" className="self-start text-xs underline underline-offset-4">
                  {t("viewPost")}
                </a>
              )}
              {item.lastError && ["failed", "needs_attention", "scheduled"].includes(item.status) && (
                <p className="text-xs text-muted-foreground">{item.lastError}</p>
              )}
              {item.status === "needs_attention" && <p className="text-xs">{t("needsAttentionHelp", { account: item.accountName })}</p>}
              {canPublish && (
                <span className="flex flex-wrap gap-2">
                  {["failed", "needs_attention"].includes(item.status) && item.current && (
                    confirming === item.id || item.status === "failed" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="xs"
                        disabled={pending}
                        onClick={() =>
                          startTransition(async () => {
                            report(await reach(() => retrySchedule({ workspace, campaign, scheduled: item.id })), t("done.retried"));
                            setConfirming(null);
                          })
                        }
                      >
                        {item.status === "needs_attention" ? t("checkedRetry") : t("retry")}
                      </Button>
                    ) : (
                      <Button type="button" variant="outline" size="xs" onClick={() => setConfirming(item.id)}>
                        {t("retry")}
                      </Button>
                    )
                  )}
                  {["scheduled", "failed", "needs_attention"].includes(item.status) && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      disabled={pending}
                      onClick={() =>
                        startTransition(async () => report(await reach(() => cancelSchedule({ workspace, campaign, scheduled: item.id })), t("done.cancelled")))
                      }
                    >
                      {t("cancel")}
                    </Button>
                  )}
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
