"use client";

import { useTranslations } from "next-intl";
import { useId, useState, useTransition } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { reach } from "@/lib/reach";
import { editPostCopy } from "@/lib/review/actions";

export interface EditableCopy {
  headline: string;
  caption: string;
  cta: string;
  link: string | null;
  hashtags: string[];
  slides: { headline?: string; body?: string }[];
}

/** The post's copy, edited in place; saving checks it again from scratch. */
export function CopyEditor({
  workspace,
  campaign,
  post,
  language,
  copy,
  onClose,
}: {
  workspace: string;
  campaign: string;
  post: string;
  /** The post's language: its fields carry it, so they break lines, pick fonts and read aloud as that language. */
  language: string;
  copy: EditableCopy;
  onClose: () => void;
}) {
  const t = useTranslations("review.copy");
  const errors = useTranslations("review.errors");
  const common = useTranslations("common");
  const id = useId();
  const [draft, setDraft] = useState({ ...copy, link: copy.link ?? "", hashtags: copy.hashtags.join(" ") });
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const save = () =>
    startTransition(async () => {
      setError(null);
      const result = await reach(() =>
        editPostCopy({
          workspace,
          campaign,
          post,
          headline: draft.headline,
          caption: draft.caption,
          cta: draft.cta,
          link: draft.link.trim(),
          hashtags: draft.hashtags
            .split(/[\s,]+/u)
            .map((tag) => tag.replace(/^#+/u, ""))
            .filter(Boolean),
          slides: draft.slides,
        }),
      );
      if (result?.ok) {
        toast.success(t("saved"));
        onClose();
      } else {
        const named = result?.error === "invalid" && result.field && ["headline", "caption", "cta", "link"].includes(result.field) ? result : null;
        if (named) {
          const label = t(named.field as "headline" | "caption" | "cta" | "link");
          setError(
            named.problem === "tooLong"
              ? errors("tooLong", { field: label, count: named.length ?? 0, max: named.max ?? 0 })
              : named.problem === "link"
                ? errors("link")
                : errors("fieldInvalid", { field: label }),
          );
        } else setError(result?.error && result.error !== "unexpected" ? errors(result.error) : common("unexpectedError"));
      }
    });

  const field = (name: "headline" | "cta", label: string, max: number) => (
    <div className="flex flex-col gap-1.5">
      <Label htmlFor={`${id}-${name}`}>{label}</Label>
      <Input id={`${id}-${name}`} lang={language} value={draft[name]} maxLength={max} onChange={(event) => setDraft((value) => ({ ...value, [name]: event.target.value }))} />
    </div>
  );

  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        save();
      }}
      className="flex flex-col gap-4"
      data-testid="copy-editor"
    >
      {field("headline", t("headline"), 300)}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-caption`}>{t("caption")}</Label>
        <Textarea
          id={`${id}-caption`}
          lang={language}
          value={draft.caption}
          rows={8}
          maxLength={5000}
          onChange={(event) => setDraft((value) => ({ ...value, caption: event.target.value }))}
        />
      </div>
      {field("cta", t("cta"), 120)}
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-link`}>{t("link")}</Label>
        <Input
          id={`${id}-link`}
          type="url"
          inputMode="url"
          value={draft.link}
          maxLength={2048}
          onChange={(event) => setDraft((value) => ({ ...value, link: event.target.value }))}
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor={`${id}-tags`}>{t("hashtags")}</Label>
        <Input
          id={`${id}-tags`}
          lang={language}
          value={draft.hashtags}
          aria-describedby={`${id}-tags-help`}
          onChange={(event) => setDraft((value) => ({ ...value, hashtags: event.target.value }))}
        />
        <p id={`${id}-tags-help`} className="text-xs text-muted-foreground">
          {t("hashtagsHelp")}
        </p>
      </div>
      {draft.slides.map((slide, index) => (
        <fieldset key={index} className="flex flex-col gap-2 rounded-md border p-3">
          <legend className="px-1 text-sm">{t("slide", { number: index + 1 })}</legend>
          <Label htmlFor={`${id}-slide-${index}-headline`} className="text-xs">
            {t("slideHeadline")}
          </Label>
          <Input
            id={`${id}-slide-${index}-headline`}
            lang={language}
            value={slide.headline ?? ""}
            maxLength={300}
            onChange={(event) =>
              setDraft((value) => ({ ...value, slides: value.slides.map((item, i) => (i === index ? { ...item, headline: event.target.value } : item)) }))
            }
          />
          <Label htmlFor={`${id}-slide-${index}-body`} className="text-xs">
            {t("slideBody")}
          </Label>
          <Textarea
            id={`${id}-slide-${index}-body`}
            lang={language}
            value={slide.body ?? ""}
            rows={2}
            maxLength={1000}
            onChange={(event) =>
              setDraft((value) => ({ ...value, slides: value.slides.map((item, i) => (i === index ? { ...item, body: event.target.value } : item)) }))
            }
          />
        </fieldset>
      ))}
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button type="submit" disabled={pending}>
          {t("save")}
        </Button>
        <Button type="button" variant="ghost" onClick={onClose}>
          {t("cancel")}
        </Button>
      </div>
    </form>
  );
}
