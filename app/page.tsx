import { Suspense } from "react";
import { checkDatabase, type DatabaseHealth } from "@/lib/db/health";
import { env } from "@/lib/env";

export const dynamic = "force-dynamic";

const databaseMessage: Record<DatabaseHealth, string> = {
  ready: "Connected",
  migrations_missing: "Connected, but migrations have not been applied",
  unreachable: "Cannot be reached. See the server log for the reason.",
};

async function DatabaseStatus() {
  return databaseMessage[await checkDatabase()];
}

export default function Home() {
  const { AI_MOCK, CHANNELS_MOCK } = env();

  const rows = [
    [
      "Database",
      <Suspense key="database" fallback="Checking…">
        <DatabaseStatus />
      </Suspense>,
    ],
    ["AI providers", AI_MOCK ? "Mock mode" : "Live"],
    ["Social channels", CHANNELS_MOCK ? "Mock mode" : "Live"],
  ] as const;

  return (
    <main className="mx-auto flex w-full max-w-xl flex-1 flex-col justify-center gap-8 px-6 py-16">
      <div className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight">
          Marketing Content Platform
        </h1>
        <p className="text-muted-foreground">
          Turn your own marketing material into channel-ready posts.
        </p>
      </div>
      <dl className="divide-y rounded-lg border">
        {rows.map(([label, value]) => (
          <div key={label} className="flex justify-between gap-6 px-4 py-3">
            <dt className="text-muted-foreground">{label}</dt>
            <dd className="text-right font-medium">{value}</dd>
          </div>
        ))}
      </dl>
    </main>
  );
}
