import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AcceptInviteForm } from "@/components/app/simple-forms";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { signOut } from "@/lib/auth/actions";
import { requireUser } from "@/lib/auth/session";
import { createClient } from "@/lib/db/server";

export default async function InvitePage({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const user = await requireUser(`/invite/${token}`);
  const t = await getTranslations();

  const valid = /^[0-9a-f]{64}$/.test(token);
  const supabase = await createClient();
  const { data } = valid
    ? await supabase.rpc("get_invitation", { invite_token: token })
    : { data: [] };
  const invitation = data?.[0];
  const usable = invitation && !invitation.expired && !invitation.accepted;

  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center gap-4 px-6 py-16">
      {!usable ? (
        <>
          <Alert variant="destructive" role="alert">
            <AlertDescription>{t("invite.invalid")}</AlertDescription>
          </Alert>
          <Link href="/" className={buttonVariants({ variant: "outline", className: "self-start" })}>
            {t("notFound.home")}
          </Link>
        </>
      ) : (
        <>
          <h1 className="text-2xl font-semibold tracking-tight">
            {t("invite.title", { workspace: invitation.workspace_name })}
          </h1>
          <p className="text-muted-foreground">
            {t("invite.body", { role: t(`roles.${invitation.role}`) })}
          </p>
          {invitation.email.toLowerCase() === user.email.toLowerCase() ? (
            <AcceptInviteForm token={token} />
          ) : (
            <>
              <Alert role="alert">
                <AlertDescription>
                  {t("invite.wrongAccount", { email: invitation.email, current: user.email })}
                </AlertDescription>
              </Alert>
              <form action={signOut}>
                <input type="hidden" name="next" value={`/invite/${token}`} />
                <Button type="submit" variant="outline">
                  {t("auth.signOut")}
                </Button>
              </form>
            </>
          )}
        </>
      )}
    </main>
  );
}
