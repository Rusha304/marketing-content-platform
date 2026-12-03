"use client";

import { useTranslations } from "next-intl";
import { useId, useRef, useState, useTransition } from "react";
import { toast } from "sonner";
import { ExportStatus, usePageExporter } from "@/components/review/export-images";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { reach } from "@/lib/reach";
import { movePost, reopenPost, type ReviewResult } from "@/lib/review/actions";

type Status = "draft" | "in_review" | "changes_requested" | "approved" | "scheduled" | "publishing" | "published" | "failed";
type Role = "owner" | "editor" | "reviewer";

/** Where a post is in review, and the steps the viewer may take from there. */
export function ReviewPanel({
  workspace,
  campaign,
  post,
  viewer,
  memberCount,
  openFlags,
  submitterEmail,
  approvedVersion,
  imagesNeeded,
  approval,
}: {
  workspace: string;
  campaign: string;
  post: { id: string; status: Status; busy: boolean; checked: boolean; submittedBy: string | null };
  viewer: { id: string; role: Role };
  memberCount: number;
  openFlags: number;
  submitterEmail: string | null;
  /** The version publishing would use, with how many of its images exist. */
  approvedVersion: { id: string; version: number; rendered: number } | null;
  imagesNeeded: number;
  /** Which approval rules apply, who may approve, and whether the viewer can now. */
  approval: { rules: string[]; roles: Role[]; eligible: boolean };
}) {
  const t = useTranslations("review");
  const common = useTranslations("common");
  const id = useId();
  const [pending, startTransition] = useTransition();
  const [asking, setAsking] = useState<"changes" | "reopen" | null>(null);
  const [note, setNote] = useState("");
  const firstButton = useRef<HTMLButtonElement>(null);
  const exporter = usePageExporter();

  const solo = memberCount === 1;
  const editsCopy = viewer.role === "owner" || viewer.role === "editor";
  const reviews = viewer.role === "owner" || viewer.role === "reviewer";
  const ownSubmission = !solo && post.submittedBy === viewer.id;
  const canSubmit = editsCopy && !solo && (post.status === "draft" || post.status === "changes_requested");
  const canApprove = solo
    ? viewer.role === "owner" && ["draft", "in_review", "changes_requested"].includes(post.status)
    : post.status === "in_review" && approval.eligible;
  // A reviewer an approval rule keeps out: the button stays, disabled, with the reason.
  const ruleBlocks = !solo && viewer.role === "reviewer" && post.status === "in_review" && !approval.roles.includes("reviewer");
  const ownersOnly = !approval.roles.includes("reviewer");
  const canRequestChanges = !solo && reviews && post.status === "in_review";
  const canTakeBack = !solo && editsCopy && post.status === "in_review";
  const canReopen = editsCopy && ["approved", "scheduled", "failed"].includes(post.status);
  const approveBlockedBy = !post.checked ? "notChecked" : post.busy ? "busy" : openFlags > 0 ? "openFlags" : null;

  const report = (result: ReviewResult | null, done: string) => {
    if (!result) toast.error(common("unexpectedError"));
    else if (result.ok) toast.success(done);
    else if (result.error === "ruleRequiresOwner") toast.error(t("errors.ruleRequiresOwner", { rule: result.rule ?? "" }));
    else if (result.error && result.error !== "unexpected") toast.error(t(`errors.${result.error}`));
    else toast.error(common("unexpectedError"));
  };

  const move = (to: "in_review" | "approved" | "changes_requested" | "draft") =>
    startTransition(async () => {
      const result = await reach(() =>
        movePost({ workspace, campaign, post: post.id, to, comment: to === "changes_requested" ? note : undefined }),
      );
      report(result, t(`done.${to}`));
      if (result?.ok) {
        setAsking(null);
        setNote("");
        // Approval locks a version; its images are exported from this browser now.
        if (to === "approved" && result.versionId) await exporter.run(result.versionId);
      }
    });

  const reopen = () =>
    startTransition(async () => {
      const result = await reach(() => reopenPost({ workspace, campaign, post: post.id }));
      report(result, t("done.reopened"));
      if (result?.ok) setAsking(null);
    });

  return (
    <section aria-labelledby={`${id}-status`} className="flex flex-col gap-3 rounded-lg border p-4" data-testid="review-panel" data-status={post.status}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 id={`${id}-status`} className="text-sm font-medium">
          {t(`status.${post.status}`)}
        </h2>
        {approvedVersion && (
          <Badge variant="outline" className="tabular-nums">
            {t("versions.item", { version: approvedVersion.version })}
          </Badge>
        )}
      </div>
      <p className="text-sm text-muted-foreground">
        {t(`statusHelp.${post.status}`, { person: submitterEmail ?? t("comments.someone"), version: approvedVersion?.version ?? 0 })}
      </p>

      {canApprove && approveBlockedBy && (
        <p className="text-sm" role="status">
          {approveBlockedBy === "openFlags" ? t("blocked.openFlags", { count: openFlags }) : t(`blocked.${approveBlockedBy}`)}
        </p>
      )}
      {!solo && post.status === "in_review" && approval.rules.length > 0 && (
        <p className="text-sm" data-testid="approval-rule">
          {t(ownersOnly ? "approval.ownersOnly" : "approval.ownersOrReviewers", { rules: approval.rules.join(", ") })}
        </p>
      )}
      {!solo && reviews && post.status === "in_review" && ownSubmission && !approval.eligible && (
        <p className="text-sm text-muted-foreground">{t("blocked.ownPost")}</p>
      )}
      {ruleBlocks && (
        <p id={`${id}-rule`} className="text-sm text-muted-foreground">
          {t("approval.reviewerBlocked")}
        </p>
      )}
      {/* With a rule reserving the post for owners, the rule's own line above says who approves. */}
      {!solo && viewer.role === "editor" && post.status === "in_review" && !ownersOnly && (
        <p className="text-sm text-muted-foreground">{t("blocked.reviewersApprove")}</p>
      )}

      {asking === "changes" ? (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            move("changes_requested");
          }}
          className="flex flex-col gap-2"
        >
          <Label htmlFor={`${id}-note`}>{t("changesNote")}</Label>
          <Textarea id={`${id}-note`} value={note} onChange={(event) => setNote(event.target.value)} rows={3} maxLength={2000} autoFocus />
          <div className="flex gap-2">
            <Button type="submit" size="sm" disabled={pending}>
              {t("requestChanges")}
            </Button>
            <Button type="button" variant="ghost" size="sm" onClick={() => setAsking(null)}>
              {t("cancel")}
            </Button>
          </div>
        </form>
      ) : asking === "reopen" ? (
        <div className="flex flex-col gap-2" role="alertdialog" aria-labelledby={`${id}-reopen`}>
          <p id={`${id}-reopen`} className="text-sm">
            {t("reopenConfirm")}
          </p>
          <div className="flex gap-2">
            <Button type="button" size="sm" disabled={pending} onClick={reopen} autoFocus>
              {t("reopenYes")}
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => {
                setAsking(null);
                requestAnimationFrame(() => firstButton.current?.focus());
              }}
            >
              {t("cancel")}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {canSubmit && (
            <Button ref={firstButton} type="button" size="sm" disabled={pending || !post.checked || post.busy} onClick={() => move("in_review")}>
              {t("submit")}
            </Button>
          )}
          {canApprove && (
            <Button ref={canSubmit ? undefined : firstButton} type="button" size="sm" disabled={pending || approveBlockedBy !== null} onClick={() => move("approved")}>
              {t("approve")}
            </Button>
          )}
          {ruleBlocks && (
            <Button type="button" size="sm" disabled aria-describedby={`${id}-rule`} data-testid="approve-blocked">
              {t("approve")}
            </Button>
          )}
          {canRequestChanges && (
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => setAsking("changes")}>
              {t("requestChanges")}
            </Button>
          )}
          {canTakeBack && (
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => move("draft")}>
              {t("takeBack")}
            </Button>
          )}
          {canReopen && (
            <Button ref={firstButton} type="button" variant="outline" size="sm" disabled={pending} onClick={() => setAsking("reopen")}>
              {t("reopen")}
            </Button>
          )}
        </div>
      )}

      {approvedVersion && ["approved", "scheduled", "publishing", "published", "failed"].includes(post.status) && (
        <ExportStatus
          progress={exporter.progress}
          missing={approvedVersion.rendered < imagesNeeded}
          canRun
          onRun={() => exporter.run(approvedVersion.id)}
        />
      )}
    </section>
  );
}
