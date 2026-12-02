"use client";

import { useTranslations } from "next-intl";
import { useMemo } from "react";
import type { DesignInputs } from "@/lib/design/inputs";
import type { DesignLook, DesignPost } from "@/lib/design/queries";
import { CHECKLIST_FIELDS, type ChecklistField } from "@/lib/facts/placeholders";

function isField(value: string): value is ChecklistField {
  return (CHECKLIST_FIELDS as readonly string[]).includes(value);
}

/** What a post's graphic is built from, with a detail still to supply shown by name: "[End date]". */
export function useDesignInputs(post: DesignPost, look: DesignLook): DesignInputs {
  const fields = useTranslations("campaigns.flags.fields");
  return useMemo<DesignInputs>(
    () => ({
      post: post.copy,
      badge: post.badge,
      brand: { colors: look.colors, fonts: look.fonts, hasLogo: Boolean(look.logoUrl) },
      placeholder: (field) => `[${isField(field) ? fields(field) : field}]`,
    }),
    [post, look, fields],
  );
}
