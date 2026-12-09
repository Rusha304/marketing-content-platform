import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth/session";
import { wantsDownload } from "@/lib/library/preview";
import { sourceFileLink } from "@/lib/library/queries";
import { workspaceIdSchema } from "@/lib/validation";
import { getWorkspace } from "@/lib/workspaces/queries";

/**
 * Sends a member to the original uploaded file: a fresh storage link that
 * works for ten minutes. With `?download=1` the file is saved under its
 * original name instead of shown. Anyone else, and any file that was blocked,
 * failed or is not checked yet, gets a 404.
 */
export async function GET(request: Request, { params }: { params: Promise<{ workspace: string; source: string }> }) {
  const { workspace: id, source } = await params;
  if (!workspaceIdSchema.safeParse(id).success) return new NextResponse(null, { status: 404 });
  if (!(await getUser())) return new NextResponse(null, { status: 401 });
  const workspace = await getWorkspace(id);
  const download = wantsDownload(new URL(request.url).searchParams);
  const link = await sourceFileLink(workspace.id, source, { download });
  if (!link) return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
  return NextResponse.redirect(link, { status: 302, headers: { "cache-control": "no-store" } });
}
