import { getTranslations } from "next-intl/server";
import { CreateWorkspaceForm } from "@/components/app/simple-forms";
import { requireUser } from "@/lib/auth/session";

export default async function NewWorkspacePage() {
  await requireUser("/workspaces/new");
  const t = await getTranslations("workspace");
  return (
    <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 py-16">
      <h1 className="text-2xl font-semibold tracking-tight">{t("newTitle")}</h1>
      <p className="text-muted-foreground">{t("newDescription")}</p>
      <CreateWorkspaceForm />
    </main>
  );
}
