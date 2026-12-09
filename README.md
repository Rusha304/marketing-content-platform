# Aurelle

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
pnpm db:reset     # once, so the database's scheduler gets the values above
pnpm dev
```

Open <http://localhost:3000> and create an account. Your first workspace is
created when you first sign in. `GET /api/health` reports whether the database
is reachable and migrated.

Supabase Studio is at <http://127.0.0.1:54323>. Emails, such as magic links,
are not delivered locally; they land in Mailpit at <http://127.0.0.1:54324>.

Changes to `supabase/config.jsonc` or `supabase/templates/` take effect after
`pnpm db:stop && pnpm db:start`.

## Demo data

`pnpm seed:demo` fills the local database with a demo bakery workspace in
mock mode (a campaign in English and Korean, posts in review, approved and
scheduled, connected test accounts), with an owner and a reviewer to sign in
as. See `docs/demo.md`; it is for a local database only.

## Sign-in and workspaces

- Sign up with email and password, or sign in with a magic link.
- Owners invite people from Settings > Members. The invite link works for 7
  days, only for the invited address. With `RESEND_API_KEY` set it is also
  emailed; either way the owner can copy it.
- Roles: owners manage members and settings; editors create content; reviewers
  comment and approve. A workspace always keeps at least one owner.
- The interface is in English and Korean. It follows the browser until you pick
  a language.

`pnpm env:local` fills in the three Supabase values, plus `CRON_SECRET`,
`JOBS_TICK_URL` and `URL_FETCH_ALLOW_LOCAL` when they are empty. It leaves
everything else in `.env.local` alone and refuses to replace values that differ
from the local ones, such as a hosted project's keys, unless you pass `--force`.

Owners see who did what (approvals, schedules, publishing, cancellations,
connected and disconnected accounts, member changes) in Settings > Activity.

## Library

Upload PDF, PPTX, DOCX, PNG, JPG, WebP, MP4 or MOV files, or add a web page, as
facts, a style reference, or images and video only. Each item is processed in
the background: text is read page by page, embedded, and facts are pulled out
for review. Facts can be confirmed, rejected or corrected, and show the page
they came from.

Every fact is then checked again on its own: its value must be written in the
text it came from, a second reading of that text must agree (a model with
`AI_CHAIN_CROSSCHECK` set, otherwise a rule-based pass over prices,
discounts, dates and contacts), and the same subject with another value in
another source is a conflict. The Facts page lists them by what is left to
do: **Needs a person** (every price, discount and date, and anything the
checks did not agree on), **In use** (agreed facts the AI may already use,
listed for review), **Confirmed** and **Rejected**. Conflicts are shown side
by side with "Use this value". Generation uses only confirmed facts and
agreed ones that need no person.

Each workspace has 300 MB of storage. Files count by their real size, checked
after upload; a refused file is removed and stops counting. Deleting an item
frees its space at once; its stored files are removed by the job runner a few
hours later.

Background work runs through a job queue. Locally the database calls
`/api/jobs/tick` every minute, and new work also starts it straight away. The
database reads the tick's address and secret (`JOBS_TICK_URL`, `CRON_SECRET`)
from Vault, which is filled from `.env.local` when the database is reset; that
is why `pnpm db:reset` follows the first `pnpm env:local`.

If `pnpm dev` starts reloading pages endlessly (usually after `next.config.ts`
changes or a production build), its build cache is stale: stop it, delete
`.next/dev`, and start it again.

## Brand

The Brand page holds the workspace's logo, five colours, heading and body
fonts, and voice notes, with a preview of a sample post in four sizes. Every
member sees the kit; only owners can change it. A logo is uploaded through the
library and appears once it has been checked. Library > Assets lists images
and videos with their descriptions, which owners and editors can edit and
anyone can search.

The fonts are installed as packages (see `docs/decisions.md`), so builds need
no network for fonts.

## Campaigns

Campaigns > New campaign takes a name, audience, objective, desired action,
link, key message, languages, channels and the fact sources to use. The posts
are written in the background: the first language, then each further language
written natively, then checked. A detail the sources do not give (an end date,
say) shows as a chip in the copy and a flag, which says so when the sources do
give it but a person has not confirmed it yet; once they have, Write the posts
again uses it; supplying it fills every post that
has the chip, each in its own language, and can save it as a confirmed fact for
this campaign. Every number, price, date and link must come from a fact the
post cites, the campaign form, or a value someone supplied, or it is flagged;
with a real model, statements the facts do not support ("award-winning", say)
are flagged too. A post that is too long for its channel is shortened once,
then flagged. A post can be rewritten to an instruction such as "shorter, more
formal".

With real models, drafting reads `AI_CHAIN_DRAFT` and the statement check
`AI_CHAIN_VERIFY`; flash-lite first works best (see `docs/decisions.md`).

### Languages

English, Korean, Spanish, Japanese, Simplified Chinese and Hindi are written
natively, in mock mode too; other languages can be added as tags such as
pt-BR. A campaign has at most five. Each language's prices, discounts and
dates are checked in that language's own forms (1.299,99 €, 1,299円, 8折,
₹1,29,999). A campaign in two or more languages has a Languages tab: up to
three languages side by side for one channel, with each post's length,
sentences, emoji, hashtags and register, the notes on why each was written
that way, and how each language wrote the same facts.

## Graphics

Every post has a graphic built from its copy and the brand kit, shown on its
card in the campaign. Edit graphic opens the editor: pick a template, select a
layer on the canvas or in the list, drag to move it, use the handles to resize
it, double-click text to type, change colours within the brand palette, swap
the photo from the asset library, reorder or hide layers, and undo or redo.
Each size (square, portrait, landscape, story) keeps its own layout edits;
text and photo changes apply to every size. Download gives any one size, or a
zip of every slide in every size, as JPEGs at the pixel sizes in
`lib/channels/specs.ts`. Text typed into a graphic is checked like the post's
copy.

## Review and approval

Each post card links to its review page: the post as its channel would show
it, with switching between languages and channels, the items still to check,
comments and approved versions. Owners and editors edit the copy in place and
submit it; owners and reviewers ask for changes or approve. Approval is
refused while anything is still to check, and in a team nobody approves a post
they submitted (a workspace's only member approves directly). Approving locks
a version, with a content hash, and the approver's browser exports its images
for publishing. Editing an approved post asks first and makes a new version on
its next approval. The bell in the header shows unread notifications; with
`RESEND_API_KEY` set, review steps are emailed too.

## Publishing

Owners connect accounts in Settings > Accounts: Bluesky with a handle and an
app password, LinkedIn (personal profile), Instagram (professional account)
and Facebook Pages through their own sign-in pages. An approved post's review
page schedules it to an account, or publishes it now, and shows each result
with a link to the live post. The calendar shows everything scheduled and
published in the workspace's time zone, by month or week, filtered by
campaign, channel and status; drag a scheduled post to another day or hour to
move it. Every post also has an export pack (copy the text, download the
images) for posting by hand anywhere.

What each channel needs from its owner, and the redirect URLs to register,
are listed under "Connecting channels" below.

## Content types

A campaign can ask for one kind of post: informative, entertaining,
inspirational, promotional, announcement, behind the scenes, social proof or
interactive, with an optional tone. The writer follows that kind's guidance
in every language; a funny post still keeps every fact exactly. Every post,
and every imported video, is also labelled by a classifier (rules per
language in mock mode). Owners and editors can correct a label, and a
person's choice is never overwritten. Approval rules can name content types.

## Analytics

The Analytics page shows views and engagement for what was published from
here, and for the videos imported from connected Instagram and Facebook
accounts. Filter by dates, account, content type, language, media kind and
campaign. It shows:
- totals against the previous period;
- views over time by content type;
- typical results per type, with how many items each rests on;
- the best day and hour;
- a leaderboard.

Every chart has a sentence saying what it shows and a table view, and the
page downloads as CSV. Accounts sync every six hours, after each post goes
out (an hour, a day and a week later), and on "Sync now". Bluesky has no view
counts, so its posts are measured by engagements; LinkedIn shows "Metrics not
available". In mock mode, each mock account gets a fixed set of demo videos
(36 on Instagram, 24 on Facebook) with planted differences to find.

## Strategies

The Strategies page has three tabs:
- **Recommendations:** "do more", "do less" and "try this", worked out
  nightly from items at least 14 days old. Each card shows its numbers and
  how sure they are, and opens a new campaign set up to follow it.
- **Compare:** two to four approaches side by side, by content type, media
  kind, language, channel, weekday, time of day, tone or campaign.
- **Experiments:** one campaign per content type from the same brief, read
  out once each has enough results.

Results are compared with the account's own usual views. Fewer than five
items give "Not enough data", and every comparison says it shows what went
with better results, not what caused them.

## Connecting channels

Set `CHANNELS_MOCK=0` and `TOKEN_ENCRYPTION_KEY` (32 random bytes, base64:
`openssl rand -base64 32`) on the server, then for each channel you want
(notes on each API are in `docs/platforms/`):

- **Bluesky.** Nothing to register. In the Bluesky app create an app password
  (Settings > Privacy and security > App passwords), then in Settings >
  Accounts enter the handle and that app password. Posts are public at once;
  use a test account.
- **LinkedIn (personal profile).** Create an app at
  https://www.linkedin.com/developers/apps, add the products "Sign In with
  LinkedIn using OpenID Connect" and "Share on LinkedIn", and add the redirect
  URL `<APP_URL>/api/oauth/linkedin/callback` (HTTPS). Set
  `LINKEDIN_CLIENT_ID` and `LINKEDIN_CLIENT_SECRET`. Tokens last 60 days and
  cannot be renewed automatically: the owners are told a week before, and
  connect again.
- **Instagram (professional account).** In a Business-type Meta app, add the
  Instagram product, open "API setup with Instagram login", note the
  **Instagram** app id and secret (not the Meta app's), add the permission
  `instagram_business_content_publish`, and add the redirect URL
  `<APP_URL>/api/oauth/instagram/callback` under Business login settings
  (Meta also asks for a deauthorize and a data deletion URL; the app's privacy
  page will do while testing). Add your own professional account to the app.
  Set `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`. Instagram fetches images
  from a public URL, so this works only with the hosted Supabase project, not a
  local one.
- **Facebook Page.** In the same kind of Meta app, add the use case "Manage
  everything on your Page" with `pages_manage_posts` and
  `pages_read_engagement`, add the redirect URL
  `<APP_URL>/api/oauth/facebook/callback` to Facebook Login, and give your
  account a role on the app with a test Page. Set `META_APP_ID` and
  `META_APP_SECRET`. Each Page you share becomes an account.

Until App Review, Meta apps only work for people with a role on the app,
which is enough to test with your own accounts.

For analytics, also add `instagram_business_manage_insights` (Instagram) and
`read_insights` (Facebook Page), then press "Turn on analytics" on the
accounts page. Accounts connected without them still publish.

## Security and access

Owners see everything below under **Security**. It starts with a checklist
of what is in place and links each gap to where to close it.
- **Files, links and text from sources are checked before anything reads
  them:**
  - Office files with macros, OLE objects or remote templates are refused,
    as are PDFs with scripts, launch actions or embedded files, zip bombs,
    and images too large to decode safely;
  - links that imitate the business's own domains, hide a user name or use
    unsafe schemes are blocked;
  - text that tries to instruct the AI is held back from every model until
    an owner releases it.
- **Every refusal is logged,** whether a file was blocked or someone tried
  something their role or a rule does not allow. High-severity events
  notify owners in the app, and by email when Resend is set up (at most one
  digest every ten minutes). The log downloads as CSV.
- **Approval rules** (Settings > Approval rules) reserve posts for owners:
  by what they state (a price, a discount, a date), channel, objective,
  language or content type.
- **Access can be taken away at once.** Owners suspend a member, end a
  member's sessions, or remove them, and choose what happens to the posts
  they scheduled and the accounts they connected. Anyone can see and end
  their own sessions under Your sessions, or sign out everywhere. Every
  membership check needs a live session, so a signed-out device stops at
  its next request.
- **Sign-in policy.** A workspace can require Google or Microsoft sign-in,
  keep it to its domain or Microsoft tenant, ask everyone to sign in again
  after some hours, and lose anyone the provider cuts off within 15
  minutes. Setup: `docs/sso.md`. In mock mode, "Google (demo)" and
  "Microsoft (demo)" stand in for both.

## Mock mode

`AI_MOCK=1` and `CHANNELS_MOCK=1` are on by default in `.env.example`. With
both set, no AI provider or social network is called; rule-based stand-ins
read prices, discounts, dates and contacts from the text instead.

To use real models, set `AI_MOCK=0`, add `GOOGLE_GENERATIVE_AI_API_KEY` (it
always reads PDFs and video and makes the embeddings) and, for the best
results, `OPENROUTER_API_KEY`. Then set the chains. Each lists models in order;
the next one answers when one fails or is busy, and free Gemini comes last.

```
# Paid models through OpenRouter, each with free Gemini as the last fallback.
AI_CHAIN_DRAFT=openrouter:anthropic/claude-sonnet-5.5,openrouter:anthropic/claude-haiku-5.5,google:gemini-3.5-flash-lite
AI_CHAIN_DESIGN=openrouter:anthropic/claude-haiku-5.5,openrouter:openai/gpt-6-luna,google:gemini-3.5-flash-lite
AI_CHAIN_REVIEW=openrouter:google/gemini-3.8-flash,openrouter:anthropic/claude-haiku-5.5,google:gemini-3.6-flash
AI_CHAIN_EXTRACT=openrouter:anthropic/claude-haiku-5.5,openrouter:google/gemini-3.8-flash,google:gemini-3.5-flash-lite
AI_CHAIN_CROSSCHECK=openrouter:openai/gpt-6-luna,openrouter:z-ai/glm-5.3-flash,google:gemini-3.5-flash-lite
AI_CHAIN_VISION=openrouter:google/gemini-3.5-flash-lite,openrouter:google/gemini-3.1-flash-lite,google:gemini-3.5-flash-lite
AI_CHAIN_VERIFY=openrouter:openai/gpt-6-luna,openrouter:z-ai/glm-5.3-flash,google:gemini-3.5-flash-lite
AI_CHAIN_IMAGE=openrouter:google/gemini-3.1-flash-lite-image,openrouter:recraft/recraft-v4.1-flash
# Google only: scanned PDFs and video, and embeddings.
AI_CHAIN_DOCUMENT=google:gemini-3.5-flash-lite,google:gemini-3.6-flash
EMBEDDING_MODEL=gemini-embedding-2
EMBEDDING_DIM=768
```

What each chain does:

| Chain | Job |
| --- | --- |
| `AI_CHAIN_DRAFT` | Writes the posts and the words for each graphic, and polishes what the review sends back |
| `AI_CHAIN_DESIGN` | The art director: template, colours, fonts, decoration and photo for each post |
| `AI_CHAIN_REVIEW` | Reviews each post's copy and finished graphic together; takes several images |
| `AI_CHAIN_EXTRACT` | Reads facts from the material |
| `AI_CHAIN_CROSSCHECK` | A second reading of the facts, by a different model family |
| `AI_CHAIN_VISION` | Describes and tags images and reads the brand's colours from its logo |
| `AI_CHAIN_VERIFY` | Light work: claim checks, labels, campaign suggestions, a second opinion on suspicious text |
| `AI_CHAIN_IMAGE` | Illustrations for posts without a photo, and abstract backgrounds, in the brand's colours (never text, products, people or logos); optional. With `AI_FINISHED_POSTS=1`, also the lead post's finished design, its other sizes and the clean plates |

`AI_FINISHED_POSTS=1` (off by default) has the image model make each
campaign's lead post as a finished design: the art director writes a
creative brief, the image model makes three options with the real product,
the logo and up to three style references attached, the reviewer keeps the
best, and the app rebuilds it as editable layers with the real product, logo
and words. Anything that fails keeps the art director's layout. It needs an
image model that takes reference images, such as
`AI_CHAIN_IMAGE=openrouter:google/gemini-3-pro-image,openrouter:qwen/qwen-image-3-pro`,
and a daily budget that allows about eight images per campaign.

On OpenRouter, only providers that support the JSON answer format and keep no
data are used. In its settings, set a spending limit on the key and turn off
"allow training". `AI_DAILY_BUDGET_USD` (default 2) caps what one workspace's
calls may cost a day; beyond it, chains skip OpenRouter and use free Gemini.

The models above are a starting point, checked against OpenRouter's list on
7 December 2026: model ids and prices change often. Compare candidates with
`EVAL_MODELS=openrouter pnpm test:evals` (and plain `pnpm test:evals` for free
Gemini): it prints the reviewer's scores and the time each campaign took.

### The AI pipeline

Every new post goes through these steps before anyone sees it; the campaign
page shows them as they happen:

1. **Writing.** A creative idea per post, then the caption and short words for
   the graphic, from the facts the owner kept on.
2. **Designing.** The art director composes each post's layout from building
   blocks (photo frame and place, page, words, headline style, motif, badge,
   button), adds an illustration when there is no photo, and picks colours and
   fonts; no two posts in a campaign share a layout.
3. **Reviewing.** The job runner draws each post at review size
   (`REVIEW_PREVIEWS=server`, the default), with no page open; an open
   campaign page draws a post the server could not (`browser` leaves it all
   to the page). The reviewer reads the copy and the images together.
4. **Polishing.** What the review found is fixed (words by the writer, design
   by the art director) and reviewed again, at most twice. A post that still
   fails is shown with the problems flagged for a person.

The rule checks still run around every AI step: a price or number no
confirmed fact backs, or a detail the owner left out, is flagged whatever the
AI wrote.

## Checks

| Command           | What it runs                                                                                          |
| ----------------- | ----------------------------------------------------------------------------------------------------- |
| `pnpm lint`       | ESLint, zero warnings allowed                                                                         |
| `pnpm typecheck`  | Route type generation and `tsc`                                                                       |
| `pnpm test`       | Unit tests, in mock mode                                                                              |
| `pnpm test:rls`   | Against local Supabase, in mock mode: grants, row-level security, storage, ingestion and the job runner |
| `pnpm test:e2e`   | Playwright, in mock mode                                                                              |
| `pnpm test:evals` | On demand only: real material through the real AI models; needs `GOOGLE_GENERATIVE_AI_API_KEY` (and `OPENROUTER_API_KEY` with `EVAL_MODELS=openrouter`) |

Before the first end-to-end run: `pnpm exec playwright install chromium`.

`pnpm test:e2e` reuses a dev server already running on port 3000, and stops at
once if that server is not in mock mode. `pnpm test:rls` and `pnpm test:e2e`
both serve test pages on port 3999 and share the local database, so run them
one after the other, not together. `pnpm test:rls` also runs due jobs from
every workspace in the local database.

`pnpm test:evals` claims its own jobs as it goes, but a dev server's minute
tick can occasionally take one first and process it in mock mode, and the
eval then fails. Stop the dev server, or run the eval again.

## Database changes

1. Add a file under `supabase/migrations/`. Enable row-level security on every
   new table and grant access explicitly: nothing is exposed by default.
2. `pnpm db:reset` rebuilds the local database from the migrations. It deletes
   local data.
3. `pnpm db:types` regenerates `lib/db/types.ts`. CI fails if it is out of date.

## Deploy (Vercel Hobby and Supabase free)

Everything below stays on free plans. Vercel's Hobby plan is for personal or
non-commercial use; a business running the app needs Vercel Pro. Do it in this
order.

1. **Supabase project.** Create a free project at https://supabase.com. Keep
   "Enable Data API" on and leave both "automatically" options off: the
   migrations grant access and turn on row-level security table by table.
   Save the database password. No extensions need enabling by hand; the
   migrations create `vector`, `pg_net` and `pgcrypto` in the `extensions`
   schema, and `pg_cron`. If you enable one in the dashboard anyway, keep the
   schema `extensions`.
2. **Secrets.** Generate two new random values, one for `CRON_SECRET` and one
   for `TOKEN_ENCRYPTION_KEY` (not the ones in `.env.local`):
   ```bash
   openssl rand -base64 32
   ```
   Keep them; the encryption key can never change once accounts are connected.
3. **Database.** From a clone of this repository. Supabase CLI 3 works on the
   local database unless a command says `--remote`:
   ```bash
   pnpm install
   pnpm exec supabase login
   pnpm exec supabase link --project-ref <project-ref>
   pnpm exec supabase db push --remote --skip-vault --dry-run
   pnpm exec supabase db push --remote --skip-vault
   ```
   The project ref is the Project ID under Settings > General. The dry run
   should list every file in `supabase/migrations`. The real push asks before
   changing the hosted database and defaults to No, so type `y`. Always pass
   `--skip-vault` to a remote push: without it the CLI copies the local
   `CRON_SECRET` and `JOBS_TICK_URL` from `.env.local` into the hosted vault.
   Never run `supabase config push`; `config.jsonc` holds local addresses.

   Straight after the push, in the Supabase SQL editor:
   ```sql
   select vault.create_secret('<CRON_SECRET>', 'cron_secret');
   select count(*) from cron.job; -- 12
   ```
   Until `cron_secret` exists, the database accepts Meta's deauthorize and data
   deletion requests from anyone, so don't leave it for later.
4. **Vercel project.** Import the repository at https://vercel.com/new (Hobby
   plan, framework Next.js, default build settings). Hobby deploys private
   repositories only from a personal GitHub account. Pick the project name
   first: the production address is usually `https://<project-name>.vercel.app`.
   Before deploying, add these environment variables by hand. Don't import
   `.env.example` or `.env.local`: their mock flags, local addresses and
   test-only settings don't belong in production.

   | Variable | Value |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<project-ref>.supabase.co` |
   | `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | the `sb_publishable_…` key from Settings > API Keys |
   | `SUPABASE_SECRET_KEY` | a `sb_secret_…` key from the same page |
   | `APP_URL` | the production address: https, no trailing slash |
   | `CRON_SECRET`, `TOKEN_ENCRYPTION_KEY` | the two values from step 2 |
   | `AI_MOCK`, `CHANNELS_MOCK` | `0` for real models and channels, `1` for a mock-mode deployment |
   | `GOOGLE_GENERATIVE_AI_API_KEY` and the `AI_CHAIN_*` values under "Mock mode" | only with `AI_MOCK=0` |
   | `OPENROUTER_API_KEY`, `AI_DAILY_BUDGET_USD` | the paid models; a key with a spending limit set at openrouter.ai |
   | `SENTRY_DSN`, `NEXT_PUBLIC_SENTRY_DSN` | optional error tracking: the project's DSN from sentry.io (free with the GitHub Student Pack) |

   Leave out `AUTH_MOCK`, `AUTH_MOCK_SECRET`, `JOBS_TICK_URL` and
   `URL_FETCH_ALLOW_LOCAL`. Channel ids, `GOOGLE_OAUTH_*`, `AZURE_OAUTH_*` and
   `RESEND_API_KEY` come later with their own steps; a client ID without its
   secret stops the app from starting. Deploy, then check the project's
   domains: if the production address differs from `APP_URL`, correct
   `APP_URL` and redeploy. Functions run in Washington, D.C. by default; if
   the Supabase project is elsewhere, pick the nearest region under
   Settings > Functions.
5. **Auth.** In the Supabase dashboard:
   - Authentication > URL Configuration: set the Site URL to exactly
     `APP_URL` and add `<APP_URL>/auth/confirm` to the redirect URLs.
   - Email templates: `db push` does not upload them, and Supabase only lets
     you edit them once custom SMTP is set up (below). Until then its own
     templates are sent, and an email link only works in the browser that
     asked for it. With SMTP in place, paste
     `supabase/templates/confirmation.html` into "Confirm signup" and
     `supabase/templates/magic_link.html` into "Magic Link" under
     Authentication > Emails (the subjects are in `supabase/config.jsonc`).
   - Hosted projects ask new users to confirm their email, and Supabase's
     built-in mailer only sends to members of your Supabase organization,
     about 2 an hour. Create the first owner under Authentication > Users >
     Add user, with "Auto Confirm User" ticked, then sign in at
     `<APP_URL>/login`. Before anyone else signs up, set custom SMTP (for
     example Resend's) under Authentication > Emails > SMTP Settings.
     Invitations are links the owner copies, so they need no email.
6. **Scheduler.** In the SQL editor, tell the database where the job runner
   is (it calls it every minute with `pg_cron` and `pg_net`). Use the
   production address, not a per-deployment one:
   ```sql
   select vault.create_secret('<APP_URL>/api/jobs/tick', 'jobs_tick_url');
   ```
   If a push ever ran without `--skip-vault`, both names already exist; set
   the value with
   `select vault.update_secret((select id from vault.secrets where name = '<name>'), '<value>');`
   instead. `cron_secret` must match `CRON_SECRET` in Vercel exactly.
7. **Google and Microsoft sign-in (optional).** Follow `docs/sso.md`: the
   app registrations, the providers in Supabase Auth, `<APP_URL>/auth/callback`
   in the redirect URLs, and `GOOGLE_OAUTH_*` / `AZURE_OAUTH_*` in Vercel.
   The app refuses to start with a client ID but no secret or
   `TOKEN_ENCRYPTION_KEY`.
8. **Channels.** Register each channel's redirect URL as described under
   "Connecting channels". For Meta apps, the deauthorize callback is
   `<APP_URL>/api/meta/deauthorize`, the data deletion callback
   `<APP_URL>/api/meta/data-deletion`, and the privacy policy `<APP_URL>/privacy`.

Check it: `<APP_URL>/api/health` should answer `{"database":"ready",…}`, with
`"aiMock":false` in real mode. A couple of minutes after step 6,
`select status_code from net._http_response order by created desc limit 5;`
in the SQL editor should show 202. The end-to-end tests sign up throwaway
accounts and refuse a server that isn't in mock mode, so run them only
against a mock-mode deployment with email confirmation off.

### When Supabase pauses the project

Supabase pauses a free project after about a week of low activity. Open the
paused project in the Supabase dashboard and choose Resume project (possible
for up to a year); the scheduled jobs and data come back with it. The app shows
a database error page while it is paused.
