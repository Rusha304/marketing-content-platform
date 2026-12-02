"use client";

import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { usePageExporter } from "@/components/review/export-images";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import type { Channel } from "@/lib/campaigns/model";
import { cancelSchedule, retrySchedule, schedulePost, type PublishActionResult, type PublishIssue } from "@/lib/publishing/actions";
import type { ScheduleItem } from "@/lib/publishing/queries";
import { utcToZoned, zonedToUtc } from "@/lib/publishing/zone";
import { reach } from "@/lib/reach";

/**
 * Each failure code a run can leave, by the sentence that words it. Codes not
 * listed (a platform's own) show a general sentence and the platform's words.
 */
const FAILURE_SENTENCES = {
  not_approved: "not_approved",
  snapshot: "snapshot",
  images_missing: "images_missing",
  account_inactive: "account_inactive",
  reconnect: "reconnect",
  invalid_post: "invalid_post",
  stopped: "stopped",
  unexpected: "unexpected",
  quota: "quota",
  rate_limited: "rate_limited",
  network: "network",
  timeout: "network",
  server_error: "server_error",
  unavailable: "server_error",
  conflict: "server_error",
  bad_response: "server_error",
  unexpected_response: "server_error",
  session: "temporary",
  blob_expired: "temporary",
  retrying: "temporary",
  waiting: "temporary",
  processing: "processing",
  image_timeout: "processing",
  not_ready: "processing",
  expired: "expired",
  container_expired: "expired",
  media_expired: "expired",
  media_error: "media",
  invalid_media: "media",
  image_type: "media",
  upload_failed: "media",
  container_missing: "media",
  image_too_large: "image_too_large",
  text_too_long: "text_too_long",
} as const;

/** Scheduling a post's approved version, publishing it now, and what became of each. */
export function PublishPanel({
  workspace,
  campaign,
  post,
  channel,
  approved,
  version,
  imagesReady,
  imagesComplete,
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
  /** The approved version, whose images are exported first when they are missing. */
  version: string | null;
  /** The images this channel posts (its first size) are all there. */
  imagesReady: boolean;
  /** Every image of the version is there, the other sizes (for the export pack) too. */
  imagesComplete: boolean;
  accounts: { id: string; name: string; active: boolean }[];
  schedules: ScheduleItem[];
  canPublish: boolean;
  isOwner: boolean;
  timeZone: string;
}) {
  const t = useTranslations("publishing");
  const exporting = useTranslations("review.export");
  const channels = useTranslations("campaigns.channels");
  const common = useTranslations("common");
  const format = useFormatter();
  const id = useId();
  const exporter = usePageExporter();
  // Images just made here count while the page catches up.
  const exported = exporter.progress.state === "done" && exporter.progress.version === version;
  const ready = imagesReady || exported;
  const complete = imagesComplete || exported;
  const heading = useRef<HTMLHeadingElement>(null);

  // Opened from the campaign page's publish link: bring this into view and start keyboard focus here.
  // (The loading screen between pages can swallow the router's own scroll to the hash.)
  useEffect(() => {
    if (window.location.hash !== "#publishing") return;
    heading.current?.scrollIntoView({ block: "start" });
    heading.current?.focus({ preventScroll: true });
  }, []);
  const active = accounts.filter((account) => account.active);
  const [account, setAccount] = useState(active[0]?.id ?? "");
  const [at, setAt] = useState(() => utcToZoned(new Date(Date.now() + 3_600_000), timeZone));
  const [aiLabel, setAiLabel] = useState(false);
  const [issues, setIssues] = useState<PublishIssue[]>([]);
  // A post that may already be live is tried again only once the person says they checked.
  const [checked, setChecked] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const problem = (issue: PublishIssue) =>
    t.has(`problems.${issue.code}`) ? t(`problems.${issue.code}`, issue.params) : t("problems.other");
  /** Why a publish stopped, in the reader's language; the platform's own words, if any, as a detail. */
  const failure = (item: ScheduleItem) => {
    const known = Object.hasOwn(FAILURE_SENTENCES, item.errorCode ?? "")
      ? FAILURE_SENTENCES[item.errorCode as keyof typeof FAILURE_SENTENCES]
      : null;
    return { text: t(`failure.${known ?? "other"}`), detail: known ? null : item.lastError };
  };

  const report = (result: PublishActionResult | null, done: string) => {
    if (result?.ok) {
      toast.success(done);
      setIssues([]);
    } else if (result?.issues) setIssues(result.issues);
    else if (result?.error && result.error !== "unexpected") toast.error(t(`errors.${result.error}`));
    else toast.error(common("unexpectedError"));
  };
  const submit = (now: boolean) => {
    // Only "Publish now" means now; the server checks this too.
    const when = now ? null : zonedToUtc(at, timeZone);
    if (when && when.getTime() <= Date.now()) {
      toast.error(t("errors.inThePast"));
      return;
    }
    startTransition(async () => {
      // Images missing (approved elsewhere, or that export stopped): make them all here first.
      // Only the size this channel posts has to be there; failing on the others doesn't stop it.
      if (!complete && version) {
        const made = await exporter.run(version);
        if (!made && !ready) return;
      }
      const result = await reach(() => schedulePost({ workspace, campaign, post, account, at: now ? null : at, aiLabel }));
      report(result, now ? t("done.publishing") : t("done.scheduled"));
    });
  };

  return (
    // The campaign page links here (#publishing) from an approved post.
    <section id="publishing" aria-labelledby={`${id}-title`} className="flex scroll-mt-6 flex-col gap-3" data-testid="publish-panel">
      <h2 ref={heading} id={`${id}-title`} tabIndex={-1} className="scroll-mt-6 text-sm font-medium outline-none">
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
            {exporter.progress.state === "running" ? (
              <p className="text-sm text-muted-foreground tabular-nums" role="status" data-testid="publish-export-progress">
                {exporting("running", { done: exporter.progress.done, total: exporter.progress.total || "…" })}
              </p>
            ) : exporter.progress.state === "failed" && !complete ? (
              <p className="text-sm text-destructive" role="alert">
                {exporting("failed")}
              </p>
            ) : (
              !complete && <p className="text-sm text-muted-foreground">{t("imagesFirst")}</p>
            )}
            {issues.length > 0 && (
              <div role="alert" className="text-sm text-destructive">
                <p>{t("issues")}</p>
                <ul className="list-disc pl-5">
                  {issues.map((issue, index) => (
                    <li key={`${issue.code}-${index}`}>{problem(issue)}</li>
                  ))}
                </ul>
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              <Button type="submit" size="sm" disabled={pending}>
                {t("schedule")}
              </Button>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => submit(true)}>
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
              {item.errorCode && ["failed", "scheduled"].includes(item.status) && (
                <p className="text-xs text-muted-foreground">
                  {failure(item).text}
                  {/* A post waiting again after a hiccup is retried on its own. */}
                  {item.status === "scheduled" && ` ${t("willRetry")}`}
                  {failure(item).detail && <span className="block">{t("details", { detail: failure(item).detail ?? "" })}</span>}
                </p>
              )}
              {item.status === "needs_attention" && (
                <p className="text-xs">
                  {t("needsAttentionHelp", { account: item.accountName || channels(channel) })}
                  {item.lastError && <span className="block text-muted-foreground">{t("details", { detail: item.lastError })}</span>}
                </p>
              )}
              {canPublish && item.status === "needs_attention" && item.current && (
                <label className="flex items-start gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={checked === item.id}
                    onChange={(event) => setChecked(event.target.checked ? item.id : null)}
                    className="mt-0.5 accent-primary"
                  />
                  <span>{t("checked", { account: item.accountName || channels(channel) })}</span>
                </label>
              )}
              {canPublish && (
                <span className="flex flex-wrap gap-2">
                  {["failed", "needs_attention"].includes(item.status) && item.current && (
                    <Button
                      type="button"
                      variant="outline"
                      size="xs"
                      disabled={pending || (item.status === "needs_attention" && checked !== item.id)}
                      onClick={() =>
                        startTransition(async () => {
                          report(await reach(() => retrySchedule({ workspace, campaign, scheduled: item.id })), t("done.retried"));
                          setChecked(null);
                        })
                      }
                    >
                      {t("retry")}
                    </Button>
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
