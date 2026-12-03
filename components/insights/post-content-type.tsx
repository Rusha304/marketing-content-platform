"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useEffect, useId, useState } from "react";
import { toast } from "sonner";
import { ContentTypeBadge } from "@/components/insights/content-type-badge";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { setPostContentType, type LabelResult } from "@/lib/analytics/actions";
import { CONTENT_TYPES, type ContentType, type LabelSource } from "@/lib/analytics/taxonomy";
import { reach } from "@/lib/reach";

/**
 * A post's content type and where it came from. Owners and editors can
 * choose another; their choice then stays, whatever the classifier thinks.
 */
export function PostContentType({
  workspace,
  campaign,
  post,
  type,
  source,
  canEdit,
}: {
  workspace: string;
  campaign: string;
  post: string;
  type: ContentType | null;
  source: LabelSource | null;
  canEdit: boolean;
}) {
  const t = useTranslations("contentTypes");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const id = useId();
  const [choice, setChoice] = useState<string>(type ?? "");
  // A refresh can bring a new type (the classifier, or another person): the select follows it.
  const [seen, setSeen] = useState(type);
  if (seen !== type) {
    setSeen(type);
    setChoice(type ?? "");
  }
  const [state, action, pending] = useActionState(async (previous: LabelResult, formData: FormData) => {
    const result = await reach(() => setPostContentType(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    return result;
  }, {});
  useEffect(() => {
    if (state.ok) toast.success(t("post.saved"));
  }, [state, t]);

  return (
    <div className="flex flex-col gap-1.5" data-testid="post-content-type">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="text-muted-foreground">{t("post.title")}:</span>
        {type ? <ContentTypeBadge type={type} label={t(`types.${type}`)} /> : <span>{t("post.none")}</span>}
        {source && <span className="text-muted-foreground">· {t(`sources.${source}`)}</span>}
      </p>
      {canEdit && (
        <form
          className="flex flex-wrap items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            startTransition(() => action(data));
          }}
        >
          <input type="hidden" name="workspace" value={workspace} />
          <input type="hidden" name="campaign" value={campaign} />
          <input type="hidden" name="post" value={post} />
          <label htmlFor={`${id}-type`} className="sr-only">
            {t("post.title")}
          </label>
          <NativeSelect id={`${id}-type`} name="type" value={choice} onChange={(event) => setChoice(event.target.value)} className="w-auto" aria-describedby={`${id}-help`}>
            {!type && <option value="">{t("post.none")}</option>}
            {CONTENT_TYPES.map((option) => (
              <option key={option} value={option}>
                {t(`types.${option}`)}
              </option>
            ))}
          </NativeSelect>
          <Button type="submit" variant="outline" size="sm" disabled={pending || !choice || (choice === type && source === "person")}>
            {pending ? t("post.saving") : t("post.change")}
          </Button>
          <span id={`${id}-help`} className="basis-full text-xs text-muted-foreground">
            {t("post.help")}
          </span>
        </form>
      )}
      {state.error && (
        <p role="alert" className="text-sm text-destructive">
          {state.error === "unexpected" ? common("unexpectedError") : t(`post.errors.${state.error}`)}
        </p>
      )}
    </div>
  );
}
