import { getLocale, getTranslations } from "next-intl/server";
import { ActualResult, RecommendationCard, type Actual } from "@/components/strategies/recommendation-card";
import { RefreshRecommendations } from "@/components/strategies/recommendation-actions";
import { MIN_UNIVERSE } from "@/lib/analytics/recommend";
import { activeRecommendations, matureItemCount } from "@/lib/analytics/recommendation-queries";
import { createClient } from "@/lib/db/server";
import { subjectOf } from "@/lib/analytics/subject";
import { getWorkspace } from "@/lib/workspaces/queries";

/** The recommendations the measured results support, strongest first. */
export default async function RecommendationsPage({ params }: PageProps<"/[workspace]/strategies">) {
  const workspace = await getWorkspace((await params).workspace);
  const [t, locale] = await Promise.all([getTranslations("strategies.recommendations"), getLocale()]);
  const supabase = await createClient();
  const [cards, measured, earlier] = await Promise.all([
    activeRecommendations(workspace.id),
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
  if (earlier.error) throw new Error("Could not load recommendations");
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
