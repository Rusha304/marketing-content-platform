import { getFormatter, getTranslations } from "next-intl/server";
import { CompareChart } from "@/components/strategies/compare-chart";
import { DeleteStrategy, StrategyForm } from "@/components/strategies/strategy-form";
import { Button } from "@/components/ui/button";
import { measurements } from "@/lib/analytics/queries";
import { compareStrategies, StrategyDefinition } from "@/lib/analytics/strategy";
import { CONTENT_TYPES } from "@/lib/analytics/taxonomy";
import { CONTENT_TYPE_COLOR, seriesColors } from "@/lib/ui/palette";
import { createClient } from "@/lib/db/server";
import { getWorkspace } from "@/lib/workspaces/queries";

const MAX = 4;

/**
 * Two to four strategies side by side: saved ones, everything posted, or one
 * content type at a time. Choices live in the URL (?s=…), so a comparison has
 * a link.
 */
export default async function ComparePage({ params, searchParams }: PageProps<"/[workspace]/strategies/compare">) {
  const workspace = await getWorkspace((await params).workspace);
  const query = await searchParams;
  const [t, types, format, data] = await Promise.all([
    getTranslations("strategies"),
    getTranslations("contentTypes"),
    getFormatter(),
    measurements(workspace),
  ]);
  const supabase = await createClient();
  const saved = await supabase.from("strategies").select("id, name, definition").eq("workspace_id", workspace.id).order("created_at");
  if (saved.error) throw new Error("Could not load strategies");
  const canEdit = workspace.role !== "reviewer";

  const presentTypes = CONTENT_TYPES.filter((type) => data.measured.some((item) => item.contentType === type));
  const options = [
    { key: "all", name: t("compare.everything"), definition: {} as StrategyDefinition },
    ...presentTypes.map((type) => ({ key: `type:${type}`, name: types(`types.${type}`), definition: { contentTypes: [type] } as StrategyDefinition, color: CONTENT_TYPE_COLOR[type] })),
    ...saved.data.flatMap((row) => {
      const parsed = StrategyDefinition.safeParse(row.definition);
      return parsed.success ? [{ key: row.id, name: row.name, definition: parsed.data }] : [];
    }),
  ];
  const requested = (Array.isArray(query.s) ? query.s : query.s ? [query.s] : []).slice(0, MAX);
  const chosen = requested.map((key) => options.find((option) => option.key === key)).filter((option): option is (typeof options)[number] => Boolean(option));
  const results = chosen.length >= 2 ? compareStrategies(chosen.map((option) => option.definition), data.measured) : null;
  const times = (value: number | null) => (value === null ? "–" : `${format.number(value, { maximumFractionDigits: 2, minimumFractionDigits: 1 })}×`);
  const percent = (value: number | null) => (value === null ? "–" : format.number(value, { style: "percent", maximumFractionDigits: 1 }));

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="compare-title" className="flex flex-col gap-4 rounded-xl border bg-card p-5">
        <h2 id="compare-title" className="font-medium">
          {t("compare.title")}
        </h2>
        <form method="get" className="flex flex-col gap-3" data-testid="compare-form">
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 text-sm text-muted-foreground">{t("compare.choose")}</legend>
            <div className="flex flex-wrap gap-x-5 gap-y-2">
              {options.map((option) => (
                <label key={option.key} className="flex items-center gap-2 text-sm">
                  <input type="checkbox" name="s" value={option.key} defaultChecked={requested.includes(option.key)} className="accent-primary" />
                  {option.name}
                </label>
              ))}
            </div>
          </fieldset>
          <Button type="submit" variant="outline" className="self-start">
            {t("compare.apply")}
          </Button>
        </form>
        {!results ? (
          <p className="text-sm text-muted-foreground">{t("compare.needTwo")}</p>
        ) : (
          <>
            <CompareChart names={chosen.map((option) => option.name)} colors={seriesColors(chosen.map((option) => ("color" in option ? option.color : undefined)))} results={results} />
            <table className="w-full text-sm" data-testid="compare-table">
              <caption className="sr-only">{t("compare.tableCaption")}</caption>
              <thead>
                <tr className="border-b text-left text-muted-foreground">
                  <th scope="col" className="py-2 pr-3 font-medium">{t("compare.columns.strategy")}</th>
                  <th scope="col" className="hidden py-2 pr-3 text-right font-medium sm:table-cell">{t("compare.columns.n")}</th>
                  <th scope="col" className="hidden py-2 pr-3 text-right font-medium sm:table-cell">{t("compare.columns.maturing")}</th>
                  <th scope="col" className="py-2 pr-3 text-right font-medium">{t("compare.columns.lift")}</th>
                  <th scope="col" className="hidden py-2 pr-3 text-right font-medium md:table-cell">{t("compare.columns.spread")}</th>
                  <th scope="col" className="hidden py-2 pr-3 text-right font-medium md:table-cell">{t("compare.columns.rate")}</th>
                  <th scope="col" className="py-2 text-right font-medium">{t("compare.columns.versus")}</th>
                </tr>
              </thead>
              <tbody>
                {results.map((result, index) => (
                  <tr key={chosen[index]!.key} className="border-b last:border-0" data-testid="compare-result">
                    <th scope="row" className="max-w-28 truncate py-2 pr-3 text-left font-normal sm:max-w-40">{chosen[index]!.name}</th>
                    <td className="hidden py-2 pr-3 text-right tabular-nums sm:table-cell">{format.number(result.n)}</td>
                    <td className="hidden py-2 pr-3 text-right tabular-nums sm:table-cell">{format.number(result.maturing)}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">
                      {times(result.lift)}
                      {result.low !== null && <span className="block text-xs text-muted-foreground">{`${times(result.low)}–${times(result.high)}`}</span>}
                    </td>
                    <td className="hidden py-2 pr-3 text-right tabular-nums md:table-cell">{result.spread ? `${times(result.spread.q1)}–${times(result.spread.q3)}` : "–"}</td>
                    <td className="hidden py-2 pr-3 text-right tabular-nums md:table-cell">{percent(result.engagementRate)}</td>
                    <td className="py-2 text-right tabular-nums">
                      {result.versusFirst ? (
                        <>
                          {t(`recommendations.confidence.${result.versusFirst.confidence}`)}
                          <span className="block text-xs text-muted-foreground">
                            {t("compare.versus", { p: format.number(result.versusFirst.p, { maximumSignificantDigits: 2 }) })}
                          </span>
                        </>
                      ) : (
                        t("compare.first")
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section aria-labelledby="saved-title" className="flex flex-col gap-3 rounded-xl border bg-card p-5">
        <h2 id="saved-title" className="font-medium">
          {t("saved.title")}
        </h2>
        {saved.data.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("saved.none")}</p>
        ) : (
          <ul className="flex flex-col divide-y" data-testid="saved-strategies">
            {saved.data.map((row) => (
              <li key={row.id} className="flex flex-wrap items-center gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1 truncate font-medium">{row.name}</span>
                {canEdit && <DeleteStrategy workspace={workspace.id} strategy={row.id} name={row.name} />}
              </li>
            ))}
          </ul>
        )}
        {canEdit && <StrategyForm workspace={workspace.id} languages={[...new Set(data.measured.map((item) => item.language).filter((tag): tag is string => tag !== null))].sort()} />}
      </section>
    </div>
  );
}
