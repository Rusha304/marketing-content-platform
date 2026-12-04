import {
  BarChart3Icon,
  CalendarDaysIcon,
  ClipboardCheckIcon,
  LayoutDashboardIcon,
  LightbulbIcon,
  LibraryBigIcon,
  ListChecksIcon,
  MegaphoneIcon,
  PaletteIcon,
  SettingsIcon,
  ShieldIcon,
  type LucideIcon,
} from "lucide-react";
import type { Role } from "@/lib/validation";

/** Label keys in `messages/*.json` under `nav` and `nav.groups`. */
export type NavKey = "dashboard" | "analytics" | "strategies" | "campaigns" | "library" | "facts" | "brand" | "calendar" | "review" | "settings" | "security";
export type NavGroupKey = "overview" | "create" | "publish" | "workspace";

/** One place in the app: its path under the workspace, its label key in `nav` and its icon. */
export interface NavItem {
  key: NavKey;
  segment: string;
  icon: LucideIcon;
  /** Roles that see it; everyone when left out. */
  roles?: readonly Role[];
}

export interface NavGroup {
  key: NavGroupKey;
  items: NavItem[];
}

/** The sidebar, the command palette and the breadcrumb all read this. */
export const NAV: NavGroup[] = [
  {
    key: "overview",
    items: [
      { key: "dashboard", segment: "dashboard", icon: LayoutDashboardIcon },
      { key: "analytics", segment: "analytics", icon: BarChart3Icon },
      { key: "strategies", segment: "strategies", icon: LightbulbIcon },
    ],
  },
  {
    key: "create",
    items: [
      { key: "campaigns", segment: "campaigns", icon: MegaphoneIcon },
      { key: "library", segment: "library", icon: LibraryBigIcon },
      { key: "facts", segment: "facts", icon: ListChecksIcon },
      { key: "brand", segment: "brand", icon: PaletteIcon },
    ],
  },
  {
    key: "publish",
    items: [
      { key: "review", segment: "review", icon: ClipboardCheckIcon },
      { key: "calendar", segment: "calendar", icon: CalendarDaysIcon },
    ],
  },
  {
    key: "workspace",
    items: [
      { key: "settings", segment: "settings", icon: SettingsIcon },
      { key: "security", segment: "security", icon: ShieldIcon, roles: ["owner"] },
    ],
  },
];

export function visibleNav(role: Role): NavGroup[] {
  return NAV.map((group) => ({ ...group, items: group.items.filter((item) => !item.roles || item.roles.includes(role)) })).filter(
    (group) => group.items.length > 0,
  );
}

/** The nav item a path under `/${workspace}` belongs to, if any. */
export function itemForPath(pathname: string, workspace: string): NavItem | undefined {
  const rest = pathname.slice(`/${workspace}/`.length).split("/")[0] ?? "";
  return NAV.flatMap((group) => group.items).find((item) => item.segment === rest);
}
