"use client";

import Link from "next/link";
import { useTranslations } from "next-intl";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { CheckIcon, ChevronsUpDownIcon, PlusIcon } from "lucide-react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { buttonVariants } from "@/components/ui/button";
import type { WorkspaceSummary } from "@/lib/workspaces/queries";

const itemClass =
  "flex cursor-default items-center gap-2 rounded-md px-1.5 py-1 text-sm outline-none select-none data-highlighted:bg-accent data-highlighted:text-accent-foreground";

export function WorkspaceSwitcher({
  current,
  workspaces,
}: {
  current: WorkspaceSummary;
  workspaces: WorkspaceSummary[];
}) {
  const t = useTranslations();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={buttonVariants({ variant: "ghost", className: "max-w-64 justify-between gap-2" })}
      >
        {/* The visible name stays part of the button's name, with what the button does after it. */}
        <span className="truncate font-semibold">{current.name}</span>{" "}
        <span className="sr-only">{t("nav.switchWorkspace")}</span>
        <ChevronsUpDownIcon aria-hidden className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="min-w-64">
        <DropdownMenuGroup>
          <DropdownMenuLabel>{t("nav.workspaces")}</DropdownMenuLabel>
          {workspaces.map((workspace) => (
            <MenuPrimitive.LinkItem
              key={workspace.id}
              closeOnClick
              className={itemClass}
              render={<Link href={`/${workspace.id}/dashboard`} />}
            >
              <span className="flex-1 truncate">{workspace.name}</span>
              <span className="text-xs text-muted-foreground">{t(`roles.${workspace.role}`)}</span>
              {workspace.id === current.id && <CheckIcon aria-hidden className="size-4" />}
            </MenuPrimitive.LinkItem>
          ))}
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <MenuPrimitive.LinkItem
          closeOnClick
          className={itemClass}
          render={<Link href="/workspaces/new" />}
        >
          <PlusIcon aria-hidden className="size-4" />
          {t("nav.newWorkspace")}
        </MenuPrimitive.LinkItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
