import { ShieldOffIcon } from "lucide-react";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { getTranslations } from "next-intl/server";
import { Button, buttonVariants } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/db/server";
import { isBlockedReason } from "@/lib/workspaces/access";
import { listMyWorkspaces } from "@/lib/workspaces/queries";
import { workspaceIdSchema } from "@/lib/validation";

/**
 * Where a workspace sends someone whose access was taken away: suspended,
 * sessions ended, a session signed out elsewhere, a sign-in the workspace's
 * policy does not accept, or one turned off at Google or Microsoft. It says
 * which, and offers the way back that exists.
 */
export default async function AccessPage({ params }: PageProps<"/access/[workspace]">) {
  const { workspace } = await params;
  if (!workspaceIdSchema.safeParse(workspace).success) notFound();
  await requireUser(`/${workspace}/dashboard`);
  const supabase = await createClient();
  // Quiet: the request that sent the person here already logged the attempt.
  const { data } = await supabase.rpc("my_access", { ws: workspace, quiet: true });
  const access = data as { ok?: boolean; reason?: string; providers?: string[] } | null;
  if (access?.ok) redirect(`/${workspace}/dashboard`);
  const reason = access?.reason;
  if (!isBlockedReason(reason)) notFound();

  const t = await getTranslations();
  // In the order the sign-in page offers them.
  const accepted = access?.providers ?? ["google", "azure"];
  const providers = (["google", "azure"] as const)
    .filter((provider) => accepted.includes(provider))
    .map((provider) => t(`providers.${provider}`))
    .join(t("access.or"));
  // Another workspace can still be open to a suspended member; a session that fails here may reach none.
  const others = reason === "suspended" ? (await listMyWorkspaces()).filter((item) => item.id !== workspace) : [];

  const [title, body] = (() => {
    switch (reason) {
      case "suspended":
        return [t("access.suspendedTitle"), t("access.suspendedBody")];
      case "session_ended":
        return [t("access.endedTitle"), t("access.endedBody")];
      case "session_missing":
        return [t("access.missingTitle"), t("access.missingBody")];
      case "idp_revoked":
        return [t("access.revokedTitle"), t("access.revokedBody")];
      case "reauth_required":
        return [t("access.reauthTitle"), t("access.reauthBody")];
      case "domain_not_allowed":
      case "tenant_not_allowed":
        return [t("access.domainTitle"), t("access.domainBody", { providers })];
      default:
        return [t("access.ssoTitle", { providers }), t("access.ssoBody", { providers })];
    }
  })();

  return (
    <main id="main" className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-6 px-6 py-16" data-testid="access-blocked" data-reason={reason}>
      <span className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
        <ShieldOffIcon aria-hidden className="size-5" />
      </span>
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-medium tracking-tight text-balance">{title}</h1>
        <p className="text-muted-foreground text-pretty">{body}</p>
      </div>
      {reason === "suspended" ? (
        <div className="flex flex-col gap-3">
          {others.length > 0 && (
            <nav aria-label={t("access.otherWorkspaces")} className="flex flex-col gap-2">
              <h2 className="text-sm font-medium">{t("access.otherWorkspaces")}</h2>
              <ul className="flex flex-col divide-y rounded-lg border">
                {others.map((item) => (
                  <li key={item.id}>
                    <Link href={`/${item.id}/dashboard`} className="block px-3 py-2 text-sm hover:bg-muted/60">
                      {item.name}
                    </Link>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          <Link href="/workspaces/new" className={buttonVariants({ variant: "outline", className: "self-start" })}>
            {t("access.newWorkspace")}
          </Link>
        </div>
      ) : (
        <form action={signOut}>
          <input type="hidden" name="next" value={`/${workspace}/dashboard`} />
          <Button type="submit">{t("access.signInAgain")}</Button>
        </form>
      )}
    </main>
  );
}
