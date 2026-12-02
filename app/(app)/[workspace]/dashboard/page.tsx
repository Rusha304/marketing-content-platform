import { getTranslations } from "next-intl/server";
import { Card, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function DashboardPage({ params }: PageProps<"/[workspace]/dashboard">) {
  const workspace = await getWorkspace((await params).workspace);
  const t = await getTranslations();

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">
          {t("dashboard.welcome", { workspace: workspace.name })}
        </h1>
        <p className="text-muted-foreground">
          {t("dashboard.yourRole", { role: t(`roles.${workspace.role}`) })}
        </p>
      </div>
      <Card>
        <CardHeader>
          <CardTitle>{t("dashboard.emptyTitle")}</CardTitle>
          <CardDescription>{t("dashboard.emptyBody")}</CardDescription>
        </CardHeader>
      </Card>
    </>
  );
}
