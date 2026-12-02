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

## M1. Auth, workspaces and roles

**Invitations get their own table.** The spec's data model has no place for a
pending invite. `workspace_invitations` stores the address, role, expiry (7
days) and only the SHA-256 of the token. Supabase's built-in invite email needs
the secret key, which the spec reserves for the job runner.

**Membership changes go through database functions.** Browser roles can read
membership but cannot write it. `invite_member`, `accept_invitation`,
`change_member_role` and `remove_member` check the caller's role, keep at least
one owner (locking the workspace row so two owners cannot demote each other at
once), and write the audit log. Only owners see invitations and the audit log.

**Policies look up the caller's workspaces once per query.**
`private.my_workspace_ids()` is used as `id in (select ...)`, which Postgres
evaluates once per statement. `is_member` and `has_role` remain for functions.

**An invite only works for the address it was sent to.** The check reads
`auth.users.email` and `email_confirmed_at`, not the JWT. Locally, email
confirmation is off, so this proves nothing about owning the mailbox there; on a
hosted project confirmation is on by default and the check is meaningful.

**The first workspace is created after sign-in, not on sign-up.** Every sign-in
path (password, magic link, confirmation link) runs `ensure_workspace`, which is
safe to call twice at once. Someone on their way to accept an invite skips it,
so they do not get a spare empty workspace. It never runs during a page render.

**Email links use a token hash.** Custom templates in `supabase/templates` point
at `/auth/confirm?token_hash=...`, which works in any browser, unlike the PKCE
code flow. Where to go afterwards is kept in a short-lived cookie, never read
from the link, so the link cannot be used as an open redirect.

**`/auth/confirm` accepts both link styles.** Our templates send a token
hash, which works in any browser. Supabase's default templates send a one-time
code, which only works in the browser that asked for the email. Locally the
auth service starts before the gateway that serves our templates, so for about
the first 10 seconds after `pnpm db:start` it sends the default emails. Both
styles were checked with email confirmation turned on, the hosted default.

**Magic links do not create accounts** (`shouldCreateUser: false`). The form
gives the same reply for every address, even when Supabase rate-limits a real
one. This only covers the app: Supabase Auth's public `/auth/v1/otp` endpoint
still answers differently for unknown addresses to anyone holding the
publishable key, and app code cannot change that.

**Signed-out form posts reach their action.** The proxy only redirects page
loads. A form submitted after the session ended runs its action, whose own
sign-in check redirects to sign-in and back to the page it came from (the
invite, the members page, the settings page), instead of failing with an error
page.

**The settings form keeps values it does not list.** A time zone or post
language set some other way, such as `US/Pacific` or `pt-BR` through the API,
is shown as an extra option and left alone when unchanged, so saving the form
never silently replaces it. The database only accepts time zones that browsers
and Node can use, which excludes `posix/...` and `Factory`.

**Workspace settings are checked in the database too.** Owners can update
name, time zone and language through the Data API, so constraints reject a
blank name, an unknown time zone or a default language that is not a language
tag. Any tag is allowed because the spec passes other languages through to
generation; the settings form offers English and Korean for now.

**Extra packages for the interface language.** `next-intl` needs
`negotiator` and `@formatjs/intl-localematcher` as direct dependencies under
pnpm. It also pulls in `@parcel/watcher` and `@swc/core`, whose install scripts
are set to `false` in `pnpm-workspace.yaml`: their prebuilt binaries arrive
anyway, and the message extractor that uses them is not enabled.

**Sign-out ends only this session** (`scope: "local"`), not every device.

**Locale comes from a cookie, then the browser.** No locale in the URL, so
workspace URLs stay the same in both languages. Workspace `default_language` is
for generated posts, not the interface.

**Native `<select>` elements.** Role, time zone and language pickers use the
browser's select, which works before JavaScript loads and is accessible without
extra code.

**Resend is optional and never the only route.** Without `RESEND_API_KEY`
nothing is sent. The owner always sees the invite link to copy, because a free
Resend account without a verified domain only delivers to its own address.
`EMAIL_FROM` sets the sender.

**Workspace ids in URLs.** `/[workspace]/...` uses the id. The last one used is
remembered in a cookie and checked against membership before use.

### Carried forward

| Item | For |
| --- | --- |
| Hosted Supabase's built-in email only reaches team members, about 2 per hour. Magic links and confirmation emails need custom SMTP (for example Resend SMTP) | M8 |
| The email templates and redirect URLs in `supabase/config.jsonc` apply locally only. Set the same on the hosted project | M8 |
| Hosted auth rate limits are per IP, so server-side calls share the server's IP | M8 |
| Browser tests assume `localhost:3000` and local Mailpit. They need a base URL and a mail source that work against a deployed build | M8 |
| With email confirmation on, a confirmation link opened in a different browser loses the invite it was heading to, and the person gets a workspace of their own first. They can still open the invite link afterwards | M6 or M8 |
| The settings form offers only English and Korean as the default post language. Offer more when generation supports them | M4 |
| Supabase CLI 3.5.0 was held back by pnpm's 24-hour waiting period for new releases; still pending at the end of M2 | M3 |

## M2. Library and ingestion

**Sonner for notifications.** The one new interface dependency: small, free and
the toast shadcn/ui recommends. It is wrapped in `components/ui/toaster.tsx`
instead of shadcn's version, which needs `next-themes` for no benefit here.
Interface guidelines live in `docs/design.md`.

**Jobs and sources are created only through checked functions.** Browser roles
cannot insert jobs at all. `create_file_source`, `finish_upload`,
`create_url_source` and `retry_source` check the caller's role, choose the
storage path and queue the job themselves. Every job handler reads its source
inside the job's own workspace, never from the payload alone.

**Uploads are re-checked from the stored bytes.** The browser's hash, type and
size only guide the first steps (spotting a duplicate before uploading). The
job downloads the file and checks its real type, size, SHA-256 and, for videos,
the length from the movie header, wherever in the file it sits. A storage rule
lets people upload only to the exact path prepared for a source that is still
uploading.

**Every job step is safe to run twice.** Chunks are replaced, not added; fact
extraction clears its own batch before inserting, and never adds a fresh copy
of a fact someone confirmed, rejected or corrected. Facts keep what the model
first read (`extracted_subject`, `extracted_value_text`, which people cannot
change), so a corrected fact is recognised by its original subject, attribute
and value. Reading a source again replaces its chunks, which leaves reviewed
facts without a chunk link (`chunk_id` becomes null) but keeps their page;
campaign retrieval (M4) must not rely on that link for reviewed facts. A job whose runner died is claimed again after 10 minutes, unless that
was its last attempt: then the job and its source fail. Queuing a job that is
already waiting pulls it forward and keeps its attempt count. A job waiting for
an AI model gets its attempt back.

**The tick answers at once.** `/api/jobs/tick` checks its bearer secret (both
sides hashed, so lengths never differ), replies 202 and does the work in
`after()`, so the database's 5-second HTTP timeout never cuts it short. The
schedule reads its URL and secret from Vault and does nothing without them.
`pnpm env:local` generates a local-only `CRON_SECRET`.

**Page numbers.** PDF pages and PPTX slides keep their numbers; speaker notes
belong to their slide. DOCX files and web pages have no fixed pages, so their
facts say "In the text" instead of a page.

**AI calls.** Each task reads a provider chain from its environment variable
(`provider:model`, split on the first colon because model ids contain colons).
Providers without a key, or that cannot take the input (Groq takes no PDFs or
video), are skipped. An answer that fails the schema gets one retry with the
validation error; rate limits, server errors, timeouts and failed connections
move to the next provider. When every provider is rate-limited, the job waits
15 minutes without using up an attempt, and the source shows "Waiting for AI";
any other failure counts as an attempt. Answers are cached for 30 days by a
hash of task, model, prompt and input (for files, the hash of their bytes), and
an input with a missing field is never cached. The cache is shared between
workspaces, which only ever returns an answer for identical input. In mock mode
(`AI_MOCK=1`) rule-based stand-ins answer instead.

**Models get the schema's shape, not its bounds.** Gemini refuses structured
output schemas with many constraints ("too many states for serving"): long
length caps, array limits, number bounds (Zod adds safe-integer bounds to every
integer), patterns and formats. `lib/ai/wire.ts` sends the shape without them
and validates the answer against the full Zod schema, so an out-of-bounds
answer is still refused and retried once. Found by running real scans through
the job handlers; a hand-written check with plain schemas had passed.

**Embeddings.** `gemini-embedding-2` at 768 dimensions, which it normalises
itself; the column is `vector(768)` with an HNSW cosine index. Changing either
means re-embedding everything.

**Large media and AI.** Gemini accepts inline files up to about 20 MB. Larger
scanned PDFs fail with a clear message; larger videos keep their keyframes and
skip the transcript. The Files API could lift this later.

**URL fetching.** `lib/security/ssrf.ts` resolves DNS inside the connection, so
the address checked is the address used, refuses any name with a non-public
record, re-checks every redirect (at most three), and limits time (10 s), size
(5 MB, counted after decompression) and type. `URL_FETCH_ALLOW_LOCAL` lets
tests reach exact local `ip:port` pairs and is ignored unless the app itself
runs on localhost.

**Parsers.** `unpdf` for PDF text, `officeparser` for PPTX and DOCX (marked as
an external server package, since bundling breaks its exports; its install
script, from `tesseract.js`, is denied), Readability with linkedom for web
pages, `file-type` for real file types, and `undici` for the pinned fetches.
`officeparser` asks for Node 26.12.1 or later; it works on 26.4 with a warning.

**Video frames come from the browser.** Up to five WebP frames are captured
with a `<video>` element before upload. A video the browser cannot decode
uploads without frames; the server still checks its length.

**The `ai` package's agent skill is left unapproved.** pnpm 12 asks before
linking skills that packages ship; nothing in the app needs it.

**Storage is written by people and cleaned by the job runner.** People can
upload only to a prepared path, never delete. Deleting a source removes its
rows (freeing quota at once); the runner removes files nothing points to once
they are older than every upload token (3 hours against the tokens' 2). A
signed upload token still works after its file was refused and removed, so a
file written there again counts as orphaned too. Keyframe slots are
`frame-0` to `frame-4`, and each keyframe is checked to be a WebP within the
image size limit before it is kept. Anything in the `sources` and `assets`
buckets without a row is treated as orphaned, so later features that store
files there must give each file a row (brand kit logos are library uploads, so
theirs have one).

**The quota is enforced in the database.** `create_file_source` checks the
declared size while holding the workspace's row lock, so two uploads cannot
both squeeze in. The job then reserves the measured size (file plus keyframes)
with `reserve_storage`, under the same lock. A refused file (wrong type, too
large, duplicate, over quota) is removed and its size set to 0. The limit lives
in `private.storage_limit()` and in `lib/config.ts`; a test keeps them equal.

**Failure reasons are codes.** Sources store `error_code` and `error_params`
(`duplicate`, `tooLarge`, `videoTooLong {seconds}`, `urlRefused {reason}`,
...), and the interface writes the sentence in the reader's language. The
English text in `error` is for logs only. Server-made image captions are left
empty for the interface to label.

**The library is paged.** 50 sources a page, newest first, with "Showing 1–50
of N". A page past the end shows the last one.

**The end-to-end tests refuse real models.** `/api/health` reports whether AI
mock mode is on, and the Playwright setup stops when a reused dev server says
it is off. Unit and database tests force mock mode themselves.

### Checked with real models

`pnpm test:evals` runs two image-only PDFs with different text, a photo and a
style reference through the job handlers with `gemini-3.5-flash-lite` and
`gemini-embedding-2`. Each scan was read on its own (its own call, its own
text), chunks stored 768-dimension vectors, and prices, discounts and dates
came out as facts. Every call took under 3 seconds. `gemini-3.6-flash` took
about 27 seconds for one document, so it is the fallback, not the first choice.

### Checked against official documentation on 2 December 2026

| Topic | Finding | Effect |
| --- | --- | --- |
| Gemini free limits | Not published; shown per project in AI Studio | The spec's "about 20 a day" cannot be confirmed; quota display (M4) reads our own call log |
| Gemini free tier data | Prompts may be used to improve Google's products | The upload screen says so |
| Strongest free Gemini model | Hydrogen; Pro-class models are paid | Hydrogen needs `thinkingLevel: low` to fit a job step |
| Groq free limits | 8K tokens a minute, 200K a day | About 25-30 large calls a day |
| OpenRouter free limits | 50 requests a day across all free models | Last resort only |
| Gemini file URLs | Fetched only up to 15 MB, and never local ones | Files are sent as bytes |
| Supabase signed uploads | Need an insert policy when the URL is created; checked against the declared type only | The job checks the real bytes |

## M3. Brand kit and assets

**One kit per workspace, changed only by owners.** The spec reserves the brand
kit for owners. Every member can read it; owners write it through
`save_brand_kit` and `set_brand_logo`, which run as the caller so row-level
security decides. The database checks the colours (exactly primary,
secondary, accent, background and text, each a lower-case `#rrggbb`) and the
fonts (keys from a fixed list), so a direct API call cannot store anything the
form could not. A workspace with no saved kit uses the defaults in
`lib/brand/defaults.ts`; `getBrandKit` returns them, so later features never
handle a missing kit. Each change is written to the audit log, naming the
parts that changed.

**The logo is a library upload.** The spec names a `logo_path`; the kit holds
`logo_source_id` instead, pointing at an uploaded image in the same workspace
(a composite foreign key plus a check that it is a PNG, JPEG or WebP file).
Uploading a logo goes through the library, so its bytes are checked like any
other upload. The job runner records an image as soon as its bytes pass,
before any AI model describes it, so the logo shows then and never waits on AI
quota. Choosing an existing image from the asset library works the same way.
The check when the logo is set sees only the type the browser declared, so
when the job runner finds the bytes are something else, the kit drops the
logo. A logo uploaded while the same file was still being checked would fail
as a duplicate; the job runner points the kit at the first copy instead. The
check runs as the caller, so someone outside the workspace gets the same
answer for any file id and learns nothing about the workspace's files. SVG is
not accepted: it can carry scripts and would need sanitising. The `logo`
asset kind stays unused for now. Only an owner can delete the file the logo
uses, since that changes the kit; deleting it clears the logo. A failed logo
shows its reason. The logo panel also checks a file's first bytes before
uploading, so a renamed PDF is refused at once instead of being dropped
quietly after the server reads it.

**Retry only when it can help.** A file refused for what it is (type, size,
length, duplicate, quota) has already been removed, and an address that is not
public stays so; retrying them could only fail again. Retry is offered for a
source waiting for AI, one that failed for another reason, or a page that did
not load (`lib/library/retry.ts`). This applies to the library's source page
as well as the logo.

**Fonts are installed, not fetched.** `next/font/google` serves Korean fonts
well, but downloads them during every build, and a build fails outright when
Google Fonts cannot be reached. Five Korean-capable fonts under the SIL Open
Font License come from Fontsource instead: Noto Sans KR (the default), IBM
Plex Sans KR, Nanum Myeongjo, Gowun Dodum, and Black Han Sans for headings
only. Their stylesheets split each font into unicode-range slices, so a
browser downloads only what a page draws, and their family names stay plain,
which the canvas editor (M5) needs. They add about 100 MB to `node_modules`,
which CI caches. Pretendard's package alone is about 98 MB, so it is not
offered; the spec allows Noto Sans KR instead. The font keys are listed in
SQL and in `lib/design/fonts.ts`; a test keeps them equal.

**Scenes follow the spec, drawn with HTML for now.** `lib/design/scene.ts` has
the spec's format: a ratio, a background and layers (text, shape, image,
logo) with fractional positions and the spec's slot names. Font sizes are a
fraction of the canvas width. The Brand page draws a sample post with
`SceneView`, plain HTML scaled with container query units; M5 replaces the
renderer with Konva and keeps the data.

**Contrast.** Contrast is computed as WCAG defines it. The Brand page warns
when text on the background falls below 4.5:1; designs add a shade behind text
in M5. The sample's button text takes whichever of white and the brand's text
colour reads better on the accent.

**The asset library.** It lists the workspace's images and videos (uploads,
video keyframes, web page images), 24 a page, newest first. Search runs in
`search_assets` and `count_assets`, which take the query as a parameter and
run as the caller; it matches plain text (`strpos` on lower-cased
description, source name and address), so `%`, `_` and filter syntax are just
characters. Previews are the stored images themselves, loaded lazily; image
resizing on the server is not used.

**Descriptions people write are kept.** Owners and editors can edit an asset's
description, which designs use to pick images. An edit marks the asset, and a
trigger then stops the job runner from replacing that description when the
file is read again. Clearing a description hands it back to the model. Long
descriptions are shortened on the card with "Show all".

**Forms that keep their input.** A React form action resets the form after it
runs, which puts controlled `<select>` elements back on their first option and
empties text after a failed save. The Brand form and the description editor
call their actions from `onSubmit` instead. A server action that never gets an
answer (a dropped connection) throws, and a thrown action replaces the page
with its error boundary; the new forms call actions through `lib/reach.ts`,
which turns that into a message and keeps the page. It passes Next's own
control flow on (`unstable_rethrow`), so an ended session still leads to
sign-in; a browser test covers that. Forms from M1 and M2 call
their actions directly and still lose the page this way; that is left for the
hardening milestone (M8).

**Line breaks count once.** Browsers send form text with CRLF line breaks,
while a textarea's length limit counts each as one character. Voice notes and
descriptions are normalised to LF before their length is checked.

**Contrast in the preview.** The Brand page lists the contrast of every text
colour the sample draws (text on background, secondary on background, button
text on accent), rounded down so 4.47 never reads as 4.5.

