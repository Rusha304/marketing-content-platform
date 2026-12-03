"use client";

import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon, MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { DropdownMenu, DropdownMenuContent, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { buttonVariants } from "@/components/ui/button";
import { THEME_COOKIE, THEME_COOKIE_MAX_AGE, THEMES, type Theme } from "@/lib/ui/theme";

const ICONS = { light: SunIcon, dark: MoonIcon, system: MonitorIcon } as const;

/** Applies a theme at once (class and data attribute) and keeps it in a cookie for the server. */
export function applyTheme(theme: Theme) {
  document.cookie = `${THEME_COOKIE}=${theme}; path=/; max-age=${THEME_COOKIE_MAX_AGE}; samesite=lax`;
  const root = document.documentElement;
  root.classList.toggle("dark", theme === "dark");
  root.dataset.theme = theme;
}

export function currentTheme(): Theme {
  const value = typeof document === "undefined" ? undefined : document.documentElement.dataset.theme;
  return value === "light" || value === "dark" ? value : "system";
}

/** Light, dark or the device's setting. */
export function ThemeMenu() {
  const t = useTranslations("theme");
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger className={buttonVariants({ variant: "ghost", size: "icon-sm" })} aria-label={t("label")}>
        <SunIcon aria-hidden className="dark:hidden" />
        <MoonIcon aria-hidden className="hidden dark:block" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-40">
        <MenuPrimitive.RadioGroup
          value={currentTheme()}
          onValueChange={(value) => {
            applyTheme(value as Theme);
            // The toaster and anything else rendered on the server pick it up.
            router.refresh();
          }}
        >
          {THEMES.map((theme) => {
            const Icon = ICONS[theme];
            return (
              <MenuPrimitive.RadioItem
                key={theme}
                value={theme}
                closeOnClick
                className="flex cursor-default items-center gap-2 rounded-md px-1.5 py-1 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground"
              >
                <Icon aria-hidden className="size-4" />
                <span className="flex-1">{t(theme)}</span>
                <MenuPrimitive.RadioItemIndicator>
                  <CheckIcon aria-hidden className="size-4" />
                </MenuPrimitive.RadioItemIndicator>
              </MenuPrimitive.RadioItem>
            );
          })}
        </MenuPrimitive.RadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
