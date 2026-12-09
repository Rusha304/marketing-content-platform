"use client";

import { useLocale, useTranslations } from "next-intl";
import { useActionState, useId, useMemo } from "react";
import { FormMessage } from "@/components/app/form-message";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { updateWorkspace } from "@/lib/workspaces/actions";
import { CONTENT_LANGUAGES } from "@/lib/campaigns/model";

export function GeneralForm({
  workspace,
  canEdit,
  timeZones,
}: {
  workspace: { id: string; name: string; timezone: string; defaultLanguage: string; reviewWrittenPosts: boolean };
  canEdit: boolean;
  timeZones: string[];
}) {
  const t = useTranslations();
  const [state, action, pending] = useActionState(updateWorkspace, {});
  const id = useId();
  const locale = useLocale();
  const names = useMemo(() => new Intl.DisplayNames([locale], { type: "language" }), [locale]);

  return (
    <form action={action} className="flex max-w-md flex-col gap-4">
      <input type="hidden" name="workspace" value={workspace.id} />
      {!canEdit && <p className="text-sm text-muted-foreground">{t("settings.ownerOnly")}</p>}
      <FormMessage state={state} success={t("common.saved")} invalid={t("settings.errors.nameRequired")} />
      <fieldset disabled={!canEdit || pending} className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-name`}>{t("settings.name")}</Label>
          <Input
            key={workspace.name}
            id={`${id}-name`}
            name="name"
            defaultValue={workspace.name}
            maxLength={120}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-tz`}>{t("settings.timezone")}</Label>
          {/* Keyed so a saved value shows at once instead of the stale default. */}
          <NativeSelect
            key={workspace.timezone}
            id={`${id}-tz`}
            name="timezone"
            defaultValue={workspace.timezone}
          >
            {(timeZones.includes(workspace.timezone)
              ? timeZones
              : [workspace.timezone, ...timeZones]
            ).map((zone) => (
              <option key={zone} value={zone}>
                {zone}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor={`${id}-lang`}>{t("settings.defaultLanguage")}</Label>
          <NativeSelect
            key={workspace.defaultLanguage}
            id={`${id}-lang`}
            name="default_language"
            defaultValue={workspace.defaultLanguage}
          >
            {!(CONTENT_LANGUAGES as readonly string[]).includes(workspace.defaultLanguage) && (
              <option value={workspace.defaultLanguage} lang={workspace.defaultLanguage}>
                {workspace.defaultLanguage}
              </option>
            )}
            {CONTENT_LANGUAGES.map((tag) => (
              <option key={tag} value={tag}>
                {names.of(tag) ?? tag}
              </option>
            ))}
          </NativeSelect>
        </div>
        <div className="flex items-start gap-2">
          <input
            key={String(workspace.reviewWrittenPosts)}
            id={`${id}-written`}
            type="checkbox"
            name="review_written_posts"
            defaultChecked={workspace.reviewWrittenPosts}
            className="mt-1 size-4 accent-primary"
          />
          <div className="flex flex-col gap-0.5">
            <Label htmlFor={`${id}-written`}>{t("settings.reviewWrittenPosts")}</Label>
            <p className="text-sm text-muted-foreground">{t("settings.reviewWrittenPostsHelp")}</p>
          </div>
        </div>
        {canEdit && (
          <Button type="submit" className="self-start">
            {pending ? t("common.loading") : t("common.save")}
          </Button>
        )}
      </fieldset>
    </form>
  );
}
