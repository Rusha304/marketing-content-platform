import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { Button, buttonVariants } from "@/components/ui/button";

/** "Showing 1–50 of N" with Previous and Next links. Hidden when there is nothing to page. */
export async function Pager({
  label,
  page,
  pageCount,
  pageSize,
  total,
  href,
  testId,
}: {
  label: string;
  page: number;
  pageCount: number;
  pageSize: number;
  total: number;
  href: (page: number) => string;
  testId?: string;
}) {
  if (total === 0) return null;
  const t = await getTranslations("library");
  const link = (target: number, text: string) =>
    target >= 1 && target <= pageCount ? (
      <Link href={href(target)} className={buttonVariants({ variant: "outline", size: "sm" })}>
        {text}
      </Link>
    ) : (
      <Button variant="outline" size="sm" disabled>
        {text}
      </Button>
    );
  return (
    <nav aria-label={label} className="flex flex-wrap items-center justify-between gap-3 text-sm">
      <p className="text-muted-foreground tabular-nums" data-testid={testId}>
        {t("showing", { from: (page - 1) * pageSize + 1, to: Math.min(page * pageSize, total), total })}
      </p>
      {pageCount > 1 && (
        <div className="flex gap-2">
          {link(page - 1, t("previousPage"))}
          {link(page + 1, t("nextPage"))}
        </div>
      )}
    </nav>
  );
}
