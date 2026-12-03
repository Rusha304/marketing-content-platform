import { getLocale, getTranslations } from "next-intl/server";
import { RecommendationCard, type CardData } from "@/components/strategies/recommendation-card";
import { RefreshRecommendations } from "@/components/strategies/recommendation-actions";
import type { Evidence } from "@/lib/analytics/recommend";
import { createClient } from "@/lib/db/server";
import { subjectOf } from "@/lib/analytics/subject";
import { getWorkspace } from "@/lib/workspaces/queries";

/** The recommendations the measured results support, strongest first. */
export default async function RecommendationsPage({ params }: PageProps<"/[workspace]/strategies">) {
  const workspace = await getWorkspace((await params).workspace);
  const [t, locale] = await Promise.all([getTranslations("strategies.recommendations"), getLocale()]);
  const supabase = await createClient();
  const [recs, measured] = await Promise.all([
    supabase.from("recommendations").select("id, kind, metric, value, evidence, phrasing, phrased_by, actual, computed_at").eq("workspace_id", workspace.id).eq("status", "active"),
    supabase.from("content_items").select("id", { count: "exact", head: true }).eq("workspace_id", workspace.id),
  ]);
  if (recs.error || measured.error) throw new Error("Could not load recommendations");
  const order = { do_more: 0, do_less: 1, try: 2 } as const;
  const cards: CardData[] = recs.data
    .map((row) => ({
      id: row.id,
      kind: row.kind,
      metric: row.metric as CardData["metric"],
      value: row.value as Record<string, string>,
      evidence: row.evidence as unknown as Evidence,
      phrasing: (row.phrasing ?? {}) as CardData["phrasing"],
      phrasedBy: row.phrased_by as CardData["phrasedBy"],
      actual: (row.actual ?? null) as CardData["actual"],
    }))
    .sort((a, b) => order[a.kind] - order[b.kind] || b.evidence.n - a.evidence.n || a.id.localeCompare(b.id));
  const canEdit = workspace.role !== "reviewer";
  const ui = locale === "ko" ? "ko" : "en";

  return (
    <section aria-labelledby="recommendations-title" className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="recommendations-title" className="text-lg font-medium">
          {t("title")}
        </h2>
        {canEdit && <RefreshRecommendations workspace={workspace.id} />}
      </div>
      {cards.length === 0 ? (
        <p className="text-sm text-muted-foreground" data-testid="recommendations-empty">
          {(measured.count ?? 0) === 0 ? t("none") : t("noneActive")}
        </p>
      ) : (
        <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3" data-testid="recommendations">
          {cards.map((card) => (
            <li key={card.id} className="flex">
              <RecommendationCard card={card} subject={subjectOf(card)[ui]} locale={ui} workspace={workspace.id} canEdit={canEdit} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
