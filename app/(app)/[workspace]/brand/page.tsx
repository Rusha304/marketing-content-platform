import "@/components/design/brand-fonts";
import { getTranslations } from "next-intl/server";
import { BrandEditor } from "@/components/brand/brand-editor";
import { LogoPanel } from "@/components/brand/logo-panel";
import { AutoRefresh } from "@/components/library/auto-refresh";
import { getBrandKit } from "@/lib/brand/queries";
import { env } from "@/lib/env";
import { getWorkspace } from "@/lib/workspaces/queries";

export default async function BrandPage({ params }: PageProps<"/[workspace]/brand">) {
  const workspace = await getWorkspace((await params).workspace);
  const [kit, t] = await Promise.all([getBrandKit(workspace.id), getTranslations("brand")]);
  const canEdit = workspace.role === "owner";

  return (
    <>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground">{t("description")}</p>
      </div>
      {(!canEdit || !kit.saved) && (
        <div className="flex flex-col gap-1 text-sm text-muted-foreground">
          {!canEdit && <p>{t("ownerOnly")}</p>}
          {!kit.saved && <p data-testid="kit-not-saved">{t("notSaved")}</p>}
        </div>
      )}

      <AutoRefresh active={kit.logo.state === "processing"} />

      <BrandEditor
        workspace={workspace.id}
        canEdit={canEdit}
        colors={kit.colors}
        fonts={kit.fonts}
        voiceNotes={kit.voiceNotes}
        logoUrl={kit.logo.state === "ready" ? kit.logo.url : null}
        logoPanel={
          <LogoPanel
            workspace={workspace.id}
            publicKey={env().NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY}
            logo={kit.logo}
            canEdit={canEdit}
          />
        }
      />
    </>
  );
}
