import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { Landing } from "@/components/marketing/landing";
import { getUser } from "@/lib/auth/session";
import { LAST_WORKSPACE_COOKIE } from "@/lib/db/proxy";
import { listMyWorkspaces } from "@/lib/workspaces/queries";

export const dynamic = "force-dynamic";

/** Signed out: the product page. Signed in: straight to the last workspace. */
export default async function Home() {
  if (!(await getUser())) return <Landing />;
  const workspaces = await listMyWorkspaces();
  // Someone removed from every workspace, or who signed up through an invite
  // they have not accepted yet, starts a workspace of their own.
  if (workspaces.length === 0) redirect("/workspaces/new");

  const last = (await cookies()).get(LAST_WORKSPACE_COOKIE)?.value;
  const target = workspaces.find((w) => w.id === last) ?? workspaces[0];
  redirect(`/${target?.id}/dashboard`);
}
