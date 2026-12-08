import { getTranslations } from "next-intl/server";
import { SessionList } from "@/components/account/session-list";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { mySessions } from "@/lib/account/queries";
import { signOutEverywhere } from "@/lib/account/actions";
import { requireUser } from "@/lib/auth/session";

export default async function SessionsPage({ searchParams }: PageProps<"/account/sessions">) {
  await requireUser("/account/sessions");
  const [sessions, t, params] = await Promise.all([mySessions(), getTranslations("sessions"), searchParams]);

  return (
    <main id="main" className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-6 py-12">
      <div className="flex flex-col gap-2">
        <h1 className="text-2xl font-medium tracking-tight">{t("title")}</h1>
        <p className="text-muted-foreground text-pretty">{t("description")}</p>
      </div>
      {params.error === "signOutFailed" && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{t("signOutFailed")}</AlertDescription>
        </Alert>
      )}
      {/* The time the page was made, so "2 hours ago" reads the same on the server and in the browser. */}
      <SessionList sessions={sessions} now={new Date().toISOString()} />
      <section className="flex flex-col items-start gap-2 border-t pt-6">
        <form action={signOutEverywhere}>
          <Button type="submit" variant="outline">
            {t("everywhere")}
          </Button>
        </form>
        <p className="text-sm text-muted-foreground">{t("everywhereHelp")}</p>
      </section>
    </main>
  );
}
