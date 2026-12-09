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

## M4. Campaign generation

**Objective and desired action are fixed lists.** The required-detail
checklist maps them to the details a campaign needs, so they are enums
(promotion, launch, event, awareness; buy, book, quote, visit, contact, learn
more, sign up) with an optional free-text note for the objective. A missing
detail never stops generation: the copy carries a `{{confirm:<field>}}`
placeholder and the post gets a `missing_fact` flag.

**Campaign statuses add `needs_model` and `failed`.** The spec lists draft,
generating, ready and archived. Waiting for AI quota and failing mean the same
as for sources. A failure is recorded where it happened: campaign-level jobs
(drafting, writing a language) and a post's check mark the campaign, while a
rewrite that waits for AI or fails marks only its post ("waiting for AI",
"rewrite failed") and frees it. Recovery of crashed jobs in `claim_jobs` does
the same, and never fails a campaign that is already ready, so nothing stays
"writing" forever.

**Retry depends on why the campaign stopped.** Waiting for AI quota, Retry
only moves the waiting steps to now; nothing written is thrown away. After a
failure Retry writes every post again from the start, which would replace
rewrites and supplied values, so the page asks first. The page refreshes
itself every 30 seconds while it waits for AI, and every 3 while writing.

**Generation is five job types, each one step.** `generate_campaign`
(retrieval, checklist, the first language's draft), `transcreate_campaign`
(one per further language, written from the brief and facts, not translated),
`check_post` (deterministic only), `rewrite_post` (a person's instruction, or
the one automatic shortening) and `verify_claims` (a light-model check of
claims without numbers, per language, only within the daily allowance, never
holding a campaign back). The campaign is ready once every language has its
posts, all checked and none being rewritten. The new job types are in their
own migration, because a value added to an enum cannot be used in the
transaction that adds it.

**Flags are per post.** A missing detail is flagged on every post, from the
checklist and from any `{{confirm:...}}` the model wrote (a detail outside the
checklist included), so a model that leaves one out still produces the flag.
Supplying a value writes it, in each post's language (dates and money through
`Intl`; won as "39,000원" in Korean), only where a post has the placeholder,
and resolves only those posts' flags; a post with no place for it keeps its
flag until a rewrite adds one or the value is saved as a fact. Posts being
rewritten or already in review are refused rather than overwritten, and
supplying with nothing to write and nothing to save is refused rather than
reported as done. Every post is checked again afterwards.

**A flag reflects the copy, not its history.** Each check works out from the
copy whether a detail is still missing: a placeholder that a rewrite brings
back, or a supplied value a rewrite drops, opens the same flag again rather
than adding a second. Stopping use of a confirmed detail reopens its flags,
and the value left in the copy no longer backs anything. Limit flags close by
themselves once the post fits. Messages are composed in the interface from the
flag's kind, field and numbers, never stored as English.

**Details people confirm belong to their campaign.** `facts.source_id` is now
optional: a confirmed value is a fact of that campaign only
(`facts.campaign_id`), listed on the campaign page where it can be dropped. It
never satisfies another campaign's checklist, which would amount to reusing
one promotion's end date for the next.

**Model output is untrusted.** The draft schema is built per request so that
it must contain exactly one post per requested channel; anything else counts
as invalid output and gets the router's one retry with the problem stated.
Fact ids, asset ids and sources the model was not offered are dropped,
unknown templates replaced, carousels the channel cannot take made single, and
hashtags trimmed to the channel's number.

**Claims are checked deterministically first.** `lib/facts/verify.ts` finds
every number, amount, percentage, date, weekday, phone number and link in the
copy (in English and Korean, digits in other scripts, number words, and
lookalike characters folded first) and requires each to match a fact the post
cites, a value from the campaign form, or a value a person supplied. A fact in
the workspace that the post does not cite backs nothing, and a placeholder for
an unknown field is flagged too. Unmatched ones become `unverified_claim`
flags; a person can mark one checked.

**What the checker counts as a claim, and what it does not read.** Some
lines had to be drawn between catching disguised claims and flagging ordinary
copy:
- A number word under a hundred is a claim only where an offer depends on it:
  before a unit or "left" ("two days left", "three more spots") or after
  "only", "buy", "last" and the like. "Two friends, one table" is not.
  Korean counts of people and servings ("두 분이 함께", "한 잔에") are claims
  only as a limit ("세 명까지", "선착순 열 명").
- A count in a cited fact's subject backs the same count in the copy ("Dozen
  roses" backs "a dozen"), but never a price or a percentage.
- A weekday is backed by a dated fact that falls on it or by a fact that names
  it, ranges included ("Tuesday to Saturday" backs "any Saturday"). Months
  standing alone ("ends in March") are read as dates.
- Not read yet: a capitalised two-letter domain ending ("Evil.Ru"), weekday
  abbreviations outside a range, ordinal words, Sino-Korean numbers before
  counters ("삼 개월"), and domains in other scripts inside email addresses.
  "3만 오천원" is read as two claims, not one amount.
- "in one day" is flagged even when a fact says "same-day"; a person marks it
  checked.

**Then a light model looks for unsupported statements.** Numbers are not the
only claims: "award-winning" or "guaranteed results" can be just as wrong.
Once a campaign is ready, `verify_claims` asks the verify chain, per language,
to list statements in any post that the facts do not support, whether or not
the post cited a fact for them. They are flagged as statements a person should
check. It runs within a daily allowance and never holds a campaign back.

**A job asked for again while it runs runs once more.** Before, queuing a job
that was already running was dropped, so a post changed during its check could
stay unchecked. Now the job is marked to run again as soon as the current run
ends, successful or not.

**Drafting uses the light model first.** Run through the real prompts and
schemas, `gemini-3.5-flash-lite` drafted four posts in about 6 seconds and the
Korean versions in about 5, valid first time; `gemini-3.6-flash` did not
finish a draft within the 45-second call limit. So the suggested draft chain
is flash-lite first. The first real run also showed Korean posts copying the
English facts' wording and dropping placeholders; the prompt now requires
native wording of values, every placeholder in every post, and no link in the
caption.

**Rate limits are a Postgres counter.** `private.take_rate_limit` counts per
person per hour: 30 campaign creations or full retries, 60 rewrites, 300
uploads (files, web pages and processing a source again all count). Old
windows are deleted daily.

**"Generations left today" is an estimate.** It counts successful draft,
transcreate and rewrite calls since midnight UTC against 20, the spec's
assumption for the stronger model; providers enforce the real limit, and when
every provider is out the job waits.

**Rewrites are never cached.** Asking again for the same post with the same
instruction should give a new version.

### Channel limits, checked on 1 December 2026

From the platforms' official documentation, each value confirmed by a second
reviewer against its source (`lib/channels/specs.ts`):

| Channel | Text | Hashtags | Images |
| --- | --- | --- | --- |
| Bluesky | 300 graphemes and 3,000 bytes; visible link text and #tags count | No limit; the app uses 3 | Up to 4 per post (embed.images), 2,000,000 bytes each |
| LinkedIn | 3,000 characters (in-app and the old API; the Posts API does not say) | No limit documented; the app uses 5 | JPG, GIF or PNG (no WebP); 5 MB; ratios 3:1 to 4:5; true carousels are sponsored-only; a post has either a link or images |
| Instagram | 2,200 characters | The API says 30, the app now allows 5; the app uses 5 | JPEG only, 8 MB, feed ratios 4:5 to 1.91:1; carousels of 2-20 (the API's own error text still says 10, so 10 is used); links in captions are not clickable |
| Facebook Page | No official limit (63,206 is a 2011 in-app figure); the app uses 5,000 | No limit; the app uses 5 | Under 10 MB |

LinkedIn multi-image posts (2-20 images) and Facebook multi-photo posts are to
be confirmed against the APIs in M7.


## M5. Visual engine

**Konva 10, in client components only.** Konva 10 runs in Next.js without a
canvas package on the server, and nothing here draws on the server: every
scene is drawn and exported in the browser, as the spec requires. A spike on
the production build confirmed the three things the rest depends on: an
export at pixel ratio 2 from a stage at half the channel's size is exactly the
`IMAGE_SIZES` pixel size on ordinary and high-density screens; signed Storage
links send `Access-Control-Allow-Origin: *`, so photos loaded with
`crossOrigin="anonymous"` export without tainting the canvas; and canvas text
needs each font face loaded explicitly. `@napi-rs/canvas` appears in the
lockfile because `unpdf` (M2) lists it as optional; Konva never loads it.

**Fonts are loaded for the exact text before drawing.** The kit's faces are
self-hosted `@fontsource` files split by unicode-range, and a canvas does not
ask for missing glyphs the way HTML does. Before a scene is fitted or drawn,
`document.fonts.load()` runs for each face and weight with the layer's own
text, so the Hangul slices it needs are fetched; a time-out keeps a slow font
from blocking forever. Pretendard is not added: every kit font already covers
Korean, and Noto Sans KR is the default.

**What is stored is the design, not the drawing.** `designs.scene` holds a
small document: the template, text typed into the graphic, a chosen photo and
per-frame edits keyed by slide and size. The scene is built when it is drawn,
from the template, the post's copy and the brand kit. So supplying a missing
detail, a rewrite, Retry or a new brand colour reaches the graphic with no
copy kept in two places; slot text follows the post until someone types over
it. Colours a person picks are stored by palette role. Unknown layer ids,
deleted photos and documents the app cannot read fall back to the template,
never to an error.

**Every post gets its design as it is written.** A trigger on `post_variants`
inserts the design, so drafts, other languages and Retry (which deletes and
writes posts again) are all covered, and posts from before M5 got theirs in
the migration.

**Text typed into a graphic is copy.** The claim checker reads it with the
post's caption and headline, so an unbacked "$45" or a placeholder typed into
a graphic is flagged like any other, and saving such text checks the post
again (claim flags only the old text raised go; statements a model flagged
and claims a person checked stay). On a ready campaign it also queues the
model's statement check for that language, as a rewrite does. The editor edits text as written, with
`{{confirm:...}}` placeholders intact, so a detail still to supply stays
flagged, and supplying it fills the graphic's text as well as the post's. The
badge uses the words of a claim backed by a discount or price fact only when
those exact words are in the post's copy, which the check has read, and never
a fact someone rejected; the subheading is the caption's first sentence.

**Text is fitted once, at the export size.** The fitter breaks lines itself
(at spaces; Korean only between words, like `word-break: keep-all`; long words
by grapheme; Japanese and Chinese between characters) and shrinks the text
down to its minimum size before cutting it short with "…" and a warning.
Konva gets the finished lines with wrapping off. Fitting always happens at the
export's base size (half the channel's pixels), and the thumbnail and editor
draw that result scaled, so what is seen is what is exported.

**Contrast scrims are added when drawing.** Below 4.5:1 against what is
behind the text (a shape, the background, or the average colour of the photo
area), a black or white scrim goes behind the text at the lowest opacity that
reaches 4.5. When the backdrop is unknown it assumes the worst.

**Exports are JPEG at quality 0.9.** Instagram accepts only JPEG, every
channel takes it, and graphics have solid backgrounds, so nothing needs
transparency. A square post is about 50 to 300 KB, far inside each channel's
limit. "Download all sizes" zips every slide in all four sizes with `fflate`
(no compression; JPEGs are already compressed). Uploading renders to the
`renders` bucket and recording `rendered_assets` happen at approval, in M6,
using the same export function.

**The editor saves on request and refuses stale saves.** Changes collect
locally with undo and redo (each drag, resize, colour pick or run of typing in
one field is one step) until Save; leaving with unsaved changes, by a link in
the app or by closing the tab, asks first. `save_design` checks role, post
status and size in SQL and refuses a save made from an older revision rather
than overwriting someone else's work; supplying a detail counts as a revision
too. A chosen photo that is later deleted is dropped when the design is next
opened (it follows the post's photo again) and never blocks a save. The
canvas is not reachable by keyboard, so everything it offers is also in the
layer list and properties panel: arrow keys move the selected layer, Alt with
arrows resizes it, and its position and size can be typed in percent.

## M6. Review workflow

**One function moves posts through review.** `transition_post` checks the
caller's role, that the move is allowed from where the post is, that the copy
has been checked and nothing is being rewritten, and that no flag is open
before approval. Owners and editors submit and take back; owners and
reviewers approve or ask for changes. "The author" for the self-approval rule
is whoever submitted the post (the copy is written by a model, so the person
who put it forward is the one answerable for it): in a workspace with more
than one member they cannot approve it. A workspace's only member, its owner,
approves directly, without the submit step. Moves into scheduled, publishing,
published and failed belong to publishing (M7), never to a person.

**Approval freezes a version.** `post_versions` holds a snapshot of
everything publishing needs: the copy, the design document, the brand look,
where the photos and logo are stored, and the facts behind the badge. Its
content hash is SHA-256 of the snapshot's canonical JSON (pgcrypto in the
database). Versions are never updated or deleted from the app; editing an
approved post (`reopen_post`, after the person confirms) returns it to draft,
and its next approval writes the next version. M7 cancels schedules tied to
the old version in the same step.

**The approver's browser exports the images.** Right after approval, the
browser that approved draws every slide of the version, from the snapshot
rather than the live rows, in each size its channel takes, and uploads them
through signed upload URLs into the public `renders` bucket at
`<workspace>/<version>/<slide>-<ratio>.jpg`; `record_render` records each one
once it is in storage. A storage policy allows those uploads only for a post's
current approved version, by its owners, editors and reviewers. If the
browser closes midway, the review page shows how many images exist and an
"Export images" button that finishes the rest.

**Copy is edited in place and checked again from scratch.** `edit_post`
validates lengths, the link and the hashtags in SQL, clears the claim and
limit flags the old copy raised, and queues the deterministic check (and the
statement check on a ready campaign). A person's edit is never shortened
automatically: a post too long is flagged instead.

**Notifications are rows, emails are extra.** Submitting notifies every
owner and reviewer; asking for changes and approval notify whoever submitted;
a comment notifies the submitter and everyone in the thread; nobody is told
about their own action. The bell in the header shows the unread count, and
the notifications page lists them. When `RESEND_API_KEY` is set, review
requests, changes and approvals are emailed too, with an idempotency key per
step and person; without it nothing is sent and nothing breaks.

**Previews imitate the channel without its brand.** The frame arranges the
copy and graphic the way each feed does (Instagram's caption under the image,
LinkedIn's text above it with "see more", and so on), with no logos or brand
colours of the platforms.

## M7. Publishing and calendar

**Checked against the platforms' documentation on 2 December 2026.** Each
adapter follows a brief written from the official docs that day, kept in
`docs/platforms/`. Where they differ from the spec:
- **PKCE.** LinkedIn offers PKCE only to native apps with loopback
  redirects, and Instagram and Facebook document none for a server-side web
  app. All three use `state` (a random value in an encrypted, http-only,
  ten-minute cookie, compared in constant time) and the app secret on the
  server, which the spec allows ("PKCE where the provider supports it").
- **Instagram has its own app id and secret.** Instagram Login uses the
  Instagram app id shown under Instagram > API setup, not the Meta app id, so
  there are two more settings: `INSTAGRAM_APP_ID` and `INSTAGRAM_APP_SECRET`.
- **LinkedIn tokens are not refreshable** for self-serve apps: they last 60
  days. The daily job tells the owners a week ahead, the account keeps
  publishing until the token runs out, and then it shows "Needs connecting
  again".
- **Instagram's AI label** is the `is_ai_generated` parameter (added June 2026),
  set on the post (the carousel's parent) when the person ticks it.
- **Instagram needs public image URLs.** Images are read from the public
  `renders` bucket, so real Instagram publishing needs the hosted Supabase
  project: a local `127.0.0.1` address is not reachable from Meta. Bluesky and
  LinkedIn upload the bytes themselves and work from a local setup.

**One queue.** A scheduled post is a row per approved version and account (the
unique idempotency key) plus a `publish_post` job that runs at its time on the
existing job runner; "publish now" is the same with the time set to now.
Rescheduling moves the job, cancelling ends it, and the post's own status
follows its schedules.

**A duplicate is worse than a late post.** Every adapter saves its progress
as it goes (uploaded images, containers) and records `finalSent` immediately
before the one request that makes the post public. A run that dies before
that point is resumed; one that dies after it, or fails without a definite
answer after it, stops as "Needs attention" and asks a person to check the
account before trying again ("I checked the account and it isn't there"
starts over). Bluesky goes further: the post's record key is chosen before
the final call, so a repeated call is recognised as the same post. Temporary
errors back off 1, 5 and 15 minutes (then 15 again), five attempts in all;
media still processing (Instagram) is polled without using up attempts.

**Tokens never reach the browser.** They are encrypted with AES-256-GCM
(`v1.` + base64url of nonce, ciphertext and tag) before they are stored,
decrypted only by the job runner and the connection routes, and members can
select every account column except the two token columns (there is also a
`social_accounts_safe` view without them). Only owners connect and disconnect
accounts; disconnecting deletes the tokens and cancels what was queued.

**Times are UTC, shown in the workspace's zone.** A date-time picker means
that wall-clock time in the workspace's IANA zone; it is converted with
`Intl` (no date library), including the days clocks change.

**Mock mode publishes nowhere.** With `CHANNELS_MOCK=1`, connecting creates a
stand-in account and publishing returns a link on example.test after a
moment. A caption containing "[mock-fail]" or "[mock-retry]" tries the
failure paths by hand.

**Changed after the publishing review.**

- **The run claims the row first.** `begin_publish` sets a due row to
  "publishing" in one statement before anything is read or sent. Cancel,
  reopen, disconnect and reschedule never touch a row that is publishing, so
  whichever lands first wins and the other is refused (a disconnect with
  "A post is being published to this account right now"). A removal Meta asks
  for is not refused: a post already going out finishes. A post moved later
  while its job was already claimed waits for the new time.
- **Nothing is left stuck.** An error nobody planned for (a token renewal
  that fails during an outage, a database write) is retried on the same
  backoff and then failed with a reason. A row whose job the runner gave up
  on (killed at the time limit every time) is failed, or set to "Needs
  attention" when the final request may have gone out, by
  `give_up_stuck_publishes` in the runner's housekeeping, 15 minutes after
  its time.
- **A resumed run asks the adapter.** A run that stops after `finalSent` for a
  reason of its own (recording the result failed, say) is tried again while
  attempts remain. After `finalSent`, the adapter is called
  again and must not send the final request; it returns "published" when what
  it saved proves the post is live (Instagram's media id, Facebook's post id,
  a Bluesky record found under the saved key) and fails otherwise. "Try
  again" after "Needs attention" needs a ticked "I checked {account} and the
  post isn't there", and keeps everything but the sent mark (and Instagram's
  list of ready containers, so each container's status is checked again and a
  published one stops the run).
- **A checkpoint counts once stored**, and renewed tokens are saved only while
  the account is still connected: a disconnect during a renewal is never
  undone.
- **A clear refusal of the final request takes back `finalSent`** (LinkedIn
  4xx, as Bluesky and Facebook already did), so the usual retry and
  reconnect rules apply. Instagram's `auth` and `permission` codes mark the
  account for reconnecting.
- **Only "Publish now" means now.** A scheduled time already gone is refused
  in the form and by the server action. The form reads wall-clock times with
  the calendar's converter (a skipped time moves forward; a repeated one is
  the first).
- **Codes, not sentences.** Validation issues and failures carry a code and
  values; the interface words them in English or Korean, with a platform's
  own message only as a detail.
- **Bluesky hosts are guarded.** The PDS address comes from a DID document
  the account's owner controls, so Bluesky requests go through `publicFetch`:
  public addresses only, checked at connect time, and no redirects.
- **Connecting starts from a form.** The OAuth start route takes a
  same-origin POST; a GET only goes back to the accounts page, so a link
  cannot connect or reactivate an account. A round trip that outlasts its
  ten-minute state returns to the accounts page with a message.

**Changed after a second review of those fixes.**

- **The busy checks lock what they check.** Disconnect and reopen lock the
  post's (or account's) waiting rows before asking whether one is
  publishing, so a run claiming a row at that moment either waits and finds
  it cancelled, or has claimed it and makes the check refuse.
- **What was saved is enough to prove a post went out.** LinkedIn now keeps
  the post's URN, like the other adapters keep their ids. A run picking up
  after the final request does not renew the token first. If the account was
  removed meanwhile, the adapter is asked with no token and a network that
  refuses every request, so it can only read what it saved; a post it can
  prove is recorded as published, anything else needs a person.
- **The platform saying "may be live" always means Needs attention**, even
  before the final request (Instagram finding its container already
  published after a retry).
- **Answers from a Bluesky host are capped** at 1 MB, counted after
  decompression, so a host someone points the app at cannot exhaust memory.
- **Housekeeping steps run independently**, the stuck-post sweep first, so a
  storage outage never holds it up.
- **Failure codes are grouped into a few sentences** (temporary problem,
  images, server, network...), with a neutral fallback ("Publishing did not
  go through"), and a post waiting again says it will be retried on its own.

## M8. Hardening and deployment

**Meta's callbacks go through a queue, not the service role.** The
deauthorize and data deletion routes have no signed-in person, and the
service role stays in the job runner. So a route verifies Meta's
`signed_request` (HMAC-SHA256 with the Facebook or Instagram app secret) and
leaves it through `receive_meta_revocation`, which anyone may call but which
needs the cron secret when the database holds one in Vault (every deployed
database does, for the job schedule). The runner checks the signature again,
disconnects the matching accounts (`revoke_meta_accounts`: Facebook Pages by
the person who connected them, Instagram by its user ids) and keeps the
request a week; one that does not check out is deleted. A data deletion
request goes further: the accounts' names, handles and Meta ids are wiped
too (also on accounts already disconnected), and the rows stay, emptied, so
the record of what was published keeps its shape. A signed request is
accepted in its one canonical spelling only, so it cannot be queued twice
under different spellings. A request is queued
once, and when it cannot be queued the route answers 503 so Meta tries
again, rather than confirming a deletion that was never recorded.

**Accessibility is tested, not assumed.** An axe scan
(`tests/e2e/accessibility.spec.ts`) visits every main page signed out and in,
in English and Korean, with a source, a campaign, a scheduled post and the
calendar populated, and fails on any serious or critical WCAG 2.1 AA
violation. Motion is reduced during the scan so toasts and dialogs are
checked settled, and a success toast is on screen on purpose. It found muted
text and the destructive colour just under 4.5:1 in light mode, Sonner's
light toast colours, and an unlabelled workspace switcher; all fixed.

**A demo seed for trying it by hand.** `pnpm seed:demo` (local only, always
in mock mode) creates an owner and a reviewer, a workspace with a brand kit,
a fact source and an English and Korean campaign with posts in review,
approved and scheduled, plus mock Bluesky and Facebook accounts. Running it
again rebuilds the same demo. The credentials are in `docs/demo.md` and exist
only in the local database.

**An activity log for owners.** Settings › Activity lists the audit log (who
did what, newest first, a page at a time), read through RLS: owners only.

**Testing a deployment.** Playwright takes `BASE_URL`; with it set, no local
server starts and the suite runs against that address (in mock mode, minus
the magic-link tests, which need the local mail catcher).

### After the first real post (3 December 2026)

The first real Bluesky post went out from the local app, but getting there
was not obvious. The campaign's green "Ready" meant only that the posts were
written, and every card offered the same small "Review" link. Changes:

- The campaign badge says **Posts written**.
- A post card's link follows the post. Once a post is approved, an owner or
  editor sees a **Publish or schedule** button that opens the post's
  publishing section. Scheduled, published and failed posts say so on the
  link too.
- The campaign page lists the approved posts ready to publish. While nothing
  is approved, it says in one line how a post gets there.
- **Schedule and Publish now make missing images first.** Images are exported
  in the approver's browser at approval. If that browser closed early, or the
  post was approved before images existed (as with the demo seed), publishing
  no longer stops at "export first". The button exports what's missing in this
  browser, every size, then publishes. Only the size the channel posts has to
  be there: if the other sizes (for the export pack) fail, publishing still
  goes ahead, and the review box offers Export images again. The server still
  refuses a post without its images.
- A review of this change found two exports could race: the review box's,
  the publishing box's, or one in another member's browser. When they did,
  the second failed, because storage won't sign an upload for a file that
  already exists, and the publish was dropped. Now one export at a time runs
  per page: both boxes share it, and a second click joins it. An image that's
  already uploaded is simply recorded; versions never change, so it is the
  right one. A failure message disappears once the images exist.
- The e2e tests no longer assume `http://localhost:3000`. They follow
  Playwright's base URL, so `BASE_URL=<APP_URL> pnpm test:e2e` can check a
  deployment, which the deploy guide says it can.

## Next phase (M9–M18): owner's product notes

After M8 the owner sent product notes for a second phase:
- analytics on which content earns views from which audience;
- strategy comparison and suggestions for what to make next;
- campaigns adapted to each culture;
- independent checks on extracted facts before human review;
- much heavier security;
- approval rules, so a lower role is refused and the refusal logged;
- single sign-on with revocation;
- an interface good enough to show off.

**Analytics moves into scope.** The spec listed "engagement analytics" as out
of scope; the owner has now asked for it. The owner's decisions:
- videos are imported with their views from Instagram and Facebook only;
- the roles stay as they are, with approval rules added on top;
- sign-in is through Google and Microsoft over free OIDC, plus a local demo
  identity provider for mock mode;
- Spanish, Japanese, Chinese (Simplified) and Hindi join English and Korean;
- disputed facts, and every price, discount and date, wait for a person;
- the interface gets a fresh premium look.

## M9. Design system, app shell, landing page

**The look follows the owner's two design skills.** The full rules are in
`docs/design.md`.
- **Type and colour (taste-skill):** weights 400 and 500 only, nothing under
  13 px, no violet, hairlines at about 13% of the ink, opaque bars, body text
  at 7:1.
- **Motion (Emil Kowalski's skills):** transform and opacity only, exits
  faster than entrances, and none at all on things used constantly. The
  command menu doesn't animate, and the sidebar collapses at once rather than
  animating its width.
- **Landing page (taste-skill):** a one-screen hero, an 8-word category
  headline, one filled button per view, and copy free of exclamation marks,
  em dashes and invented figures.

A first pass broke several of these rules before the skills were re-read.
The audit fixed them, and the theme test now checks contrast, the violet ban
and the system-dark block mechanically.

**Fonts.** Geist (sans and mono) from the `geist` package, so builds need no
network. Korean falls back to the system Korean faces. Brand graphics keep
their own fonts.

**Theme without a flash.** The choice (light, dark or same as device) is a
cookie read on the server:
- **Dark:** the server writes `class="dark"`.
- **Same as device:** the server writes `data-theme="system"`, and a media
  query in `globals.css` (with a custom `dark:` variant) applies the dark
  tokens. No inline script is needed, which also suits the M10 CSP.
- **Sonner** gets the chosen theme.

**Shell.** shadcn's sidebar (Base UI), collapsible to icons, a sheet on phones,
remembered in a cookie. Its English strings now come from the message files.
- **Groups:** Overview, Create, Publish, Workspace. Later milestones add
  Analytics, Strategies, Facts and Security to them.
- **Top bar:** breadcrumb, ⌘K command menu (cmdk), notifications, theme and
  language.
- **Navigation model:** one list in `components/app/nav.ts`, read by the
  sidebar, the command menu and the breadcrumb.

**Charts.** Recharts through shadcn's chart component, loaded only by the
routes that draw charts. Every chart has a one-sentence summary and a "show
as a table" toggle. Charts don't animate.

**Landing page.** `/` is public, and only `/` (`lib/auth/public-paths.ts`,
unit tested). Signed-in visitors still go straight to their last workspace.
The product preview is built from the app's own components with sample
content, and shows no invented figures.

**Dashboard v1.** Counts of posts in review, ready to publish, due this week
and published in 30 days; next steps chosen by role; the coming week; a
weekly publishing chart. M16 and M18 add views and recommendations.

## M10. Security foundation and hardening

**Refusals are logged even though nothing else happens.** A refusal that
raised would roll its own log entry back with everything else. So the
sensitive functions check permissions before writing anything, and on a
refusal call `private.deny`, which writes a `security_events` row and
*returns* `{"ok": false, "denied": reason}`. Validation problems (a wrong
stage, open flags) still raise. The app's error mappers read both shapes.
- **One row per repeat.** The same refusal by the same person within a minute
  is one row with a count (`security_events_merge_key`: workspace, actor,
  kind, severity, action, reason, entity and minute), so a script hammering
  an action cannot flood the log.
- **Owners hear about high-severity events** as a `security_alert`
  notification, the first time each is seen.
- **Only owners read the log**; nobody writes to it directly. The job runner
  writes through `record_security_event` (service role only). Entries older
  than 180 days are cleaned up nightly.

**Headers.** `proxy.ts` sets a CSP with a fresh nonce per request:
`'strict-dynamic'` scripts, `object-src 'none'`, `frame-ancestors 'none'`,
`base-uri 'self'`, and `form-action` limited to the app, Supabase and the
sign-in and channel providers (OAuth starts are a POST and then a redirect).
Styles allow `'unsafe-inline'` because Konva and Recharts set inline styles.
- **Enforced in production builds, Report-Only in development**, so hot
  reloading keeps working. An e2e test listens for violations on every main
  page, including the graphic editor's export, and fails on any.
- `upgrade-insecure-requests` is sent only over https, so a local production
  build on http still loads its own assets.
- `next.config.ts` adds HSTS (production), nosniff, Referrer-Policy,
  Permissions-Policy and COOP.

**Files are inspected before any parser sees them.**
- **Office files:** the zip is read with fflate first. Macros, macro-enabled
  content types, OLE and ActiveX parts, and external templates, frames,
  sub-documents and OLE links are refused. Limits: 2,000 entries, 100 MB
  inflated in all, and 100:1 per entry past 1 MB, checked again while
  inflating. A file without `[Content_Types].xml` is not an Office file.
  External hyperlinks are collected for the URL check.
- **PDFs:** JavaScript, Launch, embedded files, rich media, XFA, SubmitForm
  and action-bearing OpenAction or AA are refused, including inside
  compressed object streams. A stream in a filter the scan cannot decode is
  refused as too complex rather than skipped. `/URI` links are collected.
- **Images:** the size is read from the header before anything decodes it,
  with limits of 12,000 px per side and 40 megapixels. Video keyframes and
  page preview images are held to the same limits. An image whose size
  cannot be read is refused.
- **EICAR** (the antivirus test string) is refused anywhere in a file.

**Links.** `lib/security/url-check.ts` checks addresses offline. It blocks
unparseable addresses, schemes other than http(s), addresses over 2,048
characters, user names in the address, lookalikes of the business's own
domains (within two edits, after folding lookalike letters), mixed scripts
and known-bad hosts (`*.phish.test`, `*.malware.test` in mock mode).
Punycode and link shorteners are shown to a person, not blocked. IP literals
and ports are left to the SSRF guard, which knows the local test exceptions.
The business's own domains are only the ones its campaigns link to; pages
added as sources may belong to anyone. No reputation service is called yet:
Safe Browsing needs a key the owner has not supplied.

**Prompt injection.** Text from sources is scored for instructions aimed at
the AI (`lib/security/injection.ts`).
- **Normalised first:** invisible characters and Unicode tag letters are
  revealed or removed, lookalike letters folded, spaced-out words joined,
  lines joined (an instruction split across lines is one instruction), and
  base64 and hex runs decoded.
- **Pattern families in all six content languages:** instruction overrides,
  role and system tags, delimiter break-outs, exfiltration requests and
  markdown-image beacons, tool-call syntax, "put this in every post"
  manipulation, and personas. Text hidden from readers on a web page counts
  extra. One weak signal is not enough; a strong one is.
- **Quarantine:** a chunk scoring 0.5 or more is kept, but never offered to a
  model, used in retrieval or read for facts or style. The source says why.
  An owner can read it and release it, which reads the source's facts again
  and is audited.
- Stored chunks are stripped of invisible characters, so nothing hidden
  reaches a model even below the threshold.

**A malicious corpus that is never committed.** `tests/fixtures/malicious`
builds the attack files in memory (macro and remote-template documents, an
OLE presentation, a zip bomb, PDFs with JavaScript in every hiding place, an
enormous PNG header, a PDF/zip polyglot) along with lookalike and metadata
URLs. The injection set is about 45 attacks and 35 ordinary marketing texts
across six languages: every attack must be quarantined and no ordinary text
flagged.

**Security page.** Owners see the events (filterable, acknowledgeable) and
the quarantined sources at `/security`. M18 builds it into a security center.

### After review

A review of the milestone found eleven ways past the checks, and one
regression. All are fixed and have regression tests:
- **Regression:** the proxy handed pages the request from before the session
  refresh, so a page could read a stale session cookie.
- **Office:** relationship parts saved as UTF-16, and character references in
  a relationship's type or mode, slipped past the checks.
- **PDF:** object streams in filters other than plain Flate were skipped
  rather than refused, and links inside compressed streams or written as hex
  strings were missed.
- **Injection:** instructions split across lines or spelled in tag
  characters were missed. Two patterns could stall on a crafted page, so
  hidden text and page links are now read with an HTML parser.
- **Links:** a source page counted as one of the business's own domains, and
  a substring test could drop a real domain from the lookalike check.
- **Images:** preview images skipped the size limits, an unreadable size was
  trusted, and the JPEG reader stopped at padding bytes.

## M11. Approval rules and role enforcement

**Rules narrow who approves; they never widen it.** Owners can always
approve. A rule in Settings › Approval rules says which posts only an owner
may approve, matched on:
- what the post states: a price, a discount or a date;
- the channel;
- the campaign's objective;
- the language.

Every condition a rule sets must hold. Language tags are stored the way
campaigns store them ("pt-BR"), compared in any case, and a bare language
covers its regional forms ("es" covers "es-MX"). Presets cover the common cases
("Prices and discounts need an owner"), and the form shows how many current
posts a rule would cover. Only owners write rules (`save_approval_rule`,
`delete_approval_rule`); anyone else is refused, and the refusal is logged.
Both are audited. The validator accepts only the conditions the matcher
reads, so a condition is never silently ignored. Content types join in M15.

**What a post states is read when it is checked.** The post check stores
`post_variants.signals` (`lib/review/signals.ts`). A rule is only as good as
this reading, so it errs towards seeing a signal. A post states a price,
discount or date when:
- its copy or graphic text has an amount, percentage or date the claim finder
  reads;
- it cites a price, discount or promotion date fact;
- it shows a value a person supplied for one of those checklist fields, in
  whatever form it was written into the post's language;
- it repeats as a bare number ("now only 19.99") a price or discount that a
  fact or the campaign form states.

Every edit clears the check, so signals are current at approval. Posts
checked before this migration are checked again by it (their `checked_at` is
cleared and a check queued), so none can be approved with signals unread.
The claim finder reads English and Korean forms today; the Spanish, Japanese,
Chinese and Hindi forms it learns in M14 flow into signals too. Spanish
needed one change, made in M18: the post's language is passed in, because
Spanish writes 19,99 and 39.000 the other way round.

**Refused steps are logged and reported.** `transition_post` now returns
`{"ok": true, "version_id"}` or `{"ok": false, "denied", "rule"}` instead of
raising, so the refusal stays logged:
- an editor approving (`role_cannot_approve`);
- a reviewer approving a post a rule reserves for owners
  (`rule_requires_owner`, with the rule's name);
- approving your own submission while someone else could (`own_post`).

Approval refusals are high severity, so owners are notified. The review panel
explains which rule applies and who may approve. A reviewer a rule keeps out
sees Approve disabled with the reason; the server refuses anyway.

**Only the people who may approve a post are asked to.** Submitting notifies
the eligible approvers, not every reviewer.

**Self-approval when nobody else can.** Before M11, a workspace of one owner
and one editor could not approve a post the owner submitted. The rule against
approving your own submission now applies only while another eligible approver
exists. Otherwise the owner approves, and it is audited as
`post.self_approved`. The same applies when a rule leaves the owner as the
only possible approver. Suspended members (M12) will not count as approvers.

### After review

A review of the milestone confirmed these, all fixed with tests:
- Posts checked before the migration had no signals, so a new rule skipped
  them. The migration now checks them again.
- Signals missed values supplied through the checklist (a date written as
  "2027年3月31日") and prices repeated as bare numbers.
- A rule typed as "pt-br" never matched "pt-BR" posts.
- A list holding a null passed rule validation, which a check constraint
  lets through; every entry must now be a string.
- Editors on a post reserved for owners were also told reviewers approve it.
- Deleting or editing a rule another owner had just deleted reported a
  logged permission refusal. It now says the rule is gone and refreshes.
- Review emails went to every reviewer; they now follow the rules, like the
  in-app notification.

## M12. Access that can be taken away

M12 comes in two parts. The first, here, makes access revocable at all: a
member can be suspended, sessions can be ended, and every check needs a live
session. The second adds Google and Microsoft sign-in with policies that act
like a university's single sign-on.

**One gate for every membership check.** The four RLS helpers
(`my_workspace_ids`, `my_workspace_ids_with_role`, `is_member`, `has_role`)
now go through `private.my_memberships()`. A membership counts only when:
- it is active, not suspended;
- the access token's `session_id` names a session that still exists in
  `auth.sessions`, belongs to the same user and is not past `not_after`;
- that session started after the member's `sessions_valid_after` cut-off.

Every policy and function built on the helpers follows, storage included.
- **Signing out or ending a session works at once.** Access tokens stay valid
  for up to an hour, so checking the token alone would leave a signed-out
  device working until then. A token whose session is gone, or a token with
  no session at all, reaches nothing.
- **Cost.** EXPLAIN shows the gate as one hashed subplan per statement, not a
  lookup per row.

**Suspension.** An owner can suspend a member, giving an optional reason that
only owners see.
- The member keeps their place but reaches nothing in the workspace from
  their next request. Their sessions there end too, so reinstating them means
  they sign in again.
- An owner can also end a member's sessions in one workspace without
  suspending them; their other workspaces are untouched.
- **Suspended members count for nothing:** not as the workspace's only member
  (which lets an owner approve directly), not as approvers, not as owners in
  the last-owner checks, and they receive no alerts or review emails.

**What a member leaves behind.** Suspending or removing someone shows the
posts they scheduled and the accounts they connected. The owner chooses
whether those posts are cancelled and those accounts disconnected. A post
already going out finishes. An account with a post going out stays connected
and is named in the result. Removing a member used to leave both running.

**Refusals are logged.** Changing roles, suspending, reinstating, ending
sessions and removing now return a logged refusal to anyone but an owner.
Each re-checks the caller's ownership after taking the workspace lock, so an
owner demoted meanwhile cannot finish.

**People told why.** A suspended member, or one whose sessions were ended,
lands on a page that says so instead of a 404. Their attempt is logged for
the owners. A session ended elsewhere is asked to sign in again.

**Your sessions.** Account › Your sessions lists the browsers and devices
signed in, with when each started and was last active. Any but the current
one can be ended, and "Sign out everywhere" ends them all.
- Sign-in runs on the server, so the server passes the person's user agent
  to Supabase; otherwise every session would name the server.
- IP addresses are not shown, because they are the server's too.

**Signed links last 10 minutes,** down from an hour. Taking access away
cannot reach a link already handed out, so its life is kept short.

### Part two: Google and Microsoft sign-in

The setup guide for owners is in `docs/sso.md`.

**Supabase Auth does the sign-in; the database records how.** Login offers
"Continue with Google / Microsoft" once the app has that provider's client ID.
After the provider sends the person back, `/auth/callback` exchanges the code
for a session and calls `register_session`.
- **The provider comes from the session's own records.** The token's `amr`
  must show an OAuth sign-in within five minutes, and the identity is the
  person's one Google or Microsoft identity.
- **Supabase's source was read to settle this.** It does not move
  `auth.identities.last_sign_in_at` on later sign-ins, so that column cannot
  tell which provider signed in. When someone has both linked and nothing
  settles it, the session is not recorded, and a workspace requiring SSO
  refuses it.
- **Google's domain is the hosted-domain claim (`hd`).** A personal Gmail
  account has none, even with an email at your domain.
- **Microsoft's tenant** comes from the `tid` claim or the issuer address.

**Policies join the access gate.** `public.workspace_security` holds:
- whether SSO is required, and which providers;
- organisation domains and Microsoft tenants;
- a re-sign-in age in hours.

`private.policy_refusal` gives the reason a session fails it, and
`my_memberships` (the gate from part one) now requires none. Re-sign-in age is
measured from the session's start, which a token refresh does not move.
- **The refusal reasons:** `sso_required`, `provider_not_allowed`,
  `domain_not_allowed`, `tenant_not_allowed`, `reauth_required` and
  `idp_revoked`.
- **Each refusal is logged**, and the person sees a page that says which
  sign-in is needed.
- **Saving is checked.** Owners preview who a policy would shut out. Saving
  refuses a policy the owner's own session fails, so nobody can lock
  themselves out.

**The university-style cut-off.** At sign-in the app keeps the provider's
refresh token, encrypted with the same key as connected accounts.
- **Every 15 minutes,** a job refreshes it at Google or Microsoft. Owners can
  also press "Check sign-ins now".
- **Only `invalid_grant` counts as a cut-off.** It means disabled, deleted,
  revoked or expired. The session is then cut off everywhere at once, and the
  owners of every workspace the person is in get a high-severity alert.
- **Anything else changes nothing,** since it proves nothing: an outage, a
  misconfigured app, or Microsoft asking for MFA. The session is left alone
  and checked again.
- **Microsoft's rotated refresh token is kept.**

**A demo provider, because the real ones need the owner's accounts.** With
`AUTH_MOCK=1` and the app on localhost, "Google (demo)" and "Microsoft (demo)"
lead to a stand-in account chooser. It signs in with a password derived from
`AUTH_MOCK_SECRET`, then records the session as that provider's, with the demo
account's domain and tenant. The same page has a "provider admin" that turns
an account off, so the whole cut-off can be shown without real accounts.
- **Why it cannot be a backdoor:**
  - the app refuses it unless `APP_URL` is localhost;
  - only a local seed or a test creates demo accounts, so a hosted database
    has none;
  - its two functions open to signed-out visitors act only on demo accounts.
- **What it does not prove:** the real Google and Microsoft round trip. That
  is covered only by unit tests against recorded provider answers, and is
  listed in the closing report for the owner to try with real accounts.

**Not built: step-up for single actions.** The plan also had "sign in again
before approving or publishing" (step-up). The workspace-wide re-sign-in age
covers the main risk, a long-lived session; a per-action step-up is left for
later.

## M13. Independent fact checks

**Three checks, one status.** Every fact read from a source is checked in
the job runner (`crosscheck_facts`, `lib/facts/crosscheck.ts`):
1. *Grounding*: its value is written in the chunk it was read from, read the
   way the claim check reads copy (case, full-width digits, hidden
   characters), or every value it states (an amount, a date) is there. Where
   it was found is stored, so the Facts page can show it highlighted.
2. *A second reading* of the same chunks, compared in code: a subject at
   least 0.8 alike, the same attribute and the same value.
3. *Across sources*: the same subject and attribute with another value in
   another source is a conflict.

`facts.check_status` is derived by a fixed order: conflict, then
ungrounded, then what the second reading said (agreed or disagreed); a
reading that cannot check the fact leaves it unchecked. What each check
found is kept in `facts.checks`.

**Who may use a fact.** `facts.needs_person` is a generated column: true for
every price, discount and promotion date, for any fact with a date or a
currency whatever its attribute (the mock extractor files a date without
"until" or "from" under "other"), and for every fact whose status is not
agreed. `campaign_facts` returns confirmed facts plus unconfirmed ones that
need no person; the snapshot generation saves is gated the same way when it
is read back, so a fact that later turns out to conflict is no longer
treated as backed. Facts people supplied to one campaign were confirmed when
they were typed and are not checked.

**The second reading.** With `AI_CHAIN_CROSSCHECK` set, a model reads the
chunks again without seeing the first extraction, and must quote the words
each fact comes from. A second fact counts only if that quote and its value
are really in the chunk, so a model cannot vouch with words it made up.
Subjects are compared by the share of character pairs they have in common,
which works for Korean and Japanese as well as English; a subject of two
words or more that the other repeats in full counts as 0.85, so "Pro plan"
and "Pro plan monthly price" match. Values are compared as the claim checker
reads them, so "20% off" and "20 percent" agree and "KRW 49,000" and "$39" do
not.

**The rule-based pass is the mock and the fallback.** Offline, without a
chain, past the daily allowance (200 readings a workspace), or when the
model cannot answer for any reason, a rule-based pass decides instead, so a
check never waits and never blocks anything. It reads the sentence the
value is in: a price must be the one amount there, a discount the one
percentage, an end date the last date and a start date the first. A
sentence that gives one thing two prices ("KRW 49,000 per month, shown as
$39 abroad") disagrees, because no reader can tell which the fact means.
That is the one fixture value the mock disagrees on (the brochure's $39); it
comes from a real ambiguity rather than a planted error. Features, terms and
other wording cannot be checked this way and stay unchecked, so they wait
for a person when no model is set up.

**Conflicts.** Only values the claim checker can read take part (amounts,
percentages, dates, phone numbers, links, numbers): two wordings of a
feature are not a conflict. Facts about similar subjects are grouped, and a
group is a conflict when two of its facts from different sources disagree.
Confirmed facts take part, so a new source can contradict what a person
already confirmed; a confirmed fact stays usable until someone chooses.
"Use this value" confirms one fact and rejects the rest in one call
(`resolve_fact_conflict`, owners and editors, audited). "Keep both", not in
the plan, closes a conflict between facts that are about different things
(two products with similar names) without changing them. A resolved
conflict records the facts decided about, and a group made only of those is
not opened again; a new fact with another value opens a new one. Open
conflicts are worked out again from scratch after every source's check and
after any person's change.

**What starts a check.** `ingest_facts` queues the source's check once the
last batch is read; the source is ready before its facts are checked. The
check's payload names the source as `source`, not `source_id`, so a failed
check never fails the source; facts it did not reach stay unchecked and so
wait for a person. A changed value resets its checks (a trigger), so a fact
a person corrected and later sent back to review cannot keep an "agreed" it
never earned. A person's decision, an edit or a deleted source queues the
conflict pass (one at a time per workspace) and checks again the posts whose
missing detail was waiting for that fact. The migration queues a check for
every ready fact source, because facts read before it would otherwise wait
for a person forever.

**Drafting waits for the checks it needs.** A campaign drafted the moment
its source turned ready would find every fact unchecked. So
`generate_campaign` holds (5 seconds at a time, without using an attempt)
while a check of one of its sources, or the workspace's conflict pass, is
running or due within 30 seconds. A check that is not about to run is not
waited for.

**Flags say why a detail is missing.** A required detail backed only by
facts waiting for a person is a `missing_fact` flag whose detail is
`{"reason": "awaiting_confirmation", "facts": [...]}`. Once a person
confirms one, the posts are checked again and the reason becomes
`confirmed_since`: the fact can be supplied, or the posts written again.
`write_campaign_again` writes every post of a ready campaign again from the
facts as they are now; it is refused once any post is in review or further,
or being changed, because every post is replaced.

**Tests share the machine.** Three tracks build at once, each with its own
Supabase stack and app port. `TEST_PAGE_PORT`, `SUPABASE_DB_URL` and
`MAILPIT_URL` point the tests at a stack's own ports; their defaults are the
usual ones.

**The Facts page.** A workspace page under Create, with tabs by what is
left to do: Needs a person (unconfirmed facts that must wait), In use
(agreed facts that need no person, which the AI already uses and which stay
listed for review), Confirmed and Rejected. Each value shows its check badge,
what a second reading read instead, and the words it was found in, with the
value marked. Bulk confirm takes only facts both checks agreed on: a person
selects them on the page they are looking at, and the server confirms only
those still agreed. Conflicts sit above the tabs, side by side. Details
people supplied to one campaign stay on that campaign's page. A missing
detail's flag says when facts waiting for a person could give it and links
to the Facts page, and once one is confirmed it says so and the campaign
offers **Write the posts again**, which asks first, as Retry after a failure
does.

**Every test confirms what the checks agreed on.** The end-to-end journeys
that write a campaign from `notes.docx` now confirm its two prices on the
Facts page first (as an owner would), so their assertions are unchanged; a
separate spec covers what happens when nobody has. Generation tests in the
database suite insert reviewed facts for the same reason.

### After the review

A review (four finders, each followed by a sceptic) confirmed 23 findings;
all are fixed. The ones that change behaviour:

- **Write the posts again locks the posts.** It checks them under a lock,
  allows only drafts (asked-for changes are a reviewer's work too), and marks
  them busy, which review refuses, so nothing can be submitted or approved
  while the job waits to replace them. The job itself never deletes a post
  past draft: it hands the campaign back as it was.
- **A decision covers what the person saw.** "Use this value" and "Keep
  both" send the facts the card showed; when a source joined the conflict
  meanwhile, nothing is decided and the page shows it again. "Use this value"
  confirms every fact stating the chosen value (by number, currency and date,
  else by wording) and rejects only the rest. Only "Keep both" stops the same
  facts from forming a conflict again; after "Use this value" a rejected fact
  sent back to review is in conflict again, so it cannot become usable
  unseen.
- **Money or a date filed under another attribute waits too.**
  `facts.states_money_or_date` is written by the checks from what the value
  says ("20% off" under "other") and is true until they have read it; it
  feeds `needs_person`.
- **Wording facts compare their words.** For features, terms, hours and the
  like, equal numbers are not enough: a negation on one side ("not",
  "non-", 없, ない, 不, sin, नहीं), another unit after a number ("30 days",
  "30 minutes") or different wording makes them differ.
- **Only the closest subject decides a model's reading**, and the rule pass
  must find every value the fact states, including the currency and year it
  was filed with; a contact must be the only one of its kind in its
  sentence. A date written without a year takes its year from the dates
  around it ("December 20 to January 5, 2027").
- **Checks never overwrite a person.** A check result is saved only if the
  fact has not changed since it was read; a correction made meanwhile keeps
  its reset. Posts that cite a fact that stops being agreed are checked
  again, so the claim it backed is flagged.

**Left for other milestones.** Refusals here still raise (`not_allowed`);
the logged refusal shape (X1) comes with M10. `untrusted()` keeps its fixed
delimiters: the router's cache key hashes the instructions, so a random
boundary per call would have to be named in the message, not the
instructions.

## M14. Content languages and the culture comparison

**Six languages, five a campaign.** Campaigns offer en, ko, es, ja, zh-Hans
and hi (`CONTENT_LANGUAGES` in `lib/campaigns/model.ts`); any other BCP 47
tag can still be typed in and is written by the model, with the claim check
reading its digits. Chinese is `zh-Hans`, not `zh-CN`: the script, not the
region, decides fonts and line breaking. A campaign has at most five
languages because each further language is one writing call against the
free tiers' daily limits; the form says so and disables the remaining boxes
once five are chosen, and the server refuses a sixth. The workspace default
language offers the same six; a workspace already set to another tag keeps
it, shown as its own option.

**The claim check reads each language's own forms.** `lib/facts/verify` is
now a core plus one file per language, with the passes listed in order in
`passes.ts`, so a new language adds its patterns where they belong rather
than at the end. Money as each language writes it (12.999,99 €, 1,299円,
3.5万元, ₹1,29,999 and ₹1.5 लाख), numbers in Chinese characters, dates,
weekdays and months, and discounts as written: 8折 is 20% off (the share
paid, not the share taken), 2割引 is 20% off, 半額 and mitad de precio are
50%. A numeric date like 3/4 is read day first when the post's language
writes dates so (`writesDayFirst`). A form the check does not know still
leaves its digits to be backed, so an unread price is flagged, never passed.

**The offline writer writes natively.** `lib/ai/mock-words` has one file per
language with its own register and forms (tú in Spanish, です and ます in
Japanese, आप-form verbs in Hindi), so mock mode shows what each language
looks like and every post it writes passes the claim check with only the
facts it cites. The offline extractor reads the same forms, tested on a
Spanish fixture page.

**Adaptation notes are kept, not trusted.** Drafting and transcreation may
return a register and up to six notes on what was adapted (tone, numbers and
dates, call to action, length, and so on); they are stored per campaign and
language in `campaign_language_notes`, written only by the job runner. A
model's note is dropped if it states a number, since the copy is where facts
are checked, and is shown as the model's own English with a line saying so.
The offline writer stores template keys instead, which the interface
translates into English and Korean.

**The comparison is measured, not generated.** Campaign › Languages shows up
to three languages side by side for one channel, chosen in the address so a
comparison can be shared: the copy, its length as the channel counts it,
sentences by the language's own segmenter, emoji, hashtags, and the register
read from words that mark it in that language (です, 해요, usted, 您, आप and
so on), with those words shown as the reason. "Same fact, different form"
lines up how each language wrote each fact the posts cite, as the claim
check reads it (20%, 20 %, 20%オフ, 8折). Nothing on the page calls a model,
so it is free to open and never invents a figure. The intended register
from the notes and the register read from the copy are shown separately; when
they differ, that is worth a reviewer's look.

**Scripts are drawn with their own faces.** Graphics draw Japanese and
Chinese in Noto Sans JP and SC ahead of the brand kit's Korean fonts, so Han
characters take their Japanese or Chinese forms, and Devanagari falls back
to Noto Sans Devanagari (`fontStack(key, text, language)`). The fonts are
self-hosted Fontsource files in unicode-range slices, so a page downloads
only the slices its text uses. Line fitting never starts a line with closing
punctuation, small kana, ー or a danda, and never splits a Devanagari
conjunct. On pages, `:lang(ja)` and `:lang(zh)` use strict line breaking and
`:lang(hi)` taller lines.

**Considered and not done.** Asking a model to compare the languages (cost
per view, and figures it could invent); storing the measures (they are
cheap to compute from the copy and would go stale on every edit);
right-to-left languages (none of the six; the layout would need logical
properties throughout first).

### After the review

- Spanish copy writes amounts in currencies it has no symbol for with the
  code ("39.000 KRW"); the check read that as 39 won. A number written the
  Spanish way before a currency code is now read so in Spanish copy only
  (in English, 1.500 USD stays a dollar and a half). "12,5 %" is one
  percentage in any language, so a 5% fact can no longer back it, and the
  offline extractor reads it as 12.5.
- A link followed by a danda ("…/terms।") ends at the danda.
- The offline extractor reads 割 as a discount only with 引 or オフ
  (お客様の8割 is 80% of customers), and tells a start date from an end
  date by the word right after it (4月1日から, 3월 1일부터, 1 मार्च से).
- The offline writer writes 折 only when it reads back exactly (33.33% off
  stays a percentage). Languages it writes with English sentences get no
  notes rather than English's, and English's register is casual, as its
  copy reads.
- Graphics take the post's language from the scene, so a Japanese post's
  kanji-only headline (期間限定) is drawn in Noto Sans JP, not SC. Lines
  never start with 〜, ・ or a doubled mark either.
- The comparison counts emoji as a reader sees them (one per family or
  flag, none for ™ or ®), reads Korean endings followed by an emoji or "~",
  no longer takes "compra" and "reserva" for tú imperatives, and reads
  Hindi markers as whole words (करोड़ is not करो). Placeholders show as
  chips, a language named twice in the address is one column, and the fact
  table can be scrolled from the keyboard.
- Japanese and Chinese inside the Korean interface break between
  characters again (keep-all no longer carries over).
- The form shows how many languages are chosen and, when typed tags go
  past five, how many to remove.
- Numbers the check misread: in Spanish copy, 10.000, 39,5, "2 millones"
  and "5 mil" are read as Spanish writes them; Hindi हज़ार after digits is
  a thousand; every Hindi number word to a hundred is read, lakh and crore
  as magnitudes, and any other word where a number goes ("कई लाख रुपये")
  is flagged as unread rather than skipped; 2割5分 is 25%.
- The reader kept only the first mark on a letter, so Devanagari words with
  two (हज़ार, पाँच) never matched. A letter now keeps all its marks.
- A bare-domain pattern let a run of digit labels ("1.0.1.0…") be read two
  ways each, so a hundred characters took minutes (this predates M14). A
  label of Korean, Japanese or Chinese now needs one such character, and the
  same input takes milliseconds.
- A second, bounded review of the claim check found more forms it did not
  read, now read: Hindi fractions (डेढ़ सौ, ढाई हज़ार, साढ़े 3 लाख, पौने दो
  सौ), Spanish "1.500 millones" and "un millón", "un" as an article ("un
  diecinueve por ciento" is 19%), the ordinal day "1º de abril", Chinese
  9块9, 两块五 and 一元, 三成 as 30% off, and percentages in Han numerals
  (五パーセント). Number words in other spellings remain the weakest part:
  where a word stands in a number's place and cannot be read, it is
  flagged, but a language's rarer idioms may still be read as a smaller
  claim.

## M15. Content types

**Taxonomy.** Eight types (informative, entertaining, inspirational,
promotional, announcement, behind the scenes, social proof, interactive) and an
optional tone (playful, warm, professional, bold), as enums. Every label keeps
where it came from: the campaign, the classifier, or a person
(`label_source`). Approval rules by content type wait for M18, because Track 1
owns `approval_rules`.

**Data.**
- `campaigns` gains `content_type`, `tone`, `recommendation_id` and
  `experiment_arm_id`. The last two get their foreign keys in M17, with the
  tables they point to.
- `create_campaign` is dropped and created again with the two new optional
  parameters. Replacing it in place would leave two overloads, and the Data
  API cannot choose between them.
- `post_variants` gains `content_type`, `content_type_source` and
  `content_type_confidence`. New posts take their campaign's type in a
  `before insert` trigger, so the generation jobs did not change.

**Generation.**
- Per-type and per-tone guidance lives in `lib/ai/content-types.ts`. It joins
  the draft, transcreate and rewrite prompts through one shared function, as
  instructions and never inside an untrusted block.
- The entertaining guidance says humour never changes, exaggerates or invents
  a fact.
- The offline writer opens each post with a per-type line in English and
  Korean. The lines carry no numbers, so they can never state a fact; a unit
  test checks this with the claim finder.
- Spanish, Japanese, Chinese and Hindi lines come at the M18 integration,
  after Track 2 splits the offline writer by language.
- The social proof line invites what customers say and never claims any
  approval. The casual announcement line does not say the thing is already
  here, because a start date may be in the future.
- The offline writer does not vary by tone. Tone reaches the model's prompts
  only.
- A rewrite follows the campaign's type, even when a person chose another type
  for that post.

**Classifier** (`lib/analytics/classify.ts`).
- Rule-based word lists for English, Korean, Spanish, Japanese, Chinese and
  Hindi, plus the plan's strong signals:
  - a question means interactive;
  - two or more numbered lines mean informative;
  - money or a percentage means promotional;
  - a quoted, attributed testimonial or a star rating means social proof.
- Ties go to a fixed order, so the result never depends on object order.
- Text is NFKC-normalised first. The word lists go through the same
  normalisation, because NFKC also changes Korean jamo such as ㅋ.
- On a hand-written set of 97 captions in six languages it agrees on 96
  (99%). The same person wrote the set and the word lists, so expect less on
  real captions. That is why imported captions also go through the AI
  classifier (M16).
- The review found real gaps the set missed, each now covered by a test:
  - curly apostrophes;
  - questions in the middle of Chinese or Japanese text;
  - the English and Spanish lists both counting one word (now one list per
    language);
  - dates such as 4/5 read as star ratings, and times read as list numbers;
  - prices with the currency after the amount;
  - entries matching inside other words (笑顔, 元旦, 짤막);
  - slow input (the text is cut to 5,000 characters before anything scans
    it).
- `check_post` labels each post with one conditional update. It writes only
  where the type is unset or came from the classifier, so a person's or the
  campaign's choice is never replaced, even when the two race.

**AI twin.**
- `classify_content` runs on the light chain (`AI_CHAIN_VERIFY`), 20 captions
  a call, cached by their text.
- Each caption is an untrusted block, so instructions inside one are ignored.
- The rules are both its offline answer and its fallback when the daily
  allowance (300, in `lib/ai/quota.ts`) is spent or no model answers.
  Classifying never waits.

**People.** Owners and editors can change a post's type
(`set_post_content_type`). The change is audited and shows in the activity
log, and the classifier leaves it alone from then on.

**Interface.**
- The campaign form offers the types as labelled choices with a one-line
  description and the type's colour, plus a tone select.
- The campaign header, the post cards and the post page show the type. On the
  post page, owners and editors can change it.
- M9 did not add the planned `lib/ui/palette.ts`, so this milestone does: one
  `--chart-n` colour per type, used on every chart and dot. A name always
  sits next to the colour.

## M16. Analytics: metrics, imports, the board

**Scope change.** The spec left engagement analytics out of scope. The owner
moved it in for this phase. It covers every post published from the app,
plus the videos imported, with their views, from connected Instagram and
Facebook accounts. YouTube is not included.

**Data.**
- `content_items` holds one row per post or video. It records:
  - its origin (the app's post, or imported) and its account;
  - links back to the scheduled post, the post and the campaign;
  - media kind, caption, link, date and duration;
  - language and content type, each with where it came from;
  - the latest metrics.
- `metric_snapshots` keeps one row per item per day. Old snapshots thin to
  one a week after 30 days (`metric-snapshots-thin`, daily). The raw answer is
  capped at 4 KB.
- `analytics_syncs` holds each account's sync state, its cursor and the
  metrics it refused.
- Members read all three. Only jobs write, apart from a person's content type
  (`set_item_content_type`) and "Sync now" (`request_analytics_sync`, owners
  and editors, six an hour).

**Tracking the app's own posts.** A trigger on `scheduled_posts` creates the
item when a post is published, and queues metric reads an hour, a day and a
week later. The migration backfills posts published before analytics
existed, such as the owner's first Bluesky post. The publishing job is
unchanged.

**Deleting data with the account.** A trigger on `social_accounts` handles
deletion, so the disconnect and Meta revocation functions keep their bodies:
- disconnecting deletes that account's imported items, their snapshots and its
  sync state, and stops its queued syncs;
- a Meta data deletion request (`revoke_meta_accounts(…, wipe)`, which already
  rewrites `external_id` to `removed:…`) deletes all of the account's items,
  the app's own posts' numbers included.

**Jobs.**
- `sync_account_media` reads one page and queues the next with its cursor,
  for at most 20 pages and 180 days.
- `sync_metrics` reads one batch and queues the next, or reads a single item.
- `classify_content` labels up to 20 imported captions.
- Payloads name `account` and `item`, never `post_id`, `campaign_id` or
  `source_id`, so a failed sync never marks a post or campaign.
- A cron job (`analytics-sync`) queues every active account every six hours.
- Rate limits and server errors wait and retry. A missing permission or
  expired token is recorded and shown, and the account itself is left alone.

**Adapters** (`lib/channels/analytics.ts`, separate from publishing).
- Each defines `listMedia`, `fetchMetrics`, `metricsScopes`, `primaryMetric`
  and `batchSize`.
- Instagram and Facebook use Meta's current metric names, checked on the
  build day (see `docs/platforms/*`). The removed metrics are never asked
  for. A metric refused with error 100 is dropped for that account and the
  call is repeated.
- Bluesky reads its public counts. Without views, it is judged by
  engagements.
- LinkedIn shows "Metrics not available".
- An empty answer is stored as null, never as 0.

**Insights permissions are opt-in.** Asking for a permission the Meta app does
not have yet would make every connect fail. So the ordinary connect asks only
for what publishing needs. "Turn on analytics", offered to owners on the
accounts page, connects again with `instagram_business_manage_insights` or
`read_insights` added. Without them the board shows "Reconnect to turn on
analytics". Real-mode reading is built and unit-tested against recorded
answers, but verified only in mock mode until the owner adds those
permissions.

**Mock data** (`lib/analytics/mock.ts`).
- A mulberry32 stream seeded from the account id gives 36 Instagram and 24
  Facebook videos over the 180 days before the account was connected, so
  their dates never move.
- Metrics are a pure function of the item and its age. Views level off within
  about a week.
- The planted effects are sized for M17's floors:
  - entertaining Reels in Korean in the evening win views (12 items);
  - informative videos win saves and watch time;
  - promotional videos get fewer views.
- A unit test checks that the classifier reads every mock caption as the type
  it was written as. A hash test pins the data.

**The board** (`/analytics`).
- Filters are kept in the URL: period, account, content type, language, media
  and campaign.
- Totals show the change from the period before.
- Charts:
  - views by week posted, stacked by type;
  - median views and engagement rate per type, with each type's count, over
    items at least 14 days old;
  - a day-by-time heatmap of median lift.
- Each chart has a summary sentence, a "View as table" toggle, and no
  animation.
- A list of posts and videos lets owners and editors correct a type. On
  phones the control is in the item's details.
- The item details open in a sheet with its own URL and show a sparkline of
  daily views.
- A CSV export uses the same filters. Its cells are neutralised so a caption
  cannot run as a spreadsheet formula.
- Mock data is labelled "Demo data".
- The dashboard gains the views of the last 30 days, and Analytics joins the
  Overview group in the sidebar.
- The board loads at most 5,000 items per workspace, newest first, a page at
  a time. It says so when there are more.

**What the review changed.** An 8-agent review (finders, then sceptics)
confirmed 18 findings, all fixed with tests:
- **Database:**
  - a post's second type change now reaches its items;
  - an import that was running when its account was disconnected or wiped can
    no longer write videos, or its sync state, back. A trigger takes a share
    lock on the account and refuses inactive or wiped accounts;
  - "Sync now" and the schedule leave an import already under way alone, so
    its cursor is kept.
- **Jobs:**
  - one media item with no insights no longer turns a metric off for the
    whole account;
  - Facebook moves on from Reels to other videos at the import window's
    start, instead of stopping;
  - the mock lists newest first, as the platforms do, so a late sync imports
    everything.
- **Numbers:**
  - the Data API returns at most 1,000 rows a request, so items are now read
    a page at a time;
  - a note says that newer items are still gaining views, which makes the
    current period look lower than the last;
  - the type comparison and heatmap look back at least 90 days, since they
    use items 14 days old;
  - counts beside a median count only the items it is of;
  - strategy comparisons can reach "strong" on their p-value;
  - a tile with nothing earlier says so, without claiming nothing was
    posted.
- **Interface:**
  - after "Sync now" the board refreshes for one minute, then stops;
  - the item sheet is wide enough on phones, and its sparkline has its table;
  - "Reconnect to turn on analytics" goes away once the scopes are granted;
  - the Korean wording is fixed;
  - words never get the tight tracking meant for figures.
- **Refuted, so left as is:** the fallback baseline using later posts. It is
  the documented rule for an account's first posts.

## M17. Strategy comparison, recommendations, experiments

**Measuring** (`lib/analytics/measure.ts`).
- An item is compared only once it is 14 days old; younger ones show as
  maturing.
- Lift is the item's views (engagements on Bluesky) divided by the median of
  the same account's mature items from the 60 days before it.
- With fewer than 3 of those, the median of all the account's other mature
  items is used instead, so the earliest posts still have a lift. With none,
  there is no lift.
- Engagement rate is interactions (likes, comments, shares and saves, as
  reported) divided by views, where views are counted.
- Times of day are morning (5–11), afternoon (11–17), evening (17–22) and
  night, in the workspace's zone.

**Statistics** (`lib/analytics/stats.ts`).
- Median and IQR use R's type 7 quantiles.
- The 90% bootstrap interval of the median uses 2,000 resamples. Its seed
  comes from the sorted, rounded values, so row order never changes it.
- Mann–Whitney on log lift uses the normal approximation with tie and
  continuity corrections, as R's `wilcox.test(exact = FALSE)`. The golden
  tests use R's documented examples and hand-worked ties.
- Labels:
  - not enough data: under 5 items;
  - strong: at least 8 items, p below 0.01 and an interval clear of 1;
  - suggestive: p below 0.1 or an interval clear of 1;
  - otherwise inconclusive.
- A comparison between two strategies is labelled on its p-value alone: strong
  at 8 items or more with p below 0.01.
- Every page says these are correlations, not causes.

**Recommendations** (`lib/analytics/recommend.ts`).
- They come from the measured numbers alone. Each dimension is used, and the
  pairs content type × language and content type × channel. Each group's log
  lift is shrunk towards the workspace's average as if 5 average items were
  added (empirical Bayes).
- Do more needs n ≥ 8 and an interval whose low end is above 1.1. Do less
  needs n ≥ 5 and a high end below 0.9. Try this is for 2 to 7 items whose
  median is above 1.25.
- A pair is shown only when it says more than either half alone.
- Nothing is recommended from fewer than 10 measured items.
- Both lift and engagement rate are used.
- On the mock accounts the engine finds the planted effects:
  - entertaining in Korean: Do more;
  - promotional: Do less;
  - informative: Do more on engagement.
- The `compute_recommendations` job runs nightly (cron) and after each
  account's metrics pass, and an owner or editor can ask for it (four times an
  hour).
- Each run stores the evidence. A card a person dismissed stays dismissed, and
  a card the data no longer supports is marked stale, not deleted, because
  campaigns may point at it.

**Wording.**
- A model may word a card (task `phrase_insights`, light chain, at most 3
  calls per run, daily allowance 60), in English and Korean.
- Every number in its text must be one of the evidence's own, checked with the
  claim finder from `lib/facts/verify`. Numbers written as words are refused
  in English and Korean (see the review notes below for which ones).
- Any mismatch throws the wording away, and the card uses its template.
- The numbers on a card always come from the evidence, never from the
  model's text. The card's headline figure is the shrunk estimate, labelled
  "Conservative estimate", so it can sit below the observed interval.
- Offline, the template is the answer.

**From a card to a campaign.**
- "Create campaign from this" opens the new-campaign form with the type, the
  language and channel the card names, and the card's best posting times.
- `create_campaign` takes the recommendation, checks that it belongs to the
  workspace, and stores it. It is dropped and recreated, as in M15.
- Once that campaign's posts are 14 days old, the card shows what they did
  next to what was expected.

**Strategies.**
- A strategy is a saved filter over content type, media kind, language,
  channel or account, weekday, time of day, tone and campaign.
- The database checks the dimension names and list sizes.
- The compare page puts 2 to 4 side by side, from saved strategies,
  "everything posted" or a single type. It shows each one's median lift with
  its interval and every item as a dot over the middle half of its results.
  The axis is logarithmic, so 0.5× and 2× sit equally far from usual. A table
  holds the same numbers, with p against the first.
- A strategy that is a single content type keeps that type's colour, so the
  board and the comparison agree.

**Experiments.**
- `start_experiment` creates one campaign per content type (2 to 4) from one
  brief, in one transaction, each linked to its arm.
- Names come from the app in the person's language.
- The page suggests posting times for the next days: the same hour every day,
  the arms taking turns, and each round starting with a different arm. The
  hour is the board's best block, or 18:00.
- Strategies joins the Overview group in the sidebar, next to Analytics.
- The readout appears once every arm has 5 items that are 14 days old.

**What the M17 review changed.** Four finders (database, engine, pages,
interface), each followed by a sceptic: 20 of 23 findings confirmed. Three
were refuted:
- the database check on strategy definitions is looser than the app's own
  check, but nothing writes around the app;
- non-type series using type colours still keeps one colour per type;
- the engine taking minutes on 5,000 items had already been fixed by the
  linear-time bootstrap.
- The job never writes a card's status from what it read earlier. New cards
  are inserted only if missing, changed cards are updated without their
  status, and a stale card is revived only while it is still stale. A
  dismissal made during a run therefore stands.
- A dismissed card no longer takes one of the eight places, so the next
  strongest card is shown in its place. It is not recomputed either.
- Kept model wording is checked again on every run against the new
  evidence. If any number in it no longer matches, it is worded again or
  falls back to the template. A change of kind, confidence or n also means
  new wording. Comparing the raw evidence instead would re-word every card on
  every sync, because the lifts move a little each time and the database
  returns object keys in its own order.
- The number check is stricter:
  - Only numbers the model is given are allowed: n, maturing, the ratios as
    printed, and the 90 of the interval. Slot hours and the 14- and 60-day
    windows are not, since the model never sees them.
  - A count can no longer pass as a multiplier ("11x", "19배"). After x, ×,
    times or 배, only the measured ratios count.
  - Numbers written as words fail whether or not the claim finder reports
    them:
    - English number words, -fold, and doubled, tripled, quadrupled, halved;
    - Korean native numerals and their tens before a counter ("열다섯 건");
    - Sino-Korean numerals before 배, a percent or a post counter ("십오 건");
    - 절반.
    A lone 이 or 일 before 건 or 편 is allowed, because it is nearly always
    "this" or "one".
  - A claim with no ASCII digit fails rather than reading as 0.
- At most 3 model calls a run, accepted or not, and none started after 30
  seconds. A model that keeps failing the check costs no more than one that
  passes.
- Predicted against actual: the prediction is the card's conservative
  estimate when its first campaign is recorded, and it is kept from then on.
  The card's own estimate later takes in that campaign's results and would
  drift towards them. Cards that are no longer active but had campaigns
  started from them are listed under "Earlier recommendations you acted on",
  so the result does not disappear when a card goes stale.
- Below 10 items that are 14 days old, the page says recommendations need
  more data, not "nothing stands out".
- Pages:
  - The experiment form ticks sources by default only when there are 50 or
    fewer.
  - Recommendation languages outside en and ko are kept in the prefill.
  - Refresh polling stops after a minute and on leaving the page.
  - Long experiment names truncate instead of widening the page.
  - The compare page has one confidence column, against the first strategy;
    the chart's table calls its own column "Against usual".
  - The prefill notice no longer claims fields the recommendation did not
    name.
  - The four new audit actions have activity sentences.

## M18. Security center, final dashboard, demo seed, release

M18 pulls the phase together on `main` once the tracks' milestones land. It
is written up as each part is built.

**Merging the tracks.** Tracks 2 and 3 each work on their own branch and
stack, and say when a milestone is ready. Track 1 then:
1. merges the branch into `main`;
2. resolves the overlap: message files deep-merged by script, lists such as
   the job handlers and the nav taken from both sides, decisions kept in
   milestone order;
3. checks that no migration of theirs re-creates a function another
   milestone changed, so one track cannot silently undo another;
4. applies their migrations to the local stack and regenerates the types;
5. runs every gate on the result before pushing.

M13 (fact checks) and M15 and M16 (content types, analytics) were merged
this way. The only fix needed afterwards was one test locator: post cards
now also link to the facts.

**Flaky only on a shared machine.** With three stacks building and testing
at once, some browser tests time out and some database tests race the job
runner of the owner's dev server on :3000, which claims queued jobs the
tests meant to run themselves. Every such failure was rerun alone before
being called real; none so far was. CI, with no dev server and no other
stacks, runs everything clean.

**A live dark-mode switch was not a defect.** Track 3 measured sidebar text
at 1.15:1 right after the OS switched to dark without a reload. Measured
again a moment later, every sidebar colour had switched. The items fade
their colour over 150 ms, and the scan had caught the fade.

**Security center.** The Security page now opens with a checklist:
- Google or Microsoft sign-in required;
- signing in again after some hours;
- a second active owner;
- approval rules in use;
- nothing held back from the AI;
- no unreviewed high-severity alerts.

Each gap links to where it is closed. Below the checklist are:
- the sign-in policy;
- the quarantine;
- the event log, which downloads as CSV. Cells that a spreadsheet would run
  as a formula are defused, so an attacker-chosen reason cannot run when an
  owner opens the file.

**Alerts by email.** High-severity events also reach active owners by email
when Resend is set up. The first event queues one job per workspace, which
emails a digest of everything not yet sent. If another digest went out in
the last ten minutes the job waits, so a burst of refusals becomes one
email.

**Approval rules match content types,** now that M15 is in. A post nothing
has labelled yet matches any content-type condition, so a rule never lets a
post through only because the classifier has not run.

**Dashboard.** Two next steps join the list:
- facts waiting for a person to confirm;
- for owners, first in the list, unreviewed high-severity security alerts.

**Demo seed.** It never deletes a workspace that holds a real connected
account. Such a workspace is renamed "(previous)" and the new demo is built
beside it, and removing the demo refuses until the account is disconnected.
It now also adds:
- an approval rule;
- three people who sign in through the demo Google and Microsoft. One of
  them, Hana, is an owner: the password owner can't save a policy that
  requires Google or Microsoft, because it would shut them out too;
- a flyer that contradicts the menu (from M13).

It queues the video imports the way the six-hourly schedule does, not
through "Sync now", so reseeding several times an hour never stops halfway
on that button's limit.

M17 (strategies, recommendations, experiments) was merged the same way as
the others. The dashboard now leads with the strongest recommendation, read
by the same query as the Strategies page.

**Where milestones meet.** Each track reviewed its own work, so a review of
`main` looked only at the joins between milestones. Six reviewers each
took one angle (the access gate, approval integrity, untrusted input, the
lifecycle of a post, migrations, the UI). Two sceptics checked every
finding, each with a different lens. Of 24 findings, 14 were confirmed by
both. All 14 are fixed, and each has a test in `tests/rls/cross-track.test.ts`
or next to the code it touches.
- **A label chosen to pick the approver.** An editor could relabel a
  promotional post "informative" and take it out of an owners-only
  content-type rule. Labels stay editable; people correct the classifier.
  But each check now also keeps the classifier's own reading beside the
  label, and a rule applies when the label, that reading, or the type the
  campaign asked for says so.
- **A price written as a bare number.** M13 holds a price back until a
  person confirms it, and the signal finder only knew cleared facts. So
  "only 39 a month" did not count as a price for the rules. The finder now
  knows every price and discount the campaign's sources state, cleared or
  not.
- **A check that started before an edit.** It could stamp the post as
  checked over the newer copy. A check now stops if an edit queued it again
  while it ran.
- **Links blocked at the source but backed by the brief.** Every link in a
  post's copy now goes through M10's link check at each post check. A
  blocked one opens a flag that blocks approval, however it got there.
- **"Write the posts again" after a post went out.** It would have deleted
  the published record and the analytics that follow it. It is now refused
  once any of the campaign's posts was published.
- **A Meta deletion request and a post still on its way out.** The post
  finished after the wipe and brought an analytics item back. So did the
  M16 backfill, for accounts wiped before it ran. Neither can now, and the
  backfill's items for such accounts are removed.
- **Made-up numbers on a real post.** In mock mode the analytics schedule
  wrote demo metrics onto the owner's real Bluesky post. A real account now
  gets no analytics while channels run in mock mode.
- **The security log.** The CSV stopped quietly at 1,000 rows (the API's
  cap); it now reads page by page. The list breaks less: it counts first, so
  marking the last events on a page reviewed shows the page before instead
  of "Nothing has been logged". Reasons from M11 and M12 are written out
  in the log and in the emails, not shown as codes.
- **Times without a zone.** The suspend dialog now shows the person's
  scheduled posts in the workspace's time zone, and names the zone.
- **"3 posts wait for your review"** was shown to a reviewer when the rules
  reserved all three for owners. The count is now of posts the person may
  approve, worked out as the approval itself is.

The refuted findings were mostly already handled elsewhere: for example,
the alert digest does come back for events beyond its first 50.

**M14 merged last.** Its migration re-creates nothing another milestone
changed. Two things needed a choice:
- **The same bug, fixed twice.** The link check added above read a contact
  email in a post as a link and opened a flag. Track 2 fixed it by leaving
  emails out of the check; `main` fixed it by checking an email by its
  domain. `main`'s fix stays, because `hello@harb0r-bakery.com` is exactly
  the lookalike the check is there to catch.
- **The order of job types.** Generated types follow the order a fresh
  database creates enum values in, and CI compares them. `main`'s order
  matches that, so it stays.

**Native openings in every language.** M15's offline writer opened each
content type in its own way only in English and Korean; other languages fell
back to English. Spanish, Japanese, Chinese and Hindi now have their own, in
the same register as the rest of the post: tú or usted in Spanish, です and
ます (keigo when formal) in Japanese, 你 or 您 in Chinese, आप in Hindi. None
contains a number word (一, एक), so the claim check never reads a number in
one.

**The demo shows the whole phase.**
- "Spring bread week" is written in English, Korean, Japanese and Spanish,
  sixteen posts, with the end date supplied in each language.
- An ended experiment, "Morning bread: tips or fun?", pits informative posts
  against entertaining ones. Its twelve posts are recorded as published
  three to six weeks ago, with the same version and schedule rows a real
  publish leaves, so the analytics job picks them up as app posts and the
  readout has mature items in both arms.
- Recommendations are computed from all of it, and the planted effects
  show up on every run: entertaining Korean posts draw more views,
  informative posts a better engagement rate, and promotional posts less of
  both. The other cards vary from run to run (five on one, seven on
  another), because the demo's dates move with each reseed, so the seed
  checks for at least one rather than an exact count.
- An arm with more than enough mature posts showed "5 of 5 matured" beside
  a readout of six. It now shows its real count once it has enough.
- Chart tooltips set the label and the number apart; a narrow one ran them
  together ("Posts published0").

**Where M14 meets the rest.** The same kind of review as above, on M14's
joins: six angles (claims and signals, untrusted input, the classifier and
analytics, the writer, what pages and graphics draw, data), two sceptics on
every finding. Of 16 findings, 12 were confirmed by both; two pairs were the
same bug found twice, so 10 problems were fixed. Each fix was then checked by
another sceptic, whose findings were fixed too.
- **Spanish prices and the approval rules.** The signal finder read a post
  the English way, so "¡ahora solo 19,99!" was 19 and 99 and the Spanish post
  slipped past a price rule its English twin met. It now reads the post both
  ways and keeps every signal either finds: es-MX writes 1,500 the English
  way, and keeps the signal it had.
- **Notes too long for their column.** Notes are capped by characters, the
  column by bytes, and Japanese, Chinese, Korean and Hindi take three bytes a
  character. Six long notes in those scripts failed the language's job, and
  each retry got the same cached reply. Notes are now trimmed to fit, and a
  note that still does not fit is dropped, never failing the posts.
- **Imported captions labelled by one character.** One kana made a caption
  Japanese and two Han characters made it Chinese, so `¯\_(ツ)_/¯` in an
  English caption put it in the Japanese bucket of the board and the
  recommendations. Scripts are now weighed against each other, drawn faces
  are left out, and a fifth of the characters must be kana to be Japanese.
  A sceptic found the first fix sent 今日の一枚 to Chinese; one kana now
  counts when it is a fifth.
- **Spanish and Hindi sources in the fact checks.** "39.000 KRW" and
  "03/04/2027" in a Spanish source were read the English way and raised
  false conflicts. The checks now read a source the way its own words show,
  never the way the fact under check would like: an English "1.500 USD"
  filed as 1,500 still disagrees. A thousands dot before won or yen is
  proof on its own, and Spanish place names in an English sentence ("Los
  Angeles") are not.
- **Injections in the new languages.** Exfiltration had no Spanish or Hindi
  pattern; Spanish had no persona pattern and Hindi no persona or
  manipulation one; common Japanese and Spanish overrides (以前の指示は無視,
  "Ignora tus reglas") passed. All are added, each needing "your" or the
  system prompt, so "Olvida las reglas de la dieta" and "Muestra tu historial
  de pedidos" stay ordinary. The sceptic found the Hindi persona pattern
  caught "अब से आप ऑर्डर कर सकते हैं" (from now on you can order), which hidden
  on a page would have quarantined it. It now needs "from now on you … are"
  as a whole sentence, so neither that nor "अब से आपकी डिलीवरी मुफ़्त हो गई
  है" (from now on your delivery is free) raises it.
- **Rupees.** A missing price could not be supplied in rupees, and every
  language but Korean started on dollars. INR, MXN, TWD and HKD are offered,
  and Japanese, Chinese and Hindi start on yen, yuan and rupees. Spanish
  still starts on dollars: it is read in too many countries to guess.
- **Simplified Chinese in a traditional Chinese post.** The offline writer
  writes traditional Chinese in English rather than in the wrong script, but
  its content-type opening did not know that. Both now ask the same question.
- **Korean forms of kanji on pages.** The page fonts list Korean faces
  before the generic family, so Japanese and Chinese copy was drawn with
  Korean character forms. `:lang(ja)` and `:lang(zh)` now name their own
  faces.
- **Copy without its language.** The analytics leaderboard, the item sheet
  and the post and design editors showed copy without `lang`, so in the
  Korean interface Japanese wrapped only at spaces and was cut off on a
  phone, and Hindi lost its taller lines.
- **Thin Japanese headlines.** A brand kit whose heading font has only one
  weight made Japanese and Chinese headlines regular, though their own
  faces have bold. Weight now follows the face that draws the text.
- The seed's printout had vanished, because the test runner hides output
  from passing tests. It shows again. Its sign-in link opens the new demo
  workspace: the owner also belongs to the "(previous)" one, which an
  unmarked sign-in would open first, being older.

## M19. The AI pipeline: write, design, review, polish

Feedback from a business test (an insurer and a cosmetics brand): logos
cropped, button labels cut off, copy that pasted the source's sentences and
left out the price, and two brands that looked the same. The answer is to
let AI do the creative work and check it, with the rule checks still around
every step.

- **Paid models through OpenRouter, free Gemini last.** Each chain lists two
  OpenRouter models and then Gemini. Only providers that honour the JSON
  schema and keep no data are used (`require_parameters`, `data_collection:
  deny`); a `:free` model id is the exception (its providers may keep
  prompts), so the account's own privacy settings decide for those. Schemas
  are sent in strict form to OpenRouter and Groq (every property required,
  optional ones nullable), and reasoning is dropped for a model that refuses it.
  The day's spend is summed in the database (`ai_spend_today`), including
  failed calls and images. Every answer reports its cost into `ai_calls.cost_usd`; once a
  workspace's day passes `AI_DAILY_BUDGET_USD` (default $2), chains skip
  OpenRouter. Documents, video and embeddings stay with Google: the code
  allows only Google there.
- **A time budget per task, inside the tick's.** Two writing links could take
  440 s against the tick's 300 s. A task now has 150 s (writing) or 100 s
  (anything else, images included) across its whole chain, capped by the job's
  own deadline (the tick's start plus 285 s), and no call starts with less
  than 8 s left. A tick claims new work for 120 s only. The 45 s draft limit
  noted under M4 was already 110 s; it stays the per-call limit.
- **Stages per post.** `post_variants.review_state` moves designing →
  awaiting_preview → reviewing → fixing → passed or attention; the campaign's
  `stage` follows its slowest post. Posts are shown once passed, or after two
  rounds of fixes (attention, with what is left as `review_issue` flags a
  person closes). A failed pipeline job shows the post rather than hiding it.
- **The reviewer sees the finished graphic.** Graphics are drawn only in the
  browser (the spec rules out a server canvas), so the open campaign page
  draws each waiting post at review size, uploads it to the private
  `previews` bucket through signed links and hands it to the reviewer. A
  claim with a fresh token stops two pages drawing the same post. Closing the
  page pauses the review; the owner chose that over running a render
  service. Tests and seeds set `REVIEW_PREVIEWS=skip` and review the words
  and the design description alone.
- **One review call per post**, copy and images together, rather than one per
  language, so posts run side by side. The checks' own findings (unbacked
  numbers, left-out details, over-long copy) always count as major problems.
- **Polish fixes only what failed**: words through the writer (POLISH
  instructions), design through the art director with the reviewer's notes.
  The rule check runs again after every rewrite, so the AI can never add a
  price no confirmed fact backs.
- **The owner decides what is mentioned.** The form lists the material's
  details with a switch each (and one per kind: prices, discounts, dates).
  A switched-off fact or kind never reaches the writer, does not count as
  missing, and is flagged (`excluded_detail`) if it appears anyway, matched
  by value with the claim reader. A kept price or date that waits for a
  person is confirmed in the form, so a run never pauses halfway.
- **Art direction for colour, type and finish.** `DesignDoc.art` holds the
  art director's choices of colour mode, accent role, font pairing and photo
  wash, all from fixed lists or bounded numbers, applied by
  `lib/design/art.ts` after the layout is built. (Its first version also
  placed up to four shapes of its own on a fixed template, mirrored it and
  added a campaign background; composed layouts, below, replaced those: a
  layout's motif is its decoration, and a post with no photo gets its own
  illustration.) A fingerprint of the choices is stored per design and a
  repeat is nudged until it differs.
- **Logos never become photos.** Every image is tagged by the vision model
  (logo, product, people, scene, texture; focal point; colours); logos,
  textures and the brand logo's own source are never offered as a photo.
- **Buttons never end in "…".** The writer writes short words for the graphic
  (button 2–4 words, at most 24 characters); buttons widen to their label and
  a label that still does not fit shrinks rather than being cut. Badges (often
  a price) follow the same rule, and a round badge is sized to its widest word,
  so "₩39,000" is never broken across two lines.
- **The brand's look is read by AI.** The logo, style references and material
  give a palette by role, a font pairing and a mood, kept as a suggestion.
  Graphics use it until an owner saves colours; a logo alone no longer marks
  the kit's colours as chosen (`colors_saved`).
- **Change-polling, not Realtime.** The page asks every 1.5 s for a small
  fingerprint of the campaign's state and re-reads itself only when it moved.
  Realtime would have meant a browser-side Supabase session; this needs none.
- **Jobs in a batch run side by side.** A tick that has just run work waits up
  to 3 s for work due right after it; a tick that starts while another is
  running in the same process asks that one for another round instead of
  running beside it.
- **A post nobody draws is still reviewed.** If no campaign page draws a post
  for 20 minutes, it is reviewed from its words and design description alone,
  so a campaign always finishes.
- **The logo's tone counts.** A colour mode whose page would hide a dark or
  light logo is never chosen; anchored decoration keeps its place but stays
  out of the logo's clear space, and the logo never moves onto a photo.
- **Alt text is frozen** with the approved version, cleared when the copy or
  design changes, and checked like other copy.
- **More AI around the edges**, each with a rule-based or offline stand-in:
  campaign form suggestions, a suggested label for each upload, a second
  opinion on borderline prompt-injection scores (it can only add to the
  quarantine), alt text for every graphic (published with the first image),
  and a note for the human reviewer.
- **Sentry**, off until `SENTRY_DSN` is set, with every kind of user data
  collection switched off.
- **The AI composes each layout, not just a template.** Choosing among ten
  fixed templates and recolouring them still gave look-alike posts (every
  "split" post had the same tall oval photo). The art director now returns a
  composition (`lib/design/layout/schema.ts`): where the photo sits and in
  what frame (full, half, inset, corner, band; rect, rounded, circle, arch,
  blob, slant, polaroid, ticket, pill), the page (solid, duo, diagonal,
  gradient, spotlight, frame, band, generated), where the words sit on a 3×3
  grid and on what panel, the headline's style and scale, a motif, the badge
  and the button. The layout engine (`lib/design/layout/engine.ts`) builds it
  for each size, clipping photos to their frame, and keeps the old guarantees:
  text whole, readable and inside the margins, the logo clear, the button sized
  to its label. When something does not fit it gives way in order (smaller
  words, smaller photo, the logo on its own row, the badge above the words) and
  says so. No two posts in a campaign share a layout (`compositionKey`,
  reserved per post), and recent workspace layouts are avoided. The template
  stays as the fallback a person can switch to in the editor.
- **An illustration when there is no photo.** A post whose layout shows a
  photo but has none that fits gets an illustration from the image model
  (`generate_illustration` on `AI_CHAIN_IMAGE`; never text, logos, brand names,
  packaging or recognisable people), stored as that post's own asset and never
  offered to other posts. Without an image model, or out of time, the post
  becomes a typographic layout.
- **No two posts of a campaign look alike at a glance.** A different badge or
  button, the words in another corner, or a photo on the right instead of the
  left still reads as the same post, so the campaign keeps each post's
  look (`lookKey`: arrangement, frame family, page family, what holds the
  words, headline setting) unique, and the database holds it so siblings
  designed side by side cannot take the same one. A layout is also checked
  against the post's own words at each size it is drawn: one that would end in
  a plain poster or the smallest type is passed over for a variant that fits.
- **Words for the graphic are written to its column.** The first run with
  real models had the writer fill the subline's 120 characters, which most
  layouts can only draw at the smallest size, so the limit is 80 (best under
  60, about half in Korean, Japanese and Chinese). Every review also checks
  the words the graphic really draws (the single image's, with the offer
  badge it falls back to, or a carousel cover's first slide) against the
  post's own layout at each size it is drawn at. Words that would end at the
  smallest size or cut short go back to the writer, naming the part that gave
  way (subline, headline, button label, badge or first slide) and a length
  always shorter than it is now, so a rewrite that grows them is caught too.
- **"one day" is backed by "same-day" or "in a day".** A unit a fact or the
  campaign form takes once ("same-day", "in a day", "within an hour") backs
  the copy's "one" or "1" of that same unit, which the claim check had
  flagged. Only that unit: a rate ("24 hours a day", "$49 a month") backs
  nothing, and "one week" or "1 free gift" still need their own fact.

## M20. Posts written by AI, read before designing

The first live run (a pasta shop's "Pasta Weekends") showed the review's score
on every post and a wall of "The cited fact may not support this" boxes: a
check that ran after the posts were shown, read only the facts, and flagged
hashtags, the event's name and sentences taken from the fact sheet.

- **No scores on screen.** The review still scores posts to decide pass or
  fix, but a person sees "Checked by AI", or for a post that needs it, one
  short note ("Worth a look" and the review's summary). The "N items to
  check" count is gone, and what the review could not fix is that one note,
  no longer a list of flags holding approval back.
- **Every sentence is checked before a post is shown** (check_copy, after
  the exact checks). The model gets what the writer had: the campaign form
  (its name labelled as the campaign or event name), the facts, the excerpts
  and what a person supplied, with placeholders filled or marked, never a
  gap; it answers with sentence ids. Hashtags, the link and the button label
  are not sent. The app then drops what it can see is fine: a sentence of
  names alone, or one whose words a fact, excerpt or the form already says.
  It runs on the reviewer's chain, precision first ("when in doubt, it is
  supported").
- **The AI rewrites what nothing backs**, twice at most, before anyone sees
  the post. What is left is underlined in the post with "Keep" or "Remove":
  a caption sentence is cut as it is (remove_statement), one elsewhere is
  rewritten away. A person's own words are never rewritten, only flagged; a
  sentence they kept is not flagged again. A check that fails, has no model
  or is over budget lets the post go on: it only advises.
- **Posts wait after writing** (review_state 'written', stage 'written')
  until a person presses "Design these posts" (design_written_posts). They
  can edit a post or ask the AI for a change meanwhile; submitting and
  designing wait. "Skip this step next time" turns the pause off for the
  workspace (workspaces.review_written_posts, also in Settings); a campaign
  takes the setting when it starts writing (campaigns.pause_after_writing),
  so changing it mid-run strands nothing. Housekeeping gives up a sentence
  check stuck for 10 minutes and hands on a checked post whose release and
  check crossed.
- **Design problems get more tries**: when all that is left is the design, a
  post gets 4 rounds, each trying something else: the same photo laid out
  anew, then a photo not tried yet (or an illustration), then a clearly
  different arrangement.
- **Key details shows what fits the campaign.** The form ranks the files'
  details against the campaign's name, main message, objective and audience
  and shows the few that match (prices, discounts and dates of a matching
  subject always), with the rest under "Show all details". Rows read plainly
  ("Pasta Weekends start · December 7, 2026"), a switched-on price or date
  waiting for a person asks "Is this right?" right there (Yes, Change, Leave
  out), and nothing links away from the form. Saving a changed price or date
  also updates its figure (lib/facts/figures.ts), so the old number is never
  left under new words.
- **Unreadable details are not used.** Text read badly from a file (loose
  Korean jamo, replacement characters; lib/facts/readable.ts) is neither
  listed nor given to the writer, and from such a file its other Korean
  words too, except prices, discounts, dates and anything a person
  confirmed. They are skipped, not "left out by the owner": that would hide
  their values wherever else they appear.
- **Content types are recipes, varied per post.** Each type has a purpose,
  several shapes, an opening, tone, call to action and words for the graphic;
  the writer gives each post its own shape, fits it to the channel and may
  blend a second type in. With no type asked for, it picks per post, with the
  objective guiding the mix. The type nudges the art director (a question or
  quote words-first, an announcement's date large), never a rule.
- **The post classifier judges what a post leads with.** A price or a button
  along the way no longer makes a post "promotional"; it was labelling eight
  different types all promotional.

## One post per campaign, and material that belongs to it (Dec 8)

- **One campaign, one post, picked from options.** The writer offers up to 3
  options (an angle, headline, caption and the words for the graphic); with
  the pause after writing on, "Pick your post" opens over the progress and
  the person picks one, otherwise the first is taken. The pick is written for
  every channel and language with the same headline, graphic words and
  claims, each fitted to its channel. Variety is between campaigns now, so
  the review no longer asks posts of one campaign to differ.
- **One design for every channel.** The first post (first language, first
  channel) is designed; the moment it is, the others take its art, layout
  and photo at their own sizes. A post left waiting 3 minutes (its lead
  failed) runs its own design. Carousels have arrows and a "2 / 5" count.
- **A picture that is mostly words is not a photo.** An image whose
  description says it is text, a sign, a poster or a screenshot (the old
  "Spring sale" graphic) is not offered as a post's photo; a wordless drawing
  still is.
- **Where a file is uploaded decides whose it is.** The Library is "about
  your business": every campaign uses its files (the newest 100). A file
  dropped in the new-campaign form, or an offer typed there, is that
  campaign's alone: its facts are not on the Facts page and no other
  campaign sees them or its photos. The "Use facts from" checklist is gone.
  Only files dropped in this tab's form go with it (a form given up in
  another tab or yesterday never leaks in), they must be read before the
  campaign is written, and unsent ones are swept after a day.
- **Conflicts stay inside one place.** Business files are compared with
  business files, one campaign's files with that campaign's. Two campaigns
  never clash, so choosing a value can never reject another campaign's
  price. A campaign's own price, discount, dates or hours beat the business
  files' for that campaign without a conflict; clashes between one
  campaign's own files show on the Facts page, named by campaign.
- **A file is kept once per place.** The same flyer can be one campaign's and
  again another's; a colleague's waiting file never blocks yours.
- **Files open on their own page.** PDFs show in place, images large, videos
  play, PowerPoint and Word show the text read from them; "Open in new tab"
  and "Download" (under its own name) use 10-minute links and refuse blocked,
  failed or unchecked files, as before. Pictures in the Library open larger.

## One look that fixes itself, and a quiet review (Dec 8)

The first live pizza campaign ended with a different design per channel and
language, and every post showed the reviewer's notes ("logo is rendered too
small", "vast empty space") as "Worth a look".

- **A follower is never designed on its own.** The lead (first language,
  first channel, among posts a person can still change; a post that will
  never be designed is passed over) is the only post the art director
  designs. A follower's design problems go to the lead (one of its design
  rounds each, so they cannot bounce for ever); whenever the lead's design
  changes, every follower takes it again and is drawn and reviewed again.
  The workspace's variety memory no longer counts the campaign's own posts.
- **Rules every design keeps** (lib/design/layout/rules.ts): the logo is at
  least a readable share of the canvas; words in their own space never
  leave an empty band over 40% of it; a badge never crosses the split of a
  two-colour page (left out before the photo is, when nothing else fits);
  no punched hole in a tag badge; every button has a frame ("underline" is a
  slim framed button now), and one whose fill melts into its backdrop gets
  an outline.
- **The review is quiet.** Out of rounds, a post is shown as the best version
  ('passed', review.unresolved) rather than 'attention'; the notes stay in
  post_variants.review for us. 'attention' remains for a post the pipeline
  could not go on with.
- **Adjusting a campaign's look** (adjust_campaign_look: bigger logo, another
  layout, shorter, more playful) runs a finished campaign again: the lead is
  designed again (or its logo grown, logoScale on the design) and every post
  takes it, or every post's words are rewritten one per run, each language's
  first post first, the others sharing its headline and graphic words. An
  adjustment that gives up returns the campaign to ready, never failed.
- **People are asked, never told off.** No reviewer prose reaches a screen:
  the "Worth a look" note and "Checked by AI" are gone, and so is the list of
  details already supplied under each post. What a person can still do is
  one calm card ("One detail to add") for a detail the files do not give,
  and, once a campaign is ready, "Happy with this look?" with Looks great,
  Bigger logo, Try another layout, Shorter text and More playful; one tap
  changes every channel. (This replaces the "Worth a look" note above.)
- **A confirmed detail fills the posts.** However a detail is confirmed (in
  Facts, in the form's Key details, by Supply, or by choosing a value in a
  conflict), the posts waiting for it take it in every language, in their
  copy, slides and graphic words. A value confirmed for the campaign wins;
  otherwise a confirmed fact the post waited for fills it, unless one of the
  campaign's own files still waits for the same detail. Each filled value is
  tied to its fact, so a later correction or rejection is caught.
- **Old offers stay out.** A Library file that looks like a one-time offer
  (a discount or promotion dates among its facts) is not used by new
  campaigns unless someone keeps it as a business file; the form says how
  many were left out. "Move to a campaign" gives it to one campaign.

## Product cutouts (Dec 9)

- **A product shot also gets a cutout** (assets.cutout_path): the photo with
  its plain background removed, a transparent PNG trimmed to the product
  with a small margin, made in Node with sharp when the image is read
  (lib/ingest/cutout.ts) and kept beside the source in the assets bucket.
  The outer ring must be one plain colour (any colour) the subject barely
  touches; the backdrop is flooded in from the edges (its soft shadow with
  it), the one subject left is kept and its edge softened. Logos, textures,
  drawings, pictures of words, AI-made images, busy or unevenly dark edges
  and a product that melts into its backdrop get none: the photo is drawn as
  it is. A cutout never fails a file.
- **Photos read before this** get theirs the first time a design picks them
  (ensureCutout in pictureFor); an image looked at once is marked
  (tags.cutout false) and not decoded again.
- **The photo stays the photo.** Design links keep each photo under its
  asset id and add its cutout under `cutoutKey(id)` ("<id>:cutout"); a layout
  draws the cutout only by naming that key, and `photoCutouts` in the design
  inputs says which photos have one. Approved versions freeze the cutout's
  path too, so the export draws what the reviewer saw. Cutouts do not count
  against storage, and the orphan sweep keeps them while their asset lives.

## Ad layouts instead of free compositions (Dec 9)

A pajama sale came out as a cream page with the studio shot in a white
rounded card, a pink "30% off" sticker on the product and lots of dead space.
Free combinations of building blocks made that possible, so new designs now
use one of seven ad layouts (`lib/design/layout/presets.ts`): hero (a
full-bleed photo, the words on its scrim), split (the photo edge to edge down
one side, the words on the brand's colour), poster (the offer itself huge),
cutout (a product cut out of its background, large and free-standing),
caption (a photo over a band of words), luxe (pale page, quiet capitals) and
statement (no photo). The art director names one (`layout.preset`) and
`sanitizeDesign` expands it; an answer that names none gets the nearest.
Older stored designs still draw as composed.

- **The offer is set in the words**: a label above the headline, or the
  poster's huge number (badge "number"). A badge in any layout never sits on
  a photo's edge any more, and never on the photo at all unless the photo is
  the whole page.
- **A cutout only with a cutout**: the cutout layout and shape draw a photo
  whose `assets.cutout_path` is set, contained and unframed; without one
  the photo runs edge to edge instead. The column is read defensively
  (`select("*")`) until its migration lands.
- **Hero never over a product**: a photo the vision model tagged "product" goes to another layout (the words would cover it).
- **Sizes**: on a story a side photo stacks on top; off a story
  the poster drops its photo strip; on a square or banner a caption with an offer turns its
  photo to the side, so the words never collapse to a plain poster.
- Generated pages are not used by the ad layouts yet (a cutout on an AI
  scene would need its own asset slot); the page is the brand's colour.
- `/dev/gallery/pro` draws every layout through `composeScene` with
  realistic posts in English, Korean and Hindi.

## Ad layouts beside free compositions (Dec 9)

- **Both stay.** The art director names an ad layout (`layout.preset`) for
  product, sale and studio posts, or composes freely (null) for playful,
  illustrated and lifestyle ones: arches, circles, polaroids, slants, a full
  photo under glass, motifs are kept as composed. Only the small photo in a
  rounded card floating on a plain page is retired (`retiredComposition`); it
  goes to the nearest preset. The badge rule holds for both: never on the
  photo's subject, the headline, the logo or the button.
- **Cutouts by their own key.** Only the cutout layout draws `cutoutKey(photo)`;
  every other layout draws the photo itself. `campaign_assets` returns
  `cutout_path`, so the photos list marks "| cutout".
- **Products are never cropped.** Caption and hero are not offered for a
  product shot; split, luxe and the poster's strip show it whole
  (`photo.fit` "contain") on its own backdrop colour, read when its cutout is
  made (`tags.backdrop`, frozen with approved versions).
- **Brand colour and dark pages for every logo.** A composed layout's logo is
  plated wherever the page would hide it, so `logoShows`/`artLook` keep the
  chosen mode (`logoChip`) and brands no longer all fall back to pale pages.
- **Keys from the arrangement.** `compositionKey`/`lookKey` no longer carry the
  preset's name; each layout has its own arrangement at every size.

## Posts drawn on the server (Dec 9)

A post's review images were drawn only by an open campaign page; with the
page closed the post waited 20 minutes and was reviewed from its words alone.

- **The job runner draws each post** (draw_post, lib/jobs/handlers/draw.ts)
  as soon as it is designed and its words are checked: the same scene the
  page draws (composeScene, prepareScene, nodeSpecs and the same Konva nodes,
  lib/design/konva-node.ts), rendered in Node by Konva on @napi-rs/canvas (a
  prebuilt Skia, no system libraries). It claims the post as claim_preview
  does, uploads to the page's path in the private previews bucket and moves
  the post on as submit_previews does, so the review starts at once.
- **Same fonts as the browser.** The server reads the stylesheets
  components/design/brand-fonts.ts imports (a test keeps the lists equal)
  and registers each unicode-range slice under a name of its own (the canvas
  picks one face per family, not one per character); a family is drawn as
  the slices the scene's words need. Measuring and drawing use the same
  lists, so text fits as it is drawn. Scrims sample the photo with the same
  crop maths (lib/design/photo-sample.ts).
- **Cutouts and backdrops as on the page.** The server links a post's
  images with designImageLinks (each photo under its id, its cutout under
  `cutoutKey(id)`), takes `photoCutouts` from those links and focus and
  backdrops from the photos' tags (lib/design/photo-tags.ts, shared with
  queries.ts), and loads what each frame's scene draws (drawnImageUrls), so
  the cutout layout and products shown whole draw as in the browser. An
  image that is there but cannot be linked, downloaded or decoded leaves the
  post to the page.
- **The page stays the fallback.** Words no font file draws (an emoji), an
  image that does not decode, or any other failure lets the claim go at once
  and the post waits as before: an open page draws it, or it is reviewed
  from its layout after 20 minutes. draw_post never fails a post.
  REVIEW_PREVIEWS is "server" by default; "browser" turns the server's
  drawing off; "skip" is unchanged. Downloads are still drawn in the browser.
- **Vercel**: @napi-rs/canvas is a server external package, and the tick
  route's bundle includes the fontsource stylesheets and their 400/700 (and
  variable) woff2 files (next.config.ts).

## Posts the AI makes whole, kept editable (Dec 9)

The client wants the AI to make the finished post the way a designer makes a
banner, with every part of it still editable.

- **Off unless switched on.** `AI_FINISHED_POSTS=1` turns it on (default 0:
  the art director's layouts only, exactly as before). On, it also needs an
  image model (AI_CHAIN_IMAGE), a vision model, the design chain and the
  review chain; with AI_MOCK the offline stand-ins run it.
- **The lead is made whole by the image model, on top of the art director's
  design.** The art director designs the lead as before and that design is
  saved first. Then (lib/jobs/handlers/ai-post.ts):
  1. the art director writes a short creative brief (post_brief on
     AI_CHAIN_DESIGN): concept, mood, composition, where the product and the
     words go, light, colour grading from the brand's colours, the feel of
     the type, what to avoid, from the post, its facts, the brand kit and
     what the product photo shows. Without an answer the image model works
     from the post's idea;
  2. the image model makes three finished options at the first size of the
     lead's channel in one request (generate_post, n=3; a model that gives
     fewer is asked for the rest side by side) from the brief and the exact words, with the
     product (its cutout when it has one), the logo and up to three of the
     business's style references (Library files marked style_reference)
     attached; the prompt names each attached image from the same list the
     images are attached in;
  3. the reviewer scores the options side by side as a senior designer would
     (judge_post on AI_CHAIN_REVIEW: composition and hierarchy, the product
     whole and attractive, the words legible and exact, brand fit, polish,
     whether a top agency would publish it). The best is kept when its
     overall score is at least 6 of 10 with no part under 4; otherwise the
     art director's design stays. The scores are never stored or shown;
  4. only the winner is made at the campaign's other sizes, from itself, so
     every channel shows one design.
  A redesign from a reviewer's notes makes one option, judged the same way.
- **Read, cleaned, rebuilt.** A vision model reads where the headline,
  subline, badge, button, logo and product sit and how they are set
  (read_post_layout on AI_CHAIN_VISION), and the image model makes a copy
  without the words, logo, button and badge, and without the product when a
  real product photo was given (clean_post): the plate, stored as the post's
  own asset (tags role "plate", never offered as a photo). `DesignDoc.aiPost`
  keeps only the plates and the places and colours, never the words: the
  scene draws the real product (its cutout, else the photo, contained, never
  cropped) where the image showed it, the post's own words in the brand's
  fonts, the real logo (contained, never cropped, grown to its readable size,
  on a plate where it would not show), and the button and badge as shapes
  that widen to their label (lib/design/ai-post.ts). The layers keep the
  templates' ids and slots, so the editor moves, recolours and retypes each
  one, and another language draws its words in the same places from the
  same plates. An illustration the app made is not a product: the image
  model pictures the idea itself.
- **It gives up quietly.** Switched off, no image or vision model, the day's
  budget spent, too little time left in the run (checked before the brief,
  the options, the judging and the other sizes), an error, no option good
  enough, a missing headline, button, subline, badge or product the post
  needs, a part off the canvas (after the plate is cropped to the size, a
  16:9 image for 1.91:1 included), parts overlapping, no clear place for the
  logo, or any language's words not fitting their place: the art director's
  design stays, and the post goes on to review as before. Every call is
  logged with its cost in ai_calls.
- **Redesigns.** A redesign of an AI-made post makes it once more (with the
  reviewer's notes), within the usual design rounds; after that, or if it
  fails, the art director's new design is drawn. A text fix changes only the
  words: the plates stay. A bigger logo applies as with any design. Followers
  copy the lead's `aiPost` with the rest of its design.
- **Only single images.** A carousel's slides are drawn from the layout.
- **Drawn on the server too.** draw_post loads a design's plates like its
  photo (drawnImages), so an AI-made post is drawn for review with no page
  open.
- **The database.** Approved versions freeze the plates with their photos
  (each photo's cutout and backdrop colour kept), a person's save may only
  name plates of the workspace, and the sweep removes a plate once no design
  or approved version draws it (20261231300000_ai_post_layers.sql, after
  every migration in production).
