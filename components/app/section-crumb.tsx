"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useTranslations } from "next-intl";
import { itemForPath } from "@/components/app/nav";
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb";

/** Where you are: the workspace, then the section (a link when you are deeper inside it). */
export function SectionCrumb({ workspace, name }: { workspace: string; name: string }) {
  const t = useTranslations("nav");
  const pathname = usePathname();
  const item = itemForPath(pathname, workspace);
  const sectionHref = item ? `/${workspace}/${item.segment}` : null;
  const deeper = sectionHref !== null && pathname !== sectionHref;
  return (
    <Breadcrumb className="min-w-0">
      <BreadcrumbList className="flex-nowrap">
        <BreadcrumbItem className="hidden min-w-0 md:inline-flex">
          <BreadcrumbLink render={<Link href={`/${workspace}/dashboard`} />} className="max-w-48 truncate">
            {name}
          </BreadcrumbLink>
        </BreadcrumbItem>
        {item && (
          <>
            <BreadcrumbSeparator className="hidden md:inline-flex" />
            <BreadcrumbItem className="min-w-0">
              {deeper ? (
                <BreadcrumbLink render={<Link href={sectionHref} />} className="truncate">
                  {t(item.key)}
                </BreadcrumbLink>
              ) : (
                <BreadcrumbPage className="truncate font-medium">{t(item.key)}</BreadcrumbPage>
              )}
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
}
