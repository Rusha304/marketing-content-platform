import { checkDatabase } from "@/lib/db/health";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

export async function GET() {
  const database = await checkDatabase();
  return Response.json(
    // The mock flag lets the end-to-end tests refuse a server that would call
    // real AI models.
    { database, aiMock: env().AI_MOCK },
    {
      status: database === "ready" ? 200 : 503,
      headers: { "cache-control": "no-store" },
    },
  );
}
