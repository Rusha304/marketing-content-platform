import { getTranslations } from "next-intl/server";
import { GeneralForm } from "@/components/settings/general-form";
import { timeZoneOptions } from "@/lib/validation";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function GeneralSettingsPage({ params }: PageProps<"/[workspace]/settings">) {
  const workspace = await getWorkspace((await params).workspace);
  const t = await getTranslations("settings");
  return (
    <section className="flex flex-col gap-4">
      <p className="text-muted-foreground">{t("generalDescription")}</p>
      <GeneralForm
        workspace={workspace}
        canEdit={workspace.role === "owner"}
        timeZones={timeZoneOptions()}
      />
    </section>
  );
}
