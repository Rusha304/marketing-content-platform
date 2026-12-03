"use client";

import {
  BuildingIcon,
  LanguagesIcon,
  MonitorIcon,
  MoonIcon,
  PlugIcon,
  PlusIcon,
  SearchIcon,
  SunIcon,
  UploadIcon,
  UserPlusIcon,
} from "lucide-react";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState, useTransition } from "react";
import { visibleNav } from "@/components/app/nav";
import { applyTheme } from "@/components/app/theme-menu";
import { Button } from "@/components/ui/button";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandSeparator,
  CommandShortcut,
} from "@/components/ui/command";
import { setLocale } from "@/lib/i18n/actions";
import type { Theme } from "@/lib/ui/theme";
import { LOCALES } from "@/lib/validation";
import type { WorkspaceSummary } from "@/lib/workspaces/queries";

/**
 * ⌘K (Ctrl+K): jump anywhere, start the common tasks, switch workspace,
 * theme or language, from the keyboard.
 */
export function CommandPalette({ current, workspaces }: { current: WorkspaceSummary; workspaces: WorkspaceSummary[] }) {
  const t = useTranslations();
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [, startTransition] = useTransition();
  const base = `/${current.id}`;
  const owner = current.role === "owner";
  const editor = current.role !== "reviewer";

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === "k" && (event.metaKey || event.ctrlKey)) {
        event.preventDefault();
        setOpen((value) => !value);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const run = (action: () => void) => {
    setOpen(false);
    action();
  };
  // Navigation goes past the same guard a link click would meet (the graphic
  // editor's unsaved-changes question): a hidden link is clicked first, and
  // the page changes only if nothing stopped that click.
  const go = (href: string) =>
    run(() => {
      const probe = document.createElement("a");
      probe.href = href;
      probe.hidden = true;
      let allowed = false;
      probe.addEventListener("click", (event) => {
        allowed = true;
        event.preventDefault();
      });
      document.body.append(probe);
      probe.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      probe.remove();
      if (allowed) router.push(href);
    });
  const theme = (value: Theme) =>
    run(() => {
      applyTheme(value);
      router.refresh();
    });
  const language = (locale: string) =>
    run(() =>
      startTransition(async () => {
        const data = new FormData();
        data.set("locale", locale);
        await setLocale(data);
        router.refresh();
      }),
    );

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        className="h-8 gap-2 bg-background px-2 text-muted-foreground shadow-none sm:w-56 sm:justify-start sm:px-2.5"
        aria-keyshortcuts="Meta+K Control+K"
      >
        <SearchIcon aria-hidden className="size-4" />
        {/* The visible words are the button's name; on phones they are there for screen readers only. */}
        <span className="sr-only flex-1 text-left sm:not-sr-only">{t("palette.open")}</span>
        <kbd aria-hidden className="pointer-events-none hidden rounded border bg-muted px-1.5 font-mono text-xs font-medium sm:inline">⌘K</kbd>
      </Button>
      <CommandDialog open={open} onOpenChange={setOpen}>
        <Command>
          <CommandInput placeholder={t("palette.placeholder")} />
          <CommandList>
            <CommandEmpty>{t("palette.empty")}</CommandEmpty>
            <CommandGroup heading={t("palette.goTo")}>
              {visibleNav(current.role).flatMap((group) =>
                group.items.map((item) => (
                  <CommandItem key={item.key} value={`go ${t(`nav.${item.key}`)}`} onSelect={() => go(`${base}/${item.segment}`)}>
                    <item.icon aria-hidden />
                    {t(`nav.${item.key}`)}
                  </CommandItem>
                )),
              )}
            </CommandGroup>
            <CommandSeparator />
            <CommandGroup heading={t("palette.actions")}>
              {editor && (
                <CommandItem value={t("palette.newCampaign")} onSelect={() => go(`${base}/campaigns/new`)}>
                  <PlusIcon aria-hidden />
                  {t("palette.newCampaign")}
                </CommandItem>
              )}
              {editor && (
                <CommandItem value={t("palette.addSource")} onSelect={() => go(`${base}/library`)}>
                  <UploadIcon aria-hidden />
                  {t("palette.addSource")}
                </CommandItem>
              )}
              {owner && (
                <CommandItem value={t("palette.connectAccount")} onSelect={() => go(`${base}/settings/accounts`)}>
                  <PlugIcon aria-hidden />
                  {t("palette.connectAccount")}
                </CommandItem>
              )}
              {owner && (
                <CommandItem value={t("palette.invite")} onSelect={() => go(`${base}/settings/members`)}>
                  <UserPlusIcon aria-hidden />
                  {t("palette.invite")}
                </CommandItem>
              )}
            </CommandGroup>
            {workspaces.length > 1 && (
              <>
                <CommandSeparator />
                <CommandGroup heading={t("palette.workspaces")}>
                  {workspaces
                    .filter((workspace) => workspace.id !== current.id)
                    .map((workspace) => (
                      <CommandItem key={workspace.id} value={`workspace ${workspace.name}`} onSelect={() => go(`/${workspace.id}/dashboard`)}>
                        <BuildingIcon aria-hidden />
                        {workspace.name}
                      </CommandItem>
                    ))}
                </CommandGroup>
              </>
            )}
            <CommandSeparator />
            <CommandGroup heading={t("palette.preferences")}>
              <CommandItem value={t("palette.themeLight")} onSelect={() => theme("light")}>
                <SunIcon aria-hidden />
                {t("palette.themeLight")}
              </CommandItem>
              <CommandItem value={t("palette.themeDark")} onSelect={() => theme("dark")}>
                <MoonIcon aria-hidden />
                {t("palette.themeDark")}
              </CommandItem>
              <CommandItem value={t("palette.themeSystem")} onSelect={() => theme("system")}>
                <MonitorIcon aria-hidden />
                {t("palette.themeSystem")}
              </CommandItem>
              {LOCALES.map((locale) => (
                <CommandItem key={locale} value={`language ${t(`common.languages.${locale}`)}`} onSelect={() => language(locale)}>
                  <LanguagesIcon aria-hidden />
                  <span lang={locale}>{t(`common.languages.${locale}`)}</span>
                  <CommandShortcut>{locale.toUpperCase()}</CommandShortcut>
                </CommandItem>
              ))}
            </CommandGroup>
          </CommandList>
        </Command>
      </CommandDialog>
    </>
  );
}
