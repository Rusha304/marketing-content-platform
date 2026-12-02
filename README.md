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

Open <http://localhost:3000> and create an account. Your first workspace is
created when you first sign in. `GET /api/health` reports whether the database
is reachable and migrated.

Supabase Studio is at <http://127.0.0.1:54323>. Emails, such as magic links,
are not delivered locally; they land in Mailpit at <http://127.0.0.1:54324>.

Changes to `supabase/config.jsonc` or `supabase/templates/` take effect after
`pnpm db:stop && pnpm db:start`.

## Sign-in and workspaces

- Sign up with email and password, or sign in with a magic link.
- Owners invite people from Settings > Members. The invite link works for 7
  days, only for the invited address. With `RESEND_API_KEY` set it is also
  emailed; either way the owner can copy it.
- Roles: owners manage members and settings; editors create content; reviewers
  comment and approve. A workspace always keeps at least one owner.
- The interface is in English and Korean. It follows the browser until you pick
  a language.

`pnpm env:local` only fills in the three Supabase values. It leaves everything
else in `.env.local` alone and refuses to replace values that differ from the
local ones, such as a hosted project's keys, unless you pass `--force`.

## Library

Upload PDF, PPTX, DOCX, PNG, JPG, WebP, MP4 or MOV files, or add a web page, as
facts, a style reference, or images and video only. Each item is processed in
the background: text is read page by page, embedded, and facts are pulled out
for review. Facts can be confirmed, rejected or corrected, and show the page
they came from.

Background work runs through a job queue. Locally the database calls
`/api/jobs/tick` every minute, and new work also starts it straight away. For
that, `.env.local` needs `CRON_SECRET` and `JOBS_TICK_URL`, which
`pnpm env:local` fills in for local use.

If `pnpm dev` starts reloading pages endlessly (usually after `next.config.ts`
changes or a production build), its build cache is stale: stop it, delete
`.next/dev`, and start it again.

## Mock mode

`AI_MOCK=1` and `CHANNELS_MOCK=1` are on by default in `.env.example`. With
both set, no AI provider or social network is called; rule-based stand-ins
read prices, discounts, dates and contacts from the text instead.

To use real models, set `AI_MOCK=0`, add at least `GOOGLE_GENERATIVE_AI_API_KEY`
and set the chains, for example:

```
AI_CHAIN_EXTRACT=google:gemini-3.5-flash-lite,google:gemini-3.6-flash
AI_CHAIN_VISION=google:gemini-3.5-flash-lite,google:gemini-3.6-flash
AI_CHAIN_DOCUMENT=google:gemini-3.6-flash,google:gemini-3.5-flash-lite
EMBEDDING_MODEL=gemini-embedding-2
EMBEDDING_DIM=768
```

Model ids change often; check the provider's model list before relying on these.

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
