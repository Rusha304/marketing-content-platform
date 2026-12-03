import { getLocale, getTranslations } from "next-intl/server";
import { ActualResult, RecommendationCard, type Actual, type CardData } from "@/components/strategies/recommendation-card";
import { RefreshRecommendations } from "@/components/strategies/recommendation-actions";
import { MIN_UNIVERSE, type Evidence } from "@/lib/analytics/recommend";
import { matureItemCount } from "@/lib/analytics/recommendation-queries";
import { createClient } from "@/lib/db/server";
import { subjectOf } from "@/lib/analytics/subject";
import { getWorkspace } from "@/lib/workspaces/queries";

/** The recommendations the measured results support, strongest first. */
export default async function RecommendationsPage({ params }: PageProps<"/[workspace]/strategies">) {
  const workspace = await getWorkspace((await params).workspace);
  const [t, locale] = await Promise.all([getTranslations("strategies.recommendations"), getLocale()]);
  const supabase = await createClient();
  const [recs, measured, earlier] = await Promise.all([
    supabase.from("recommendations").select("id, kind, metric, value, evidence, phrasing, phrased_by, actual, computed_at").eq("workspace_id", workspace.id).eq("status", "active"),
    matureItemCount(workspace.id),
    // Cards no longer shown that campaigns were started from: their predicted-against-actual stays visible.
    supabase
      .from("recommendations")
      .select("id, kind, value, actual")
      .eq("workspace_id", workspace.id)
      .neq("status", "active")
      .not("actual", "is", null)
      .order("computed_at", { ascending: false })
      .limit(20),
  ]);
  if (recs.error || earlier.error) throw new Error("Could not load recommendations");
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
          {measured < MIN_UNIVERSE ? t("none") : t("noneActive")}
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
      {earlier.data.length > 0 && (
        <div className="flex flex-col gap-2 pt-2">
          <h3 className="text-sm font-medium">{t("earlier.title")}</h3>
          <p className="text-sm text-muted-foreground">{t("earlier.help")}</p>
          <ul className="flex flex-col gap-2" data-testid="recommendations-earlier">
            {earlier.data.map((row) => (
              <li key={row.id} className="flex flex-col gap-0.5 rounded-lg border px-3 py-2 text-sm sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                <span className="min-w-0">{t(`headline.${row.kind}`, { subject: subjectOf({ value: row.value as Record<string, string> })[ui] })}</span>
                <span className="text-muted-foreground tabular-nums">
                  <ActualResult actual={row.actual as unknown as Actual} />
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
