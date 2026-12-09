"use client";

import { useTranslations } from "next-intl";
import { useCallback, useMemo } from "react";
import type { DesignInputs } from "@/lib/design/inputs";
import type { DesignLook, DesignPost } from "@/lib/design/queries";
import { CHECKLIST_FIELDS, type ChecklistField } from "@/lib/facts/placeholders";

function isField(value: string): value is ChecklistField {
  return (CHECKLIST_FIELDS as readonly string[]).includes(value);
}

/** How a detail still to supply shows in a graphic: its name in brackets, "[End date]". */
export function useDesignPlaceholder(): DesignInputs["placeholder"] {
  const fields = useTranslations("campaigns.flags.fields");
  return useCallback((field: string) => `[${isField(field) ? fields(field) : field}]`, [fields]);
}

/** What a post's graphic is built from. */
export function useDesignInputs(post: DesignPost, look: DesignLook): DesignInputs {
  const placeholder = useDesignPlaceholder();
  return useMemo<DesignInputs>(
    () => ({
      post: post.copy,
      badge: post.badge,
      brand: { colors: look.colors, fonts: look.fonts, hasLogo: Boolean(look.logoUrl), logoTone: look.logoTone ?? null },
      placeholder,
      ...(look.focus ? { photoFocus: look.focus } : {}),
      ...(look.cutouts && Object.keys(look.cutouts).length ? { photoCutouts: look.cutouts } : {}),
      ...(look.backdrops && Object.keys(look.backdrops).length ? { photoBackdrops: look.backdrops } : {}),
    }),
    [post, look, placeholder],
  );
}
