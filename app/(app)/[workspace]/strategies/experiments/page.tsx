import Link from "next/link";
import { getFormatter, getTranslations } from "next-intl/server";
import { ContentTypeBadge } from "@/components/insights/content-type-badge";
import { CompareChart } from "@/components/strategies/compare-chart";
import { EndExperiment, ExperimentForm } from "@/components/strategies/experiment-form";
import { Badge } from "@/components/ui/badge";
import { bestCell, heatmap } from "@/lib/analytics/board";
import { interleavedSlots, READOUT_MIN } from "@/lib/analytics/experiments";
import { measurements } from "@/lib/analytics/queries";
import { compareStrategies } from "@/lib/analytics/strategy";
import { factSources } from "@/lib/campaigns/queries";
import { createClient } from "@/lib/db/server";
import { CONTENT_TYPE_COLOR } from "@/lib/ui/palette";
import { getWorkspace } from "@/lib/workspaces/queries";
import { cn } from "cn";

/** Experiments: one campaign per content type from one brief, and the readout once each arm has matured. */
export default async function ExperimentsPage({ params, searchParams }: PageProps<"/[workspace]/strategies/experiments">) {
  const workspace = await getWorkspace((await params).workspace);
  const query = await searchParams;
  const [t, types, format, data, sources] = await Promise.all([
    getTranslations("strategies.experiments"),
    getTranslations("contentTypes"),
    getFormatter(),
    measurements(workspace),
    factSources(workspace.id),
  ]);
  const supabase = await createClient();
  const experiments = await supabase
    .from("experiments")
    .select("id, name, status, created_at, experiment_arms(id, content_type, position, campaign_id)")
    .eq("workspace_id", workspace.id)
    .order("created_at", { ascending: false });
  if (experiments.error) throw new Error("Could not load experiments");
  const canEdit = workspace.role !== "reviewer";
  const chosen = typeof query.experiment === "string" ? experiments.data.find((row) => row.id === query.experiment) : experiments.data[0];
  const arms = chosen ? [...chosen.experiment_arms].sort((a, b) => a.position - b.position) : [];
  const armItems = arms.map((arm) => data.measured.filter((item) => arm.campaign_id !== null && item.campaignId === arm.campaign_id));
  const mature = armItems.map((items) => items.filter((item) => item.mature && item.lift !== null).length);
  const ready = arms.length > 0 && mature.every((count) => count >= READOUT_MIN);
  const results = ready ? compareStrategies(arms.map((arm) => ({ campaigns: [arm.campaign_id!] })), data.measured) : null;
  const best = bestCell(heatmap(data.measured));
  const slots = chosen && chosen.status === "running" ? interleavedSlots(arms.map((arm) => arm.content_type), new Date(), workspace.timezone, best ? best.block * 3 + 1 : 18) : [];

  return (
    <div className="flex flex-col gap-6">
      <p className="max-w-3xl text-sm text-muted-foreground">{t("description")}</p>

      {experiments.data.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("none")}</p>
      ) : (
        <div className="grid min-w-0 gap-6 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <nav aria-label={t("title")} className="min-w-0">
            <ul className="flex flex-col gap-1" data-testid="experiments">
              {experiments.data.map((row) => (
                <li key={row.id}>
                  <Link
                    href={`/${workspace.id}/strategies/experiments?experiment=${row.id}`}
                    aria-current={row.id === chosen?.id ? "page" : undefined}
                    className={cn("flex min-w-0 flex-col rounded-lg px-3 py-2 text-sm", row.id === chosen?.id ? "bg-secondary" : "hover:bg-muted")}
                  >
                    <span className="block truncate font-medium" title={row.name}>
                      {row.name}
                    </span>
                    <span className="text-xs text-muted-foreground">{t(`status.${row.status}`)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
          {chosen && (
            <section aria-labelledby="experiment-title" className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5" data-testid="experiment">
              <div className="flex flex-wrap items-center gap-3">
                <h2 id="experiment-title" className="min-w-0 flex-1 truncate font-medium">
                  {chosen.name}
                </h2>
                <Badge variant="outline">{t(`status.${chosen.status}`)}</Badge>
                {canEdit && chosen.status === "running" && <EndExperiment workspace={workspace.id} experiment={chosen.id} />}
              </div>
              <ul className="flex flex-wrap gap-2">
                {arms.map((arm, index) => (
                  <li key={arm.id} className="flex items-center gap-2 rounded-lg border px-3 py-2 text-sm" data-testid="experiment-arm" data-content-type={arm.content_type}>
                    <ContentTypeBadge type={arm.content_type} label={types(`types.${arm.content_type}`)} />
                    <span className="text-muted-foreground tabular-nums">{mature[index]! >= READOUT_MIN
                        ? t("armMatured", { count: mature[index]! })
                        : t("armCount", { count: mature[index]!, needed: READOUT_MIN })}</span>
                    {arm.campaign_id && (
                      <Link href={`/${workspace.id}/campaigns/${arm.campaign_id}`} className="underline-offset-4 hover:underline">
                        {t("campaign")}
                      </Link>
                    )}
                  </li>
                ))}
              </ul>
              <div className="flex flex-col gap-2">
                <h3 className="text-sm font-medium">{t("readout")}</h3>
                {results ? (
                  <CompareChart names={arms.map((arm) => types(`types.${arm.content_type}`))} colors={arms.map((arm) => CONTENT_TYPE_COLOR[arm.content_type])} results={results} />
                ) : (
                  <p className="text-sm text-muted-foreground" data-testid="readout-waiting">
                    {t("readoutWaiting", {
                      progress: format.list(arms.map((arm, index) => t("armProgress", { type: types(`types.${arm.content_type}`), count: Math.min(mature[index]!, READOUT_MIN) }))),
                    })}
                  </p>
                )}
              </div>
              {slots.length > 0 && (
                <div className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">{t("slots")}</h3>
                  <p className="text-sm text-muted-foreground">{t("slotsHelp")}</p>
                  <ol className="grid gap-1 text-sm sm:grid-cols-2" data-testid="experiment-slots">
                    {slots.map((slot) => (
                      <li key={slot.at.toISOString()} className="flex items-center justify-between gap-3 rounded-md border px-3 py-1.5">
                        <span className="tabular-nums">{format.dateTime(slot.at, { weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: workspace.timezone })}</span>
                        <ContentTypeBadge type={slot.type} label={types(`types.${slot.type}`)} />
                      </li>
                    ))}
                  </ol>
                </div>
              )}
            </section>
          )}
        </div>
      )}

      {canEdit && (
        <ExperimentForm
          workspace={workspace.id}
          defaultLanguage={workspace.defaultLanguage}
          sources={sources.map((source) => ({ id: source.id, title: source.title, url: source.url, factCount: source.factCount }))}
        />
      )}
    </div>
  );
}
