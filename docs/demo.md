# Demo data

`pnpm seed:demo` fills your **local** database with a small, realistic
workspace so you can click through the whole product (library, facts,
campaigns in four languages, review, calendar, accounts, analytics,
strategies, security) without typing anything first.

> **Local database only.** The seed creates two accounts that share the
> password `demo-password-123`, which is written here and in the seed's source.
> Never run it against a hosted project. It refuses to: the setup it shares
> with the row-level security tests (`tests/rls/setup.ts`) stops unless
> `NEXT_PUBLIC_SUPABASE_URL` points at `127.0.0.1` or `localhost`.

## Run it

1. Start the local stack and write `.env.local`: `pnpm db:start`, then
   `pnpm env:local` (once).
2. Start the app in mock mode: `pnpm dev` with `AI_MOCK=1` and
   `CHANNELS_MOCK=1` in `.env.local`.
3. Run `pnpm seed:demo`. It takes a few seconds and prints the sign-in link,
   both accounts and the password.

The seed runs as a single Vitest test (`scripts/seed/demo.seed.ts`, project
`seed`), always in mock mode: it forces `AI_MOCK=1` and `CHANNELS_MOCK=1`
whatever `.env.local` says, so it never calls an AI provider or a social
network. It does not need the dev server, but the app does, to look at the
result.

Running it again gives the same demo, not a second one: the two accounts are
reused (their password is set back to the demo password), and every workspace
they own is deleted, with its stored files, and built again from the start.
Anything you changed in the demo workspace is lost, and the calendar dates move
to the new "tomorrow".

One exception: a workspace that holds a real connected account (your own
Bluesky, say) is never deleted. It is renamed "… (previous)" and the new demo
is built beside it. Removing the demo (below) refuses until that account is
disconnected.

## What it creates

| What | Details |
| --- | --- |
| Owner | `demo-owner@example.test`, password `demo-password-123` |
| Reviewer | `demo-reviewer@example.test`, same password, a member of the workspace with the reviewer role |
| Workspace | "Harbor Bakery (demo)", time zone Asia/Seoul |
| Brand kit | Crust brown, ochre and harbour teal on cream; Black Han Sans for headings, Gowun Dodum for body text; short voice notes |
| Fact source | "Harbor Bakery spring menu", ready, with four confirmed facts: a ₩6,500 sourdough loaf, 20% off during spring bread week, pre-orders only, and a contact email |
| Conflicting source | "Spring bread week flyer", ready, whose one fact says 25% off. Its check finds that the menu says 20%, so the Facts page shows a conflict for a person to settle; until then the campaign keeps using the confirmed 20% |
| Campaign | "Spring bread week", promotion, in English, Korean, Japanese and Spanish, on Bluesky, LinkedIn, Instagram and Facebook: sixteen posts written by the mock models, each language natively, with adaptation notes on the Languages tab |
| Missing detail | The offer's end date is not in the facts, so generation flags it on every post; the seed supplies it (April 30, 2027 / 2027년 4월 30일 / 2027年4月30日 / 30 de abril de 2027) the way a person would, so no flag stays open |
| Review | Instagram (English) is in review, submitted by the owner: sign in as the reviewer to approve it. Bluesky (English) and Facebook (Korean) were approved by the reviewer. The other thirteen posts are drafts |
| Accounts | Mock Bluesky, Facebook and Instagram accounts named "Harbor Bakery" (tokens encrypted like real ones; nothing leaves your machine) |
| Analytics | 36 Instagram and 24 Facebook videos imported from the mock accounts with their views, labelled by content type and language |
| Experiment | "Morning bread: tips or fun?", ended: the same brief as an informative and an entertaining campaign, in English, Korean and Japanese on Instagram and Facebook. Its twelve posts went out three to six weeks ago, so the readout under Strategies > Experiments compares them |
| Recommendations | Worked out from the measured results, as the nightly run would; the dashboard leads with the strongest |
| Calendar | Bluesky (English) tomorrow at 10:00 and Facebook (Korean) a week from today at 10:00, Seoul time |
| Approval rule | "Prices and discounts need an owner": a reviewer cannot approve a post that states the discount |
| Demo sign-in people | Hana Park (owner) and Mina Seo (editor) sign in with Google (demo), and Daniel Kim (reviewer) with Microsoft (demo), all at harbor-bakery.example.test. Choose "Continue with Google (demo)" or "Continue with Microsoft (demo)" on the sign-in page, then the person. Needs `AUTH_MOCK=1` and `AUTH_MOCK_SECRET` (`pnpm env:local`) |

The two scheduled posts have no exported images yet, because images are
rendered in the browser. **Before their time, open each one and export its
images**, or the job runner publishes nothing and marks the post failed with
"images missing". With the images exported, the mock adapter "publishes" it and
the calendar shows a live link.

## What to look at

- Sign in with the link the seed prints (`APP_URL/login`, set to open the new
  demo workspace) as the owner. If a "… (previous)" workspace was kept, the
  owner belongs to both, so check the name in the workspace switcher at the top
  of the sidebar. Then look at the campaign and its posts, the resolved missing-detail flags,
  the library and facts, the conflict between the menu and the flyer on the
  Facts page, the brand kit, members and connected accounts in
  Settings, and the calendar.
- Sign in as the reviewer in another browser profile: the notification and the
  Instagram post waiting for approval.
- In the campaign, open the Languages tab: up to three languages side by side
  for one channel, how each wrote the same facts, and why they differ.
- Analytics: views by content type, the best day and hour, and the
  leaderboard. Strategies: recommendations (each opens a campaign set up to
  follow it), comparisons, and the experiment's readout.
- Sign in as Hana, the owner who uses Google (demo), and under Security
  require Google or Microsoft sign-in for harbor-bakery.example.test. (The
  password owner can't save it: the policy would shut them out too, and the
  form says so.) The preview names who must sign in again.
  Sign in as Mina through Google (demo) and she works as usual. On the demo
  provider's page, turn her off, press Check sign-ins now on the Security
  page, and her next click is refused.

## Remove it

```sh
SEED_REMOVE=1 pnpm seed:demo
```

This deletes every workspace the two demo accounts own, with its rows and
stored files, then deletes the demo accounts (the owner, the reviewer and the
three demo sign-in people) through the Supabase admin API. It refuses while a
workspace still holds a real connected account, and touches nothing else.
