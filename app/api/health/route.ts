import { checkDatabase } from "@/lib/db/health";

export const dynamic = "force-dynamic";

export async function GET() {
  const database = await checkDatabase();
  return Response.json(
    { database },
    {
      status: database === "ready" ? 200 : 503,
      headers: { "cache-control": "no-store" },
    },
  );
}
