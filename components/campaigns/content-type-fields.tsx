"use client";

import { useTranslations } from "next-intl";
import { useId } from "react";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { CONTENT_TYPES, TONES, type ContentType, type Tone } from "@/lib/analytics/taxonomy";
import { CONTENT_TYPE_COLOR } from "@/lib/ui/palette";

const OPTION =
  "flex cursor-pointer items-start gap-3 rounded-lg border p-3 text-sm transition-colors duration-150 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring";

/** The kind of content a campaign asks for, and its tone. Both are optional. */
export function ContentTypeFields({ defaultType = null, defaultTone = null }: { defaultType?: ContentType | null; defaultTone?: Tone | null }) {
  const t = useTranslations("contentTypes");
  const id = useId();
  return (
    <>
      <fieldset className="flex flex-col gap-2" aria-describedby={`${id}-help`}>
        <legend className="mb-1 text-sm font-medium">{t("label")}</legend>
        <p id={`${id}-help`} className="text-xs text-muted-foreground">
          {t("help")}
        </p>
        <div className="grid gap-2 sm:grid-cols-2" data-testid="content-type-options">
          <label className={OPTION}>
            <input type="radio" name="contentType" value="" defaultChecked={!defaultType} className="mt-1 accent-primary" />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="font-medium">{t("automatic")}</span>
              <span className="text-xs text-muted-foreground">{t("automaticHelp")}</span>
            </span>
          </label>
          {CONTENT_TYPES.map((type) => (
            <label key={type} className={OPTION}>
              <input type="radio" name="contentType" value={type} defaultChecked={defaultType === type} className="mt-1 accent-primary" />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="flex items-center gap-1.5 font-medium">
                  <span aria-hidden className="size-2 shrink-0 rounded-full" style={{ backgroundColor: CONTENT_TYPE_COLOR[type] }} />
                  {t(`types.${type}`)}
                </span>
                <span className="text-xs text-muted-foreground">{t(`descriptions.${type}`)}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-col gap-2 sm:max-w-xs">
        <Label htmlFor={`${id}-tone`}>{t("tone")}</Label>
        <NativeSelect id={`${id}-tone`} name="tone" defaultValue={defaultTone ?? ""}>
          <option value="">{t("noTone")}</option>
          {TONES.map((tone) => (
            <option key={tone} value={tone}>
              {t(`tones.${tone}`)}
            </option>
          ))}
        </NativeSelect>
      </div>
    </>
  );
}
