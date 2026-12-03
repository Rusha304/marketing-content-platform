import { getTranslations } from "next-intl/server";
import { StrategyTabs } from "@/components/strategies/strategy-tabs";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function StrategiesLayout({ children, params }: LayoutProps<"/[workspace]/strategies">) {
  const workspace = await getWorkspace((await params).workspace);
  const t = await getTranslations("strategies");
  return (
    <>
      <div className="flex max-w-3xl flex-col gap-1">
        <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("description")}</p>
        <p className="text-sm text-muted-foreground">{t("correlation")}</p>
      </div>
      <StrategyTabs workspace={workspace.id} />
      {children}
    </>
  );
}
