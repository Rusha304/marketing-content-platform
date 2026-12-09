"use client";

import { BadgeCheckIcon, HourglassIcon, Loader2Icon, PencilIcon, ScanEyeIcon } from "lucide-react";
import Link from "next/link";
import { useFormatter, useTranslations } from "next-intl";
import { startTransition, useActionState, useId, useRef, useState } from "react";
import { toast } from "sonner";
import { CopyText } from "@/components/campaigns/copy-text";
import { CopyEditor } from "@/components/review/copy-editor";
import { ContentTypeBadge } from "@/components/insights/content-type-badge";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { removeStatement, resolveFlag, resolveMissingFact, rewritePost, type PostActionState } from "@/lib/campaigns/actions";
import type { FlagRow, PostRow } from "@/lib/campaigns/queries";
import { composeText, measure } from "@/lib/channels/limits";
import { CHANNEL_IMAGES, CHANNEL_LIMITS } from "@/lib/channels/specs";
import { CHECKLIST_FIELDS, valueKind, type ChecklistField } from "@/lib/facts/placeholders";
import { reach } from "@/lib/reach";

// INR so a Hindi post can be given a price in rupees, MXN for Spanish posts read in Mexico.
const CURRENCIES = ["KRW", "USD", "EUR", "JPY", "GBP", "CNY", "INR", "MXN", "TWD", "HKD", "AUD", "CAD", "SGD"];

/** What the card's link offers, by the post's status; an approved post's says how it goes out. */
const ACTION = {
  draft: "review",
  changes_requested: "review",
  in_review: "review",
  approved: "review",
  scheduled: "scheduled",
  publishing: "publishing",
  published: "published",
  failed: "failed",
} as const satisfies Record<PostRow["status"], string>;

/**
 * Wraps a post action: its outcome shows as a toast, a dropped connection
 * keeps the page, and `done` runs after a success (to move focus, say).
 */
function usePostAction(
  run: (previous: PostActionState, formData: FormData) => Promise<PostActionState>,
  success: (result: PostActionState) => string,
  invalid: string,
  done?: () => void,
) {
  const t = useTranslations("campaigns.post.errors");
  const network = useTranslations("library.fileErrors");
  const common = useTranslations("common");
  return useActionState(async (previous: PostActionState, formData: FormData) => {
    const result = await reach(() => run(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    if (result.ok) {
      toast.success(success(result));
      done?.();
    } else if (result.error === "invalid") toast.error(invalid);
    else if (result.error === "unexpected") toast.error(common("unexpectedError"));
    else if (result.error) toast.error(t(result.error));
    return result;
  }, {});
}

export function PostCard({
  workspace,
  campaign,
  post,
  flags,
  canEdit,
  timeZone,
  defaultCurrency,
  graphic,
  canWriteAgain = false,
  written = false,
  bare = false,
}: {
  workspace: string;
  campaign: string;
  post: PostRow;
  flags: FlagRow[];
  canEdit: boolean;
  timeZone: string;
  defaultCurrency: string;
  /** Whether the campaign's posts can be written again now, so a flag may suggest it. */
  canWriteAgain?: boolean;
  /** The post's graphic, drawn by the design module. */
  graphic?: React.ReactNode;
  /**
   * Written and waiting to be designed (the "Posts written by AI" step): its
   * words with a way to edit them or ask for a change, and no graphic, review
   * or link to the post page yet. Until its checks are done it shows as being
   * checked.
   */
  written?: boolean;
  /** Without its own border, inside a surface that already frames it (the written posts' dialog). */
  bare?: boolean;
}) {
  const t = useTranslations("campaigns");
  const statuses = useTranslations("review.status");
  const types = useTranslations("contentTypes");
  const format = useFormatter();
  const id = useId();
  const card = useRef<HTMLElement>(null);
  const limits = CHANNEL_LIMITS[post.channel];
  const text = composeText(post);
  const length = measure(text, limits.graphemes);
  const bytes = limits.maxBytes !== null ? new TextEncoder().encode(text).length : 0;
  const overBytes = limits.maxBytes !== null && length <= limits.maxLength && bytes > limits.maxBytes;
  const slides = (Array.isArray(post.slides) ? post.slides : []) as { headline?: string; body?: string }[];
  // A missing detail is asked for once for the campaign (MissingDetails); the copy shows where it goes.
  const open = flags.filter((flag) => flag.status === "open" && flag.kind !== "missing_fact");
  const closed = flags.filter((flag) => flag.status === "resolved");
  // Sentences the facts do not back, underlined where they are in the copy.
  const unsure = open
    .filter((flag) => flag.kind === "unverified_claim" && (flag.detail as { kind?: string } | null)?.kind === "statement")
    .map((flag) => flag.field);
  const [editing, setEditing] = useState(false);
  // A written post is shown once its words and sentences are checked and nothing is rewriting it.
  const checking = written && (!post.checked_at || !post.statements_checked_at || post.busy);
  const focusCard = () => requestAnimationFrame(() => card.current?.focus());
  const [, rewrite, rewriting] = usePostAction(rewritePost, () => t("post.rewriteQueued"), t("post.errors.invalid"));
  // Approved and someone here can publish: the next step is publishing, straight to that part of the page.
  const publishable = canEdit && post.status === "approved";
  const page = `/${workspace}/campaigns/${campaign}/posts/${post.id}`;

  return (
    <article
      ref={card}
      tabIndex={-1}
      className={`flex min-w-0 flex-col gap-3 rounded-lg outline-none focus-visible:ring-3 focus-visible:ring-ring ${bare ? "" : "border p-4"}`}
      aria-labelledby={`${id}-title`}
      data-testid="post-card"
      data-channel={post.channel}
      data-language={post.language}
    >
      <header className="flex flex-wrap items-center gap-2">
        <h3 id={`${id}-title`} className="text-sm font-medium">
          {t(`channels.${post.channel}`)}
        </h3>
        <Badge variant="outline">{t(`post.format.${post.format}`)}</Badge>
        <Badge variant={post.status === "approved" ? "secondary" : "outline"} data-testid="post-status">
          {statuses(post.status)}
        </Badge>
        {post.content_type && <ContentTypeBadge type={post.content_type} label={types(`types.${post.content_type}`)} className="text-xs text-muted-foreground" />}
        {written ? null : publishable ? (
          <Link href={`${page}#publishing`} className={buttonVariants({ size: "xs" })} data-testid="post-action">
            {t("post.actions.publish")}
          </Link>
        ) : (
          <Link
            // Past approval, what the link names (the schedule, the live post, what failed) is in the publishing section.
            href={ACTION[post.status] === "review" ? page : `${page}#publishing`}
            className="text-xs font-medium underline-offset-4 hover:underline"
            data-testid="post-action"
          >
            {t(`post.actions.${ACTION[post.status]}`)}
          </Link>
        )}
        {written && checking ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" role="status">
            <Loader2Icon aria-hidden className="size-3.5 motion-safe:animate-spin" />
            {post.busy ? t("post.rewriting") : t("written.checking")}
          </span>
        ) : post.busy ? (
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground" role="status">
            {post.waiting_for_model ? (
              <HourglassIcon aria-hidden className="size-3.5" />
            ) : (
              <Loader2Icon aria-hidden className="size-3.5 motion-safe:animate-spin" />
            )}
            {post.waiting_for_model ? t("post.waiting") : t("post.rewriting")}
          </span>
        ) : (
          !post.checked_at && <span className="text-xs text-muted-foreground">{t("post.checking")}</span>
        )}
        <span
          className={`ml-auto text-xs tabular-nums ${length > limits.maxLength || overBytes ? "text-destructive" : "text-muted-foreground"}`}
          data-testid="post-length"
        >
          {overBytes
            ? t("post.lengthBytes", { length: bytes, max: limits.maxBytes ?? 0 })
            : t("post.length", { length, max: limits.maxLength })}
        </span>
      </header>
      {post.error_code && !post.busy && (
        <p className="text-sm text-destructive" role="alert">
          {t("post.failed")}
        </p>
      )}

      {checking ? (
        <div className="flex flex-col gap-2" data-testid="post-checking" aria-hidden>
          <div className="aurelle-shimmer h-4 w-2/3 rounded bg-muted motion-reduce:[animation:none]" />
          <div className="aurelle-shimmer h-3 w-full rounded bg-muted motion-reduce:[animation:none]" />
          <div className="aurelle-shimmer h-3 w-5/6 rounded bg-muted motion-reduce:[animation:none]" />
          <div className="aurelle-shimmer h-3 w-1/2 rounded bg-muted motion-reduce:[animation:none]" />
        </div>
      ) : editing ? (
        <CopyEditor
          workspace={workspace}
          campaign={campaign}
          post={post.id}
          language={post.language}
          copy={{ headline: post.headline, caption: post.caption, cta: post.cta, link: post.link, hashtags: post.hashtags, slides }}
          onClose={() => {
            setEditing(false);
            focusCard();
          }}
        />
      ) : (
      <div className="flex flex-col gap-2" lang={post.language}>
        <CopyText text={post.headline} className="text-base font-medium" testId="post-headline" unsure={unsure} />
        <CopyText text={post.caption} className="text-sm" testId="post-caption" unsure={unsure} />
        {post.cta && (
          <div className="flex flex-wrap gap-1 text-sm">
            <span className="text-muted-foreground" lang="">
              {t("post.cta")}:
            </span>
            <CopyText text={post.cta} />
          </div>
        )}
        {post.hashtags.length > 0 && (
          <p className="text-sm text-primary">{post.hashtags.map((tag) => `#${tag}`).join(" ")}</p>
        )}
        {post.link && (
          <p className="text-sm [overflow-wrap:anywhere]">
            <span className="text-muted-foreground">{t("post.link")}: </span>
            {post.link}
            {asciiHost(post.link) && (
              // A host in another script can imitate a familiar one; show what it really is.
              <span className="text-muted-foreground"> ({asciiHost(post.link)})</span>
            )}
            {!CHANNEL_IMAGES[post.channel].linkClickable && (
              <span className="block text-xs text-muted-foreground">{t("post.linkNotClickable")}</span>
            )}
          </p>
        )}
        {slides.length > 0 && (
          <ol className="flex flex-col gap-1.5 rounded-md bg-muted/50 p-3 text-sm" aria-label={t("post.slides")}>
            {slides.map((slide, i) => (
              <li key={i}>
                <span className="text-xs text-muted-foreground">{t("post.slide", { number: i + 1 })}</span>
                {slide.headline && <CopyText text={slide.headline} className="font-medium" unsure={unsure} />}
                {slide.body && <CopyText text={slide.body} unsure={unsure} />}
              </li>
            ))}
          </ol>
        )}
      </div>
      )}

      {!written && graphic}

      {!written && <ReviewNote review={post.review} state={post.review_state} altText={post.alt_text} language={post.language} />}

      {!checking && (open.length > 0 || closed.length > 0) && (
        <section aria-label={t("flags.title")} className="flex flex-col gap-2 border-t pt-3">
          <h4 className="text-xs font-medium text-muted-foreground">{t("flags.title")}</h4>
          <ul className="flex flex-col gap-2">
            {open.map((flag) => (
              <FlagItem
                key={flag.id}
                workspace={workspace}
                campaign={campaign}
                flag={flag}
                canEdit={canEdit}
                canWriteAgain={canWriteAgain}
                defaultCurrency={defaultCurrency}
                onDone={focusCard}
              />
            ))}
          </ul>
          {closed.length > 0 && (
            <ul className="flex flex-col gap-1 text-xs text-muted-foreground" data-testid="resolved-flags">
              {closed.map((flag) => (
                <li key={flag.id}>
                  <ResolvedFlag flag={flag} />
                  {flag.resolved_at && ` · ${format.dateTime(new Date(flag.resolved_at), { dateStyle: "medium", timeZone })}`}
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {written && canEdit && !checking && !editing && (
        <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setEditing(true)} data-testid="edit-written">
          <PencilIcon aria-hidden />
          {t("written.edit")}
        </Button>
      )}

      {canEdit && ["draft", "changes_requested"].includes(post.status) && !checking && !editing && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => rewrite(data));
          }}
          className="flex flex-col gap-2 border-t pt-3 sm:flex-row sm:items-end"
        >
          <input type="hidden" name="workspace" value={workspace} />
          <input type="hidden" name="campaign" value={campaign} />
          <input type="hidden" name="post" value={post.id} />
          <div className="flex min-w-0 flex-1 flex-col gap-1.5">
            <Label htmlFor={`${id}-instruction`} className="text-xs">
              {t("post.rewriteLabel")}
            </Label>
            <Input id={`${id}-instruction`} name="instruction" maxLength={300} placeholder={t("post.rewritePlaceholder")} />
          </div>
          <Button type="submit" variant="outline" size="sm" disabled={rewriting || post.busy}>
            {t("post.rewrite")}
          </Button>
        </form>
      )}
    </article>
  );
}

/** The link's host in punycode, when it is written with non-ASCII characters. */
function asciiHost(link: string): string | null {
  try {
    const url = new URL(link);
    return url.hostname.includes("xn--") && !link.includes(url.hostname) ? url.hostname : null;
  } catch {
    return null;
  }
}

function isField(value: string): value is ChecklistField {
  return (CHECKLIST_FIELDS as readonly string[]).includes(value);
}

/** What happened to a closed flag, in words. */
export function ResolvedFlag({ flag }: { flag: FlagRow }) {
  const t = useTranslations("campaigns.flags");
  if (flag.kind === "missing_fact") {
    const name = isField(flag.field) ? t(`fields.${flag.field}`) : flag.field;
    return <>{`${name} · ${flag.resolution_value ? t("resolved", { value: flag.resolution_value }) : t("goneFromPost")}`}</>;
  }
  if (flag.kind === "over_limit") return <>{t("fitsNow")}</>;
  if (flag.kind === "unverified_claim" && flag.resolution_value === "removed") return <>{`“${flag.field}” · ${t("removedNote")}`}</>;
  return <>{`“${flag.field}” · ${t("checked")}`}</>;
}

/**
 * What the AI review made of the post, without its score: that it was checked,
 * one short note when something is worth a look, and the alt text it wrote.
 */
export function ReviewNote({ review, state, altText, language }: { review: unknown; state: string; altText: string | null; language: string }) {
  const t = useTranslations("campaigns.post.review");
  const data = (review ?? {}) as { score?: unknown; summary?: unknown; round?: unknown; by?: unknown; images?: unknown };
  // A review that was never saved (a post from before the pipeline) shows nothing.
  if (typeof data.score !== "number") return null;
  const attention = state === "attention";
  // Said as it happened: a model with the graphic, a model from the words alone, or the offline check.
  const how = data.by === "offline" ? "offline" : data.images === 0 ? "words" : "model";
  return (
    <div
      className={`flex flex-col gap-1.5 rounded-md border p-3 text-sm ${attention ? "border-amber-200 bg-amber-50/60 dark:border-amber-900 dark:bg-amber-950/40" : "bg-muted/40"}`}
      data-testid="ai-review"
      data-state={state}
    >
      <p className="flex items-center gap-1.5 font-medium">
        {attention ? <ScanEyeIcon aria-hidden className="size-4" /> : <BadgeCheckIcon aria-hidden className="size-4 text-primary" />}
        {attention ? t(`attention.${how}`) : t(`passed.${how}`)}
      </p>
      {/* One plain note, and only when something is worth a look: a post that passed needs none. */}
      {attention && typeof data.summary === "string" && data.summary && <p className="text-xs text-muted-foreground">{data.summary}</p>}
      {altText && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">{t("altText")}</summary>
          <p className="mt-1" lang={language}>
            {altText}
          </p>
        </details>
      )}
    </div>
  );
}

export function FlagItem({
  workspace,
  campaign,
  flag,
  canEdit,
  canWriteAgain = false,
  defaultCurrency,
  onDone,
  compact = false,
}: {
  workspace: string;
  campaign: string;
  flag: FlagRow;
  canEdit: boolean;
  /** Whether the campaign's posts can be written again now, which a detail confirmed since may need. */
  canWriteAgain?: boolean;
  defaultCurrency: string;
  /** After a flag is dealt with: where focus should go. */
  onDone?: () => void;
  /** A missing detail as one quiet row (its name, its value, Add), for a list of them. */
  compact?: boolean;
}) {
  const t = useTranslations("campaigns.flags");
  const id = useId();
  const detail = (flag.detail ?? {}) as {
    kind?: string;
    part?: string;
    length?: number;
    max?: number;
    /** Why a missing detail is missing when facts could give it (see lib/campaigns/context.ts). */
    reason?: "awaiting_confirmation" | "confirmed_since";
    facts?: string[];
  };
  const [, supply, supplying] = usePostAction(
    resolveMissingFact,
    (result) => t("updatedCount", { count: result.changed ?? 0 }),
    t("errors.invalid"),
    onDone,
  );
  const [, check, checking] = usePostAction(resolveFlag, () => t("checked"), t("errors.invalid"), onDone);
  const [, remove, removing] = usePostAction(removeStatement, () => t("removed"), t("errors.invalid"), onDone);

  const hidden = (
    <>
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="campaign" value={campaign} />
      <input type="hidden" name="flag" value={flag.id} />
    </>
  );
  const currencies = [defaultCurrency, ...CURRENCIES.filter((currency) => currency !== defaultCurrency)];

  if (flag.kind === "missing_fact" && isField(flag.field)) {
    const kind = valueKind(flag.field);
    const name = t(`fields.${flag.field}`);
    if (compact) {
      // A label on its own line starts with a capital ("End date"); the field names are written for mid-sentence use.
      const label = name.charAt(0).toLocaleUpperCase() + name.slice(1);
      return (
        <li className="flex flex-col gap-1 py-2.5" data-testid="flag" data-kind={flag.kind} data-field={flag.field}>
          {canEdit ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                startTransition(() => supply(data));
              }}
              className="flex flex-wrap items-end gap-2"
            >
              {hidden}
              <input type="hidden" name="field" value={flag.field} />
              {/* Saved as a confirmed fact for this campaign too, as the full form does by default. */}
              {flag.field !== "link" && <input type="hidden" name="save" value="on" />}
              {kind === "amount" ? (
                <>
                  <ValueInput id={`${id}-amount`} label={label} name="amount" type="number" step="any" min="0" />
                  <NativeSelect aria-label={t("values.currency")} name="currency" className="w-24">
                    {currencies.map((currency) => (
                      <option key={currency}>{currency}</option>
                    ))}
                  </NativeSelect>
                </>
              ) : kind === "date" ? (
                <ValueInput id={`${id}-date`} label={label} name="date" type="date" />
              ) : kind === "percent" ? (
                <ValueInput id={`${id}-percent`} label={label} name="percent" type="number" step="any" min="0" max="100" />
              ) : kind === "link" ? (
                <ValueInput id={`${id}-url`} label={label} name="url" type="url" />
              ) : (
                <ValueInput id={`${id}-text`} label={label} name="text" maxLength={300} />
              )}
              <Button type="submit" size="sm" variant="outline" disabled={supplying}>
                {t("add")}
              </Button>
            </form>
          ) : (
            <p className="text-sm">{t("missing", { field: name })}</p>
          )}
          {detail.reason === "awaiting_confirmation" && (
            <p className="text-xs text-muted-foreground" data-testid="flag-awaiting">
              {t("awaiting", { count: detail.facts?.length ?? 1 })}
            </p>
          )}
        </li>
      );
    }
    return (

      <li
        className="flex flex-col gap-2 rounded-md border border-amber-200 bg-amber-50/60 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/40"
        data-testid="flag"
        data-kind={flag.kind}
        data-field={flag.field}
      >
        <p className="font-medium">{t("missing", { field: t(`fields.${flag.field}`) })}</p>
        {detail.reason === "awaiting_confirmation" ? (
          <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground" data-testid="flag-awaiting">
            {t("awaiting", { count: detail.facts?.length ?? 1 })}
            {canEdit ? (
              <Link href={`/${workspace}/facts`} className="font-medium text-foreground underline underline-offset-4">
                {t("reviewFacts")}
              </Link>
            ) : (
              <span>{t("awaitingAsk")}</span>
            )}
          </p>
        ) : detail.reason === "confirmed_since" ? (
          <p className="text-xs text-muted-foreground" data-testid="flag-confirmed-since">
            {canEdit ? (canWriteAgain ? t("confirmedSince") : t("confirmedSinceSupply")) : t("confirmedSinceAsk")}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{canEdit ? t("missingHelp") : t("askEditor")}</p>
        )}
        {canEdit && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              startTransition(() => supply(data));
            }}
            className="flex flex-col gap-2"
          >
            {hidden}
            <input type="hidden" name="field" value={flag.field} />
            <div className="flex flex-wrap items-end gap-2">
              {kind === "amount" ? (
                <>
                  <ValueInput id={`${id}-amount`} label={t("values.amount")} name="amount" type="number" step="any" min="0" />
                  <div className="flex flex-col gap-1">
                    <Label htmlFor={`${id}-currency`} className="text-xs">
                      {t("values.currency")}
                    </Label>
                    <NativeSelect id={`${id}-currency`} name="currency" className="w-24">
                      {currencies.map((currency) => (
                        <option key={currency}>{currency}</option>
                      ))}
                    </NativeSelect>
                  </div>
                </>
              ) : kind === "date" ? (
                <ValueInput id={`${id}-date`} label={t("values.date")} name="date" type="date" />
              ) : kind === "percent" ? (
                <ValueInput id={`${id}-percent`} label={t("values.percent")} name="percent" type="number" step="any" min="0" max="100" />
              ) : kind === "link" ? (
                <ValueInput id={`${id}-url`} label={t("values.link")} name="url" type="url" />
              ) : (
                <ValueInput id={`${id}-text`} label={t("values.text")} name="text" maxLength={300} />
              )}
              <Button type="submit" size="sm" disabled={supplying}>
                {t("supply")}
              </Button>
            </div>
            {flag.field !== "link" && (
              <label className="flex items-center gap-2 text-xs">
                <input type="checkbox" name="save" defaultChecked className="accent-primary" />
                {t("save")}
              </label>
            )}
          </form>
        )}
      </li>
    );
  }

  if (flag.kind === "excluded_detail") {
    return (
      <li
        className="flex flex-col gap-1 rounded-md border border-red-200 bg-red-50/60 p-3 text-sm dark:border-red-900 dark:bg-red-950/40"
        data-testid="flag"
        data-kind={flag.kind}
      >
        <p className="font-medium [overflow-wrap:anywhere]">{t("excluded", { claim: flag.field })}</p>
        {canEdit && <p className="text-xs text-muted-foreground">{t("excludedHelp")}</p>}
      </li>
    );
  }

  if (flag.kind === "review_issue") {
    const review = (flag.detail ?? {}) as { area?: string; instruction?: string };
    return (
      <li
        className="flex flex-col gap-2 rounded-md border border-sky-200 bg-sky-50/60 p-3 text-sm dark:border-sky-900 dark:bg-sky-950/40"
        data-testid="flag"
        data-kind={flag.kind}
      >
        <p className="font-medium [overflow-wrap:anywhere]">{t("reviewIssue", { problem: flag.field })}</p>
        {review.instruction && review.instruction !== flag.field && <p className="text-xs text-muted-foreground">{review.instruction}</p>}
        {canEdit && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const data = new FormData(event.currentTarget);
              startTransition(() => check(data));
            }}
          >
            {hidden}
            <Button type="submit" variant="outline" size="xs" disabled={checking}>
              {t("reviewLooksFine")}
            </Button>
          </form>
        )}
      </li>
    );
  }

  if (flag.kind === "over_limit") {
    const part = detail.part ?? flag.field;
    const message =
      part === "hashtags" || part === "slides" || part === "text"
        ? t(`overLimit.${part}`, { length: detail.length ?? 0, max: detail.max ?? 0 })
        : flag.field;
    return (
      <li
        className="flex flex-col gap-1 rounded-md border border-red-200 bg-red-50/60 p-3 text-sm dark:border-red-900 dark:bg-red-950/40"
        data-testid="flag"
        data-kind={flag.kind}
      >
        <p className="font-medium">{message}</p>
        {canEdit && <p className="text-xs text-muted-foreground">{t("overLimitHelp")}</p>}
      </li>
    );
  }

  // A sentence nothing in the files says: kept as it is, or taken out.
  if (detail.kind === "statement") {
    return (
      <li className="flex flex-col gap-2 rounded-md border bg-muted/40 p-3 text-sm" data-testid="flag" data-kind={flag.kind} data-detail="statement">
        <p className="[overflow-wrap:anywhere]">
          <span className="font-medium">{t("statement")}</span> “{flag.field}”
        </p>
        <p className="text-xs text-muted-foreground">{canEdit ? t("statementHelp") : t("askEditorCheck")}</p>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                startTransition(() => check(data));
              }}
            >
              {hidden}
              <Button type="submit" variant="outline" size="xs" disabled={checking || removing} data-testid="keep-sentence">
                {t("keep")}
              </Button>
            </form>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                const data = new FormData(event.currentTarget);
                startTransition(() => remove(data));
              }}
            >
              {hidden}
              <Button type="submit" variant="outline" size="xs" disabled={checking || removing} data-testid="remove-sentence">
                {t("remove")}
              </Button>
            </form>
          </div>
        )}
      </li>
    );
  }

  return (
    <li
      className="flex flex-col gap-2 rounded-md border border-amber-200 bg-amber-50/60 p-3 text-sm dark:border-amber-900 dark:bg-amber-950/40"
      data-testid="flag"
      data-kind={flag.kind}
    >
      <p className="font-medium [overflow-wrap:anywhere]">{t("unverified", { claim: flag.field })}</p>
      <p className="text-xs text-muted-foreground">{canEdit ? t("unverifiedHelp") : t("askEditorCheck")}</p>
      {canEdit && (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => check(data));
          }}
        >
          {hidden}
          <Button type="submit" variant="outline" size="xs" disabled={checking}>
            {t("markChecked")}
          </Button>
        </form>
      )}
    </li>
  );
}

function ValueInput({ id, label, ...props }: { id: string; label: string } & React.ComponentProps<"input">) {
  return (
    <div className="flex min-w-40 flex-1 flex-col gap-1">
      <Label htmlFor={id} className="text-xs">
        {label}
      </Label>
      <Input id={id} required {...props} />
    </div>
  );
}
