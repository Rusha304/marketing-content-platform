"use client";

import { useTranslations } from "next-intl";
import { startTransition, useActionState, useId, useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { NativeSelect } from "@/components/ui/native-select";
import { setItemContentType, type LabelResult } from "@/lib/analytics/actions";
import { CONTENT_TYPES, type ContentType } from "@/lib/analytics/taxonomy";
import { reach } from "@/lib/reach";

/** Corrects an item's content type from the board. Saved only on the button, never on change. */
export function ItemTypeSelect({ workspace, item, type, name }: { workspace: string; item: string; type: ContentType | null; name: string }) {
  const t = useTranslations("analytics.leaderboard");
  const types = useTranslations("contentTypes");
  const common = useTranslations("common");
  const network = useTranslations("library.fileErrors");
  const id = useId();
  const [choice, setChoice] = useState<string>(type ?? "");
  const [, action, pending] = useActionState(async (previous: LabelResult, formData: FormData) => {
    const result = await reach(() => setItemContentType(previous, formData));
    if (!result) {
      toast.error(network("network"));
      return previous;
    }
    if (result.error) toast.error(result.error === "unexpected" ? common("unexpectedError") : types(`post.errors.${result.error}`));
    // The toast is global, so it survives the row being drawn again with the new type.
    if (result.ok) toast.success(types("post.saved"));
    return result;
  }, {});
  // A refresh can bring a new type: the select follows it.
  const [seen, setSeen] = useState(type);
  if (seen !== type) {
    setSeen(type);
    setChoice(type ?? "");
  }

  return (
    <form
      className="flex items-center gap-1.5"
      onSubmit={(event) => {
        event.preventDefault();
        const data = new FormData(event.currentTarget);
        startTransition(() => action(data));
      }}
    >
      <input type="hidden" name="workspace" value={workspace} />
      <input type="hidden" name="item" value={item} />
      <label htmlFor={`${id}-type`} className="sr-only">
        {t("typeFor", { item: name })}
      </label>
      <NativeSelect id={`${id}-type`} name="type" value={choice} onChange={(event) => setChoice(event.target.value)} className="h-8 w-auto min-w-0 text-sm">
        {!type && <option value="">{types("post.none")}</option>}
        {CONTENT_TYPES.map((option) => (
          <option key={option} value={option}>
            {types(`types.${option}`)}
          </option>
        ))}
      </NativeSelect>
      <Button type="submit" variant="outline" size="sm" disabled={pending || !choice || choice === type}>
        {t("change")}
      </Button>
    </form>
  );
}
