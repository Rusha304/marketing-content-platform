"use server";

import { cookies } from "next/headers";
import { LOCALE_COOKIE } from "@/i18n/config";
import { isLocale } from "@/lib/validation";

export async function setLocale(formData: FormData) {
  const locale = formData.get("locale");
  if (!isLocale(locale)) return;
  (await cookies()).set(LOCALE_COOKIE, locale, {
    path: "/",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 365,
  });
}
