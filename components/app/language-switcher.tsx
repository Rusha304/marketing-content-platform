import { getLocale, getTranslations } from "next-intl/server";
import { setLocale } from "@/lib/i18n/actions";
import { LOCALES } from "@/lib/validation";
import { cn } from "cn";

/** Plain form buttons, so switching works before any JavaScript loads. */
export async function LanguageSwitcher({ className }: { className?: string }) {
  const [locale, t] = await Promise.all([getLocale(), getTranslations("common")]);
  return (
    <form action={setLocale} className={cn("flex items-center gap-1 text-sm", className)}>
      <span className="sr-only">{t("language")}</span>
      {LOCALES.map((option) => (
        <button
          key={option}
          type="submit"
          name="locale"
          value={option}
          lang={option}
          aria-pressed={option === locale}
          className="rounded-md px-2 py-1 text-muted-foreground hover:bg-muted hover:text-foreground aria-pressed:font-medium aria-pressed:text-foreground"
        >
          {t(`languages.${option}`)}
        </button>
      ))}
    </form>
  );
}
