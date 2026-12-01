# Marketing Content Platform

A web app where a business uploads its own marketing material, describes a
campaign, and gets channel-ready posts with branded graphics it can edit,
approve, and publish or schedule.

Built with Next.js, Supabase and Tailwind. It runs on free tiers, and runs
offline with no API keys in mock mode.

## Requirements

- Node.js 26 (see `.nvmrc`)
- pnpm 12: `npm install -g pnpm@12`
- Docker, running, for local Supabase

## Run it locally

```bash
pnpm install
pnpm db:start     # first run downloads the Supabase images
pnpm env:local    # writes .env.local from the running stack
pnpm dev
```

Open <http://localhost:3000>. The page shows whether the database is reachable
and whether mock mode is on. `GET /api/health` returns the same database check.

Supabase Studio is at <http://127.0.0.1:54323> and test emails land at
<http://127.0.0.1:54324>.

`pnpm env:local` only fills in the three Supabase values. It leaves everything
else in `.env.local` alone and refuses to replace values that differ from the
local ones, such as a hosted project's keys, unless you pass `--force`.

## Mock mode

`AI_MOCK=1` and `CHANNELS_MOCK=1` are on by default in `.env.example`. With
both set, no AI provider or social network is called.

## Checks

| Command          | What it runs                                      |
| ---------------- | ------------------------------------------------- |
| `pnpm lint`      | ESLint, zero warnings allowed                     |
| `pnpm typecheck` | Route type generation and `tsc`                   |
| `pnpm test`      | Unit tests                                        |
| `pnpm test:rls`  | Grant and row-level security tests, local only     |
| `pnpm test:e2e`  | Playwright, in mock mode                          |

Before the first end-to-end run: `pnpm exec playwright install chromium`.

## Database changes

1. Add a file under `supabase/migrations/`. Enable row-level security on every
   new table and grant access explicitly: nothing is exposed by default.
2. `pnpm db:reset` rebuilds the local database from the migrations. It deletes
   local data.
3. `pnpm db:types` regenerates `lib/db/types.ts`. CI fails if it is out of date.

## Hosted Supabase

Supabase pauses a free project after about a week of low database activity. To
restore it, open the paused project in the Supabase dashboard and choose Resume
project. A paused project can be restored for up to a year. Deployment steps will
be added with the deployment milestone.
