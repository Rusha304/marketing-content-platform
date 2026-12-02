import "server-only";
import { getTranslations } from "next-intl/server";
import { createClient } from "@/lib/db/server";
import { safeNextPath } from "@/lib/validation";

/**
 * Runs once after any sign-in and returns where to go. A first workspace is
 * created here, unless the person is on their way to accept an invite.
 * Called from POST actions and the email-link route, never from a page render.
 */
export async function afterSignIn(rawNext: unknown): Promise<string> {
  const next = safeNextPath(rawNext);
  if (next.startsWith("/invite/")) return next;

  const t = await getTranslations("workspace");
  const supabase = await createClient();
  const { data: workspace, error } = await supabase.rpc("ensure_workspace", {
    default_name: t("defaultName"),
  });
  if (error || !workspace) {
    console.error("Could not prepare a workspace:", error?.code, error?.message);
    return "/login?error=unexpected";
  }
  return next === "/" ? `/${workspace}/dashboard` : next;
}
