# Decisions

Choices the spec leaves open, or where current tooling differs from it. Newest
milestone last.

## M0. Scaffold

**TypeScript 6.0, not 7.** `typescript-eslint` supports TypeScript below 6.1, so
7.x would break typed linting. Revisit when that range widens.

**ESLint 9, not 10.** `eslint-config-next` accepts 10, but three plugins it
bundles (`import`, `jsx-a11y`, `react`) do not declare support for it. ESLint 9
is what `create-next-app` installs. It is marked deprecated on npm, so move once
those plugins catch up.

**Node 26.** The active LTS line. Vercel lists 26.x as supported.

**Cache Components off.** The Next.js template turns them on. Nearly every page
here depends on the signed-in user and workspace, so caching is opt-in later if
a page needs it.

**System fonts in the interface.** The template downloads Google Fonts at build
time, which breaks offline builds. The font stack includes Korean system fonts.
Design fonts for exported graphics are bundled in M5.

**shadcn/ui on its default base (Base UI).** The spec names shadcn/ui without
choosing a primitive library. `lucide-react` stays installed because generated
components import it without declaring it. `cn` is shadcn's own class-name
package.

**Tailwind rule without `as: "*.css"`.** The Next.js template still writes that
line, but Tailwind 4.3.5 dropped it because it breaks CSS modules.

**`agentRules: false` in `next.config.ts`.** Stops `next dev` from writing an
`AGENTS.md` into the repository.

**Supabase key names.** Supabase now issues publishable and secret keys. The
spec's `NEXT_PUBLIC_SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` became
`NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` and `SUPABASE_SECRET_KEY`, as the spec
allows.

**Explicit grants.** The first migration revokes the default privileges on new
tables, sequences and functions, so nothing is reachable from the browser until a
migration grants it, in addition to row-level security. This has to live in SQL:
`auto_expose_new_tables` only affects the local stack, and leaves function
execution and TRUNCATE open. Functions used by policies (`is_member`,
`has_role`) or by the job runner (`claim_jobs`) need an explicit
`grant execute`, including to `service_role`.

**Two kinds of database test.** `tests/rls/grants.test.ts` goes through the Data
API as a real user would. `tests/rls/row-level-security.test.ts` uses a direct
connection (`pg`, test-only) to grant everything inside a rolled-back
transaction, because a missing grant would otherwise hide a missing policy.

**Unused local services off.** Realtime, edge functions and analytics are
disabled in `supabase/config.jsonc`. Nothing in the spec uses them.

**Limits and env are separate files.** `lib/config.ts` holds limits and is safe
to import in the browser. `lib/env.ts` is server-only. `lib/env-schema.ts` holds
the schema so it can be unit tested.

**The health check avoids the secret key.** `schema_ready()` can be called by
anyone and returns one boolean. The spec reserves the secret key for the job
runner.

**`workspaces` has no policies yet.** It is closed to browser roles until
membership lands in M1.

**`next-intl` starts in M1.** The M0 status page is English only and is replaced
in M1.

### Checked against official documentation on 1 December 2026

None of these blocks the build. Details that matter later are noted here.

| Topic | Finding | Effect |
| --- | --- | --- |
| Supabase storage | 1 GB is the total for the whole organization, not per project | Two free projects would share it. Quotas stay as specified |
| Supabase database | 500 MB. Official pages disagree on per project or per organization | Treat 500 MB as the total |
| Supabase uploads | 50 MB per file on the free plan | The 50 MB video cap sits exactly on the ceiling |
| Supabase pausing | After about 7 days of low database activity; restorable for up to a year | Not documented whether `pg_cron` counts as activity, so do not rely on it |
| `pg_cron` with `pg_net` | Calling an external endpoint every minute is documented. No page says outright that the free plan includes it, and no restriction was found | Confirm on the hosted project before M2 is accepted there |
| Vault secret | Documented as a subselect on `vault.decrypted_secrets`. The current example uses an `apikey` header; our bearer header is an adaptation | Test locally in M2 |
| Vault in transit | `pg_net` holds the decrypted header in its queue until the request is sent | `CRON_SECRET` must be a dedicated value, never a Supabase key |
| `pg_net` timeout | Docs say 2000 ms, source says 5000 ms | Set it explicitly |
| `cron.job_run_details` | Never cleaned up; a one-minute job adds 1,440 rows a day | Add a cleanup job in M2 |
| Local cron to app | `http://host.docker.internal:3000` | Used for local ticks in M2 |
| Supabase CLI 3 | Commands act on the local stack unless given `--remote` | `db push` alone does not reach the hosted project |
| Next.js 16 | `middleware.ts` is now `proxy.ts`; `next lint` is gone | M1 uses `proxy.ts` |
| Vercel Hobby | 300 s functions; personal or non-commercial use only | As the spec assumes |
| Vercel Hobby cron | Still daily. A newer Schedules feature (beta) allows every 15 minutes | No change: the spec uses `pg_cron` |
| Vercel Hobby data | Terms allow Hobby content to be used for model training unless opted out | Owner to opt out before real data is deployed (M8) |
