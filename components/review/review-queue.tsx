"use client";

import { MessageSquareWarningIcon } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useId, useMemo, useState, useTransition } from "react";
import { toast } from "sonner";
import { SceneCanvas } from "@/components/design/scene-canvas";
import { useDesignInputs } from "@/components/design/use-design-inputs";
import { useSceneImages } from "@/components/design/use-scene-images";
import { ContentTypeBadge } from "@/components/insights/content-type-badge";
import { ExportStatus, usePageExporter } from "@/components/review/export-images";
import { Button, buttonVariants } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import type { ContentType } from "@/lib/analytics/taxonomy";
import { CHANNEL_IMAGES } from "@/lib/channels/specs";
import { composeScene } from "@/lib/design/compose";
import type { DesignLook, DesignPost, PostDesign } from "@/lib/design/queries";
import { reach } from "@/lib/reach";
import { movePost, type ReviewResult } from "@/lib/review/actions";
import { reviewSteps, type MemberRole, type PostStatus } from "@/lib/review/steps";
import { cn } from "cn";

type Tab = "waiting" | "changes" | "approved" | "done";
const TABS: Tab[] = ["waiting", "changes", "approved", "done"];

/** A row as the page hands it over: the server has already worded the dates. */
export interface QueueItem {
  id: string;
  campaignId: string;
  campaignName: string;
  channel: keyof typeof CHANNEL_IMAGES;
  language: string;
  languageName: string;
  contentType: ContentType | null;
  status: PostStatus;
  busy: boolean;
  checked: boolean;
  submittedBy: string | null;
  submitterEmail: string | null;
  when: string;
  submitted: boolean;
  openFlags: number;
  approval: { rules: string[]; roles: MemberRole[]; eligible: boolean };
  graphic: { post: DesignPost; design: PostDesign } | null;
}

/** Status chips: a colour per stage, always with its name. Both themes keep AA contrast. */
const CHIP: Record<PostStatus, string> = {
  draft: "bg-muted text-muted-foreground",
  in_review: "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200",
  changes_requested: "bg-rose-100 text-rose-900 dark:bg-rose-950 dark:text-rose-200",
  approved: "bg-emerald-100 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200",
  scheduled: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  publishing: "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200",
  published: "bg-secondary text-secondary-foreground",
  failed: "bg-red-100 text-red-900 dark:bg-red-950 dark:text-red-200",
};

export function StatusChip({ status }: { status: PostStatus }) {
  const t = useTranslations("review.status");
  return (
    <span className={cn("inline-flex h-5 items-center rounded-full px-2 text-xs font-medium whitespace-nowrap", CHIP[status])} data-testid="queue-status" data-status={status}>
      {t(status)}
    </span>
  );
}

/** The Review page's tabs and rows. Changing tab keeps the page and puts the tab in the address. */
export function ReviewQueue({
  workspace,
  tab,
  counts,
  rows,
  total,
  viewer,
  memberCount,
  images,
  look,
}: {
  workspace: string;
  tab: Tab;
  counts: Record<Tab, number>;
  rows: QueueItem[];
  total: number;
  viewer: { id: string; role: MemberRole };
  memberCount: number;
  images: Record<string, string>;
  look: DesignLook | null;
}) {
  const t = useTranslations("reviewQueue");
  const router = useRouter();
  const pathname = usePathname();
  const exporter = usePageExporter();
  const [shown, setShown] = useState<Tab>(tab);
  const [lastTab, setLastTab] = useState<Tab>(tab);
  const [switching, startSwitch] = useTransition();
  // Back and forward change the tab without a click: follow the address.
  if (lastTab !== tab) {
    setLastTab(tab);
    setShown(tab);
  }
  // Rows a step just moved off this tab, hidden until the refreshed list arrives.
  const [moved, setMoved] = useState<{ from: QueueItem[]; ids: Set<string> }>({ from: rows, ids: new Set() });
  const visible = moved.from === rows ? rows.filter((row) => !moved.ids.has(row.id)) : rows;
  const loading = switching || shown !== tab;
  // The last version approved here, so a failed export can be run again.
  const [lastVersion, setLastVersion] = useState<string | null>(null);

  const choose = (value: Tab) => {
    setShown(value);
    startSwitch(() => router.replace(`${pathname}?tab=${value}`, { scroll: false }));
  };

  return (
    <div className="flex flex-col gap-4">
      <Tabs value={shown} onValueChange={(value) => choose(value as Tab)}>
        {/* Four labels do not fit a phone: the strip scrolls inside itself instead of the page. */}
        <div className="-mx-4 overflow-x-auto px-4 md:mx-0 md:px-0">
          <TabsList aria-label={t("tabsLabel")} className="w-max">
            {TABS.map((key) => (
              <TabsTrigger key={key} value={key} data-testid={`tab-${key}`} className="gap-1.5 px-2.5">
                {t(`tabs.${key}`)}
                <span className="rounded-sm bg-background/60 px-1 text-xs tabular-nums text-muted-foreground" data-testid={`tab-count-${key}`}>
                  {counts[key]}
                </span>
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
        {TABS.map((key) => (
          <TabsContent key={key} value={key} className="pt-2" aria-busy={loading}>
            {loading ? (
              <p className="py-10 text-center text-sm text-muted-foreground" role="status">
                {t("loading")}
              </p>
            ) : visible.length === 0 ? (
              <p className="rounded-lg border border-dashed px-4 py-10 text-center text-sm text-muted-foreground" data-testid="queue-empty">
                {t(viewer.role === "editor" ? `emptyEditor.${key}` : `empty.${key}`)}
              </p>
            ) : (
              <ul className="flex flex-col gap-3" data-testid="queue-list">
                {visible.map((row) => (
                  <QueueRow
                    key={row.id}
                    workspace={workspace}
                    row={row}
                    viewer={viewer}
                    memberCount={memberCount}
                    images={images}
                    look={look}
                    exporting={exporter.progress.state === "running"}
                    onMoved={async (versionId) => {
                      setMoved((current) => ({ from: rows, ids: new Set(current.from === rows ? current.ids : []).add(row.id) }));
                      router.refresh();
                      // Approval locks a version; its images are exported from this browser, as on the post's page.
                      if (versionId) {
                        setLastVersion(versionId);
                        await exporter.run(versionId);
                      }
                    }}
                  />
                ))}
              </ul>
            )}
            {!loading && total > rows.length && (
              <p className="pt-3 text-xs text-muted-foreground">{t("more", { shown: rows.length, total })}</p>
            )}
          </TabsContent>
        ))}
      </Tabs>
      <ExportStatus
        progress={exporter.progress}
        missing={exporter.progress.state === "failed"}
        canRun={lastVersion !== null}
        onRun={() => {
          if (lastVersion) void exporter.run(lastVersion);
        }}
      />
    </div>
  );
}

function QueueRow({
  workspace,
  row,
  viewer,
  memberCount,
  images,
  look,
  exporting,
  onMoved,
}: {
  workspace: string;
  row: QueueItem;
  viewer: { id: string; role: MemberRole };
  memberCount: number;
  images: Record<string, string>;
  look: DesignLook | null;
  exporting: boolean;
  onMoved: (versionId?: string) => Promise<void>;
}) {
  const t = useTranslations("reviewQueue");
  const review = useTranslations("review");
  const common = useTranslations("common");
  const channels = useTranslations("campaigns.channels");
  const types = useTranslations("contentTypes");
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [asking, setAsking] = useState(false);
  const [note, setNote] = useState("");

  const steps = reviewSteps({
    status: row.status,
    viewer,
    submittedBy: row.submittedBy,
    memberCount,
    checked: row.checked,
    busy: row.busy,
    openFlags: row.openFlags,
    approval: row.approval,
  });
  // On this page Take back is for the person who submitted the post; owners can still do it from the post itself.
  const canTakeBack = steps.canTakeBack && row.submittedBy === viewer.id;
  const canApprove = steps.canApprove && row.status === "in_review";
  const href = `/${workspace}/campaigns/${row.campaignId}/posts/${row.id}`;
  const mine = row.submittedBy === viewer.id;
  const person = mine ? t("you") : (row.submitterEmail ?? t("someone"));

  const report = (result: ReviewResult | null, done: string) => {
    if (!result) toast.error(common("unexpectedError"));
    else if (result.ok) toast.success(done);
    else if (result.error === "ruleRequiresOwner") toast.error(review("errors.ruleRequiresOwner", { rule: result.rule ?? "" }));
    else if (result.error && result.error !== "unexpected") toast.error(review(`errors.${result.error}`));
    else toast.error(common("unexpectedError"));
  };

  const move = (to: "approved" | "changes_requested" | "draft") =>
    startTransition(async () => {
      const result = await reach(() =>
        movePost({ workspace, campaign: row.campaignId, post: row.id, to, comment: to === "changes_requested" ? note : undefined }),
      );
      report(result, review(`done.${to}`));
      if (result?.ok) {
        setAsking(false);
        setNote("");
        await onMoved(to === "approved" ? result.versionId : undefined);
      }
    });

  return (
    <li>
      <article
        aria-labelledby={`${id}-title`}
        className="flex gap-3 rounded-lg border bg-card p-3 sm:gap-4"
        data-testid="queue-row"
        data-post={row.id}
        data-status={row.status}
      >
        <div className="w-20 shrink-0 sm:w-28">
          {row.graphic && look ? (
            <Thumbnail post={row.graphic.post} design={row.graphic.design} images={images} look={look} />
          ) : (
            <div className="flex aspect-square items-center justify-center rounded-md border bg-muted p-1 text-center text-[11px] text-muted-foreground">{t("noGraphic")}</div>
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-2">
          <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
            <div className="min-w-0">
              <h3 id={`${id}-title`} className="text-sm font-medium [overflow-wrap:anywhere]">
                <Link href={`/${workspace}/campaigns/${row.campaignId}`} className="hover:underline">
                  {row.campaignName}
                </Link>
              </h3>
              <p className="text-sm text-muted-foreground">
                {channels(row.channel)} · {row.languageName}
              </p>
            </div>
            <StatusChip status={row.status} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {row.contentType && <ContentTypeBadge type={row.contentType} label={types(`types.${row.contentType}`)} className="text-xs" />}
            <span className="[overflow-wrap:anywhere]">{row.submitted ? t("submitted", { person, when: row.when }) : t("updated", { when: row.when })}</span>
            <span className={cn("inline-flex items-center gap-1", row.openFlags > 0 && "text-foreground")} data-testid="queue-flags">
              {row.openFlags > 0 && <MessageSquareWarningIcon aria-hidden className="size-3.5" />}
              {row.openFlags > 0 ? t("openFlags", { count: row.openFlags }) : t("noFlags")}
            </span>
          </div>

          {canApprove && steps.approveBlockedBy && (
            <p className="text-xs" role="status">
              {steps.approveBlockedBy === "openFlags" ? review("blocked.openFlags", { count: row.openFlags }) : review(`blocked.${steps.approveBlockedBy}`)}
            </p>
          )}
          {row.status === "in_review" && steps.reviews && steps.ownSubmission && !row.approval.eligible && (
            <p className="text-xs text-muted-foreground">{review("blocked.ownPost")}</p>
          )}
          {steps.ruleBlocks && (
            <p id={`${id}-rule`} className="text-xs text-muted-foreground">
              {review("approval.reviewerBlocked")}
            </p>
          )}

          {asking ? (
            <form
              onSubmit={(event) => {
                event.preventDefault();
                move("changes_requested");
              }}
              className="flex flex-col gap-2"
            >
              <Label htmlFor={`${id}-note`}>{review("changesNote")}</Label>
              <Textarea id={`${id}-note`} value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={2000} autoFocus />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={pending}>
                  {review("requestChanges")}
                </Button>
                <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(false)}>
                  {review("cancel")}
                </Button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {canApprove && (
                <Button
                  type="button"
                  size="sm"
                  disabled={pending || exporting || steps.approveBlockedBy !== null}
                  aria-describedby={`${id}-title`}
                  onClick={() => move("approved")}
                >
                  {review("approve")}
                </Button>
              )}
              {steps.ruleBlocks && (
                <Button type="button" size="sm" disabled aria-describedby={`${id}-rule`} data-testid="approve-blocked">
                  {review("approve")}
                </Button>
              )}
              {steps.canRequestChanges && (
                <Button type="button" variant="outline" size="sm" disabled={pending} aria-describedby={`${id}-title`} onClick={() => setAsking(true)}>
                  {review("requestChanges")}
                </Button>
              )}
              {canTakeBack && (
                <Button type="button" variant="ghost" size="sm" disabled={pending} aria-describedby={`${id}-title`} onClick={() => move("draft")}>
                  {review("takeBack")}
                </Button>
              )}
              <Link href={href} className={buttonVariants({ variant: "ghost", size: "sm", className: "text-muted-foreground" })} aria-describedby={`${id}-title`}>
                {t("openPost")}
              </Link>
            </div>
          )}
        </div>
      </article>
    </li>
  );
}

/** The post's graphic, small: the first slide in its channel's first size. */
function Thumbnail({ post, design, images, look }: { post: DesignPost; design: PostDesign; images: Record<string, string>; look: DesignLook }) {
  const t = useTranslations("design");
  const channels = useTranslations("campaigns.channels");
  const inputs = useDesignInputs(post, look);
  const ratio = CHANNEL_IMAGES[post.channel]?.ratios[0] ?? "1:1";
  const scene = useMemo(() => composeScene(design.doc, inputs, 0, ratio), [design.doc, inputs, ratio]);
  // Its photo and any generated background, as the post page and the export draw it.
  const photo = design.doc.photo === undefined ? post.copy.assetId : design.doc.photo;
  const background = design.doc.art?.background ?? null;
  const urls = useMemo(
    () => Object.fromEntries([photo, background].flatMap((id) => (id && images[id] ? [[id, images[id]] as const] : []))),
    [photo, background, images],
  );
  const { images: loaded, loading } = useSceneImages(urls, look.logoUrl);
  return (
    <div className="overflow-hidden rounded-md border">
      <SceneCanvas
        scene={scene}
        images={loaded}
        loading={loading}
        testId="queue-thumbnail"
        label={t("graphicLabel", { channel: channels(post.channel), headline: post.copy.headline })}
      />
    </div>
  );
}
