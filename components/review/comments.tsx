"use client";

import { useFormatter, useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { reach } from "@/lib/reach";
import { addComment, resolveComment } from "@/lib/review/actions";
import type { ReviewComment } from "@/lib/review/queries";
import { cn } from "cn";

/** The review thread for one post: any member comments; the author or an owner or editor resolves. */
export function Comments({
  workspace,
  campaign,
  post,
  comments,
  viewer,
  timeZone,
}: {
  workspace: string;
  campaign: string;
  post: string;
  comments: ReviewComment[];
  viewer: { id: string; role: "owner" | "editor" | "reviewer" };
  timeZone: string;
}) {
  const t = useTranslations("review.comments");
  const errors = useTranslations("review.errors");
  const common = useTranslations("common");
  const format = useFormatter();
  const id = useId();
  const [body, setBody] = useState("");
  const [pending, startTransition] = useTransition();

  const send = () =>
    startTransition(async () => {
      const result = await reach(() => addComment({ workspace, campaign, post, body }));
      if (result?.ok) {
        setBody("");
        toast.success(t("posted"));
      } else if (result?.error === "invalid" && result.field === "body") {
        const field = t("field");
        toast.error(
          result.problem === "tooLong"
            ? errors("tooLong", { field, count: result.length ?? 0, max: result.max ?? 0 })
            : result.problem === "required"
              ? errors("required", { field })
              : errors("fieldInvalid", { field }),
        );
      } else toast.error(common("unexpectedError"));
    });

  const toggle = (comment: ReviewComment) =>
    startTransition(async () => {
      const result = await reach(() => resolveComment({ workspace, campaign, post, comment: comment.id, done: !comment.resolved }));
      if (!result?.ok) toast.error(common("unexpectedError"));
    });

  return (
    <section aria-labelledby={`${id}-title`} className="flex flex-col gap-3">
      <h2 id={`${id}-title`} className="text-sm font-medium">
        {t("title")}
      </h2>
      {comments.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ol className="flex flex-col gap-3" data-testid="comments">
          {comments.map((comment) => {
            const mayResolve = comment.authorId === viewer.id || viewer.role !== "reviewer";
            return (
              <li key={comment.id} className={cn("flex flex-col gap-1 rounded-md border p-3 text-sm", comment.resolved && "bg-muted/40")}>
                <p className="text-xs text-muted-foreground">
                  {t("byline", {
                    person: comment.authorEmail ?? t("someone"),
                    date: format.dateTime(new Date(comment.createdAt), { dateStyle: "medium", timeStyle: "short", timeZone }),
                  })}
                  {comment.resolved && ` · ${t("resolved")}`}
                </p>
                <p className={cn("whitespace-pre-wrap [overflow-wrap:anywhere]", comment.resolved && "text-muted-foreground")}>{comment.body}</p>
                {mayResolve && (
                  <Button type="button" variant="ghost" size="xs" className="self-start" disabled={pending} onClick={() => toggle(comment)}>
                    {comment.resolved ? t("reopen") : t("resolve")}
                  </Button>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (body.trim()) send();
        }}
        className="flex flex-col gap-2"
      >
        <Label htmlFor={`${id}-body`}>{t("label")}</Label>
        <Textarea id={`${id}-body`} value={body} onChange={(event) => setBody(event.target.value)} rows={3} maxLength={2000} />
        <Button type="submit" size="sm" variant="outline" className="self-start" disabled={pending || !body.trim()}>
          {t("post")}
        </Button>
      </form>
    </section>
  );
}
