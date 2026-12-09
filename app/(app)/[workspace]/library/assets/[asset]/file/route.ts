import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth/session";
import { assetFileLink } from "@/lib/library/assets";
import { wantsDownload } from "@/lib/library/preview";
import { workspaceIdSchema } from "@/lib/validation";
import { getWorkspace } from "@/lib/workspaces/queries";

/**
 * Sends a member to an image or video from the library: a fresh storage link
 * that works for ten minutes, shown in the browser or, with `?download=1`,
 * saved. Anyone else, and anything from a file that was blocked, failed or is
 * not checked yet, gets a 404.
 */
export async function GET(request: Request, { params }: { params: Promise<{ workspace: string; asset: string }> }) {
  const { workspace: id, asset } = await params;
  if (!workspaceIdSchema.safeParse(id).success) return new NextResponse(null, { status: 404 });
  if (!(await getUser())) return new NextResponse(null, { status: 401 });
  const workspace = await getWorkspace(id);
  const download = wantsDownload(new URL(request.url).searchParams);
  const link = await assetFileLink(workspace.id, asset, { download });
  if (!link) return new NextResponse(null, { status: 404, headers: { "cache-control": "no-store" } });
  return NextResponse.redirect(link, { status: 302, headers: { "cache-control": "no-store" } });
}
