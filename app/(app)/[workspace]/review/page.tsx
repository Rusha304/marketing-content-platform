import type { Metadata } from "next";
import { getFormatter, getLocale, getTranslations } from "next-intl/server";
import { ExportProvider } from "@/components/review/export-images";
import { ReviewQueue, type QueueItem } from "@/components/review/review-queue";
import { CONTENT_TYPES, type ContentType } from "@/lib/analytics/taxonomy";
import { requireUser } from "@/lib/auth/session";
import { env } from "@/lib/env";
import { reviewQueue, TAB_KEYS, type ReviewTab } from "@/lib/review/queue";
import { getWorkspace } from "@/lib/workspaces/queries";

type Search = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("reviewQueue");
  return { title: t("title") };
}

export default async function ReviewPage({ params, searchParams }: { params: Promise<{ workspace: string }>; searchParams: Promise<Search> }) {
  const [{ workspace: workspaceId }, search] = await Promise.all([params, searchParams]);
  const user = await requireUser(`/${workspaceId}/review`);
  const workspace = await getWorkspace(workspaceId);
  const wanted = Array.isArray(search.tab) ? search.tab[0] : search.tab;
  const tab: ReviewTab = TAB_KEYS.find((key) => key === wanted) ?? "waiting";
  const viewer = { id: user.id, role: workspace.role };
  const [queue, t, format, locale] = await Promise.all([reviewQueue(workspace.id, viewer, tab), getTranslations("reviewQueue"), getFormatter(), getLocale()]);

  const names = new Intl.DisplayNames([locale], { type: "language" });
  const languageName = (tag: string) => {
    try {
      return names.of(tag) ?? tag;
    } catch {
      return tag;
    }
  };
  // Worded here, against one clock, so the browser renders the same text.
  const now = new Date();
  const rows = queue.rows.map<QueueItem>((row) => ({
    ...row,
    languageName: languageName(row.language),
    contentType: (CONTENT_TYPES as readonly string[]).includes(row.contentType ?? "") ? (row.contentType as ContentType) : null,
    submitted: row.submittedAt !== null,
    when: format.relativeTime(new Date(row.submittedAt ?? row.updatedAt), now),
  }));

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t(workspace.role === "editor" ? "introEditor" : "intro")}</p>
      </div>
      <ExportProvider workspace={workspace.id} publicKey={env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}>
        <ReviewQueue
          key={tab}
          workspace={workspace.id}
          tab={tab}
          counts={queue.counts}
          rows={rows}
          total={queue.counts[tab]}
          viewer={viewer}
          memberCount={queue.memberCount}
          images={queue.images}
          look={queue.look}
        />
      </ExportProvider>
    </>
  );
}
