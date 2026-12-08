# Owner checklist: going from mock mode to live

Everything in the app works today in mock mode: AI, channels, analytics and
Google and Microsoft sign-in are stood in for on your machine. This page lists
what only you can set up, because each step needs your own account. Each step
is independent, so do them in any order; each unlocks the features in its
row and changes nothing else.

| Step | What you do | What it unlocks | Guide |
| --- | --- | --- | --- |
| 1. Supabase cloud project and Vercel | Create both (free plans), push the migrations, set the environment variables | The app on the internet | README, "Deploy" |
| 2. Gemini key (and optionally Groq, OpenRouter) | Already in your local `.env.local`; add it to Vercel | Real writing, extraction and checks instead of the mock models | README, "Mock mode" |
| 3. Google Cloud OAuth client | Web client; redirect URIs to your Supabase callback; client ID and secret in Supabase and in the app | "Continue with Google", domain policies, and the cut-off when Google turns an account off | `docs/sso.md` |
| 4. Microsoft Entra app registration | Single-tenant app, client secret (set a renewal reminder), tenant ID; permissions `openid email profile offline_access` | "Continue with Microsoft", tenant policies, and the cut-off when Entra disables an account | `docs/sso.md` |
| 5. Meta app permissions | Add `instagram_business_manage_insights` (Instagram) and `read_insights` with `pages_read_engagement` (Facebook Page), then press "Turn on analytics" on the accounts page | Real video imports and views, reach, likes, saves and watch time on the Analytics board | `docs/platforms/instagram.md`, `docs/platforms/facebook.md` |
| 6. Resend (optional) | A Resend key and a verified sending domain | Invitations, review emails and security alert digests by email | README |
| 7. Google Safe Browsing key (optional, not built) | Nothing yet. The check that would use a key has not been written; links get the offline checks (lookalike domains, odd schemes, known-bad hosts) | Reputation checks on links, once that check is added | `docs/decisions.md`, M10 |
| 8. LinkedIn Community Management API (optional) | Apply for the product on your LinkedIn app | LinkedIn post metrics; publishing to LinkedIn works without it | `docs/platforms/linkedin.md` |
| 9. OpenRouter key | Create an account at openrouter.ai, add a little credit, set a spending limit on the key and turn off "allow training"; add `OPENROUTER_API_KEY` and the `AI_CHAIN_*` values to `.env.local` and Vercel | The paid writer, art director, reviewer and image model of the AI pipeline; free Gemini stays the fallback | README, "Mock mode" and "The AI pipeline" |
| 10. Sentry (optional) | A free project at sentry.io (included in the GitHub Student Pack); add `SENTRY_DSN` and `NEXT_PUBLIC_SENTRY_DSN` | Error reports from the server and the browser, with no user data | README, "Deploy" |

## What has been verified, and how

- **Verified for real:** the first Bluesky post was published from this app
  to your own account. Analytics lists that post, and the six-hourly sync
  reads its likes, replies and reposts from Bluesky's public API (Bluesky
  reports no view counts). It sits in the workspace now named "Harbor Bakery
  (demo) (previous)", which the demo seed keeps because the account is real.
- **Verified in mock mode, end to end:** everything else. That covers sign-in
  policies and the provider cut-off (through the demo provider), analytics
  imports (through the mock Instagram and Facebook), and the AI tasks
  (through the mock models). Each real-provider path is unit-tested against
  recorded answers from that provider.
- **Needs your accounts to verify:**
  - the real Google and Microsoft sign-in round trip;
  - the real Instagram and Facebook insights calls;
  - LinkedIn metrics;
  - the second AI reading of facts against a real model;
  - the AI pipeline with real models (writer, art director, reviewer, image
    model): run `EVAL_MODELS=openrouter pnpm test:evals`, then a real campaign
    with the campaign page open, and compare against plain `pnpm test:evals`.

The closing report lists each of these, and what to try first once the
account is set up.
