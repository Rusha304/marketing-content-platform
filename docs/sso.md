# Signing in with Google and Microsoft

A workspace can work like a university's single sign-on:
- **Require Google or Microsoft sign-in.** Anyone who signed in with a
  password or an email link is asked to sign in again the required way.
- **Keep it to your organisation.** For Google, this means the Google Workspace
  domain. For Microsoft, it means the directory (tenant).
- **Ask everyone to sign in again** after a set number of hours.
- **Lose anyone the provider cuts off.** When IT disables an account at Google
  or Microsoft, that person loses access here at the next check, within 15
  minutes. An owner can also press **Check sign-ins now**.

Owners set all of this under **Security › Sign-in policy**. The form shows who
would have to sign in again before you save. It will not save a policy that
would shut you out yourself.

Until the accounts below are set up, the app offers **Google (demo)** and
**Microsoft (demo)** instead. These stand in for the real providers on your
own machine, so you can try every policy and every cut-off without real
accounts (see "Trying it without accounts").

## What you need to set up

You need one app registration at each provider you want to use, and the same
values in two places: Supabase Auth, which does the sign-in, and the app, which
asks the provider later whether each person is still there.

| Value | Where it goes |
| --- | --- |
| Google client ID and secret | `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET` in the app; the Google provider in Supabase |
| Microsoft client ID and secret | `AZURE_OAUTH_CLIENT_ID`, `AZURE_OAUTH_CLIENT_SECRET` in the app; the Azure provider in Supabase |
| Microsoft tenant ID | `AZURE_OAUTH_TENANT` in the app; the Azure provider's URL in Supabase |
| `TOKEN_ENCRYPTION_KEY` | Already set for connected accounts. It also encrypts the providers' refresh tokens. |

The "Continue with Google" and "Continue with Microsoft" buttons appear as
soon as the app has the client ID for that provider.

### Google

1. In Google Cloud Console, open **APIs & Services › OAuth consent screen**.
   - For a Google Workspace organisation, choose **Internal**, so only your
     domain can sign in.
   - Add the scopes `openid`, `email` and `profile`.
2. Open **Credentials › Create credentials › OAuth client ID** and choose
   **Web application**.
3. Add these as **Authorised redirect URIs**:
   - `https://<your-project-ref>.supabase.co/auth/v1/callback` (hosted);
   - `http://127.0.0.1:54321/auth/v1/callback` (local).
4. **Supabase.**
   - **Hosted:** in Authentication › Providers › Google, turn it on and paste
     the client ID and secret.
   - **Local:** in `supabase/config.jsonc`, set `auth.external.google.enabled`
     to `true` with the client ID and secret, then restart the local stack.
5. **Return address.** Under Authentication › URL configuration (locally,
   `additional_redirect_urls`), add `<APP_URL>/auth/callback`.

The app asks Google for offline access and the consent screen every time, so
that Google issues a refresh token. That token is what the 15-minute check
uses.

**What cuts someone off.** Google refuses a refresh token (`invalid_grant`)
when:
- the account is suspended or deleted;
- the person or an admin revokes the app's access;
- the token goes unused for six months.

Workspace admins can suspend a user in the Admin console.

### Microsoft (Entra ID)

1. In the Microsoft Entra admin center, open **App registrations › New
   registration**.
   - **Supported account types:** "Accounts in this organizational directory
     only", for a single university or company.
   - **Redirect URI:** platform **Web**, address
     `https://<your-project-ref>.supabase.co/auth/v1/callback`. Microsoft is
     stricter about local addresses than Google; if it refuses the local
     callback, use the `localhost` form.
2. **Certificates & secrets › New client secret.** Copy the value at once.
   Secrets expire, so set a reminder to renew it.
3. **API permissions.** Add Microsoft Graph delegated permissions: `openid`,
   `email`, `profile` and `offline_access`.
4. **Overview.** Copy the **Directory (tenant) ID**.
5. **Supabase.** Turn on the Azure provider with the client ID and secret.
   Set its URL to `https://login.microsoftonline.com/<tenant-id>`, using the
   tenant ID itself, not a domain name. Supabase then accepts only tokens
   issued by that tenant.
6. **Return address.** Add `<APP_URL>/auth/callback` to the redirect URLs, as
   for Google.

Microsoft hands back a new refresh token each time the app checks; the app
keeps the newest.

**What cuts someone off.** Microsoft refuses with `invalid_grant` when the
account is disabled (AADSTS50057), when its sessions were revoked or its
password changed (AADSTS50173), or after long inactivity. A prompt for MFA
proves nothing, so the app leaves that session alone and checks again later.

## How a sign-in is recorded

After Google or Microsoft sends someone back, the app turns the code into a
session. The database then records which provider it came from, with the
domain and tenant, read from the session's own records:
- the session's token must say it began with an OAuth sign-in within the last
  five minutes;
- the identity used is the person's Google or Microsoft identity.

Nothing the browser sends decides the provider. Two limits follow:
- **Both providers linked to one account.** Supabase does not record which of
  the two signed in, so the session is not recorded as either. A workspace
  that requires Google or Microsoft then refuses it, failing safe. The fix is
  to use one provider per person.
- **Google domain.** The domain for Google is Google's own hosted-domain claim.
  A personal Gmail account has none, even when its email address uses your
  domain, so it never counts as your organisation's.

## Trying it without accounts

With `AUTH_MOCK=1` and the app on `localhost`, the sign-in page offers **Google
(demo)** and **Microsoft (demo)**. These lead to a stand-in account chooser at
`/auth/demo`.
- **Accounts:** the demo seed (`pnpm seed:demo`, from M18 on) creates demo
  accounts with their domains and tenants; the tests make their own. The demo
  provider signs in with a password derived from `AUTH_MOCK_SECRET`, which
  `pnpm env:local` writes.
- **Provider admin:** the same page lets you turn an account off "at the
  provider", as a university's IT would. The next check cuts that person off;
  press **Check sign-ins now** on the Security page to see it at once.
- **Hosted deployments:** the demo cannot run there. The app refuses it unless
  `APP_URL` is `localhost`, and a hosted database has no demo accounts.

## What has been verified, and how

- **Verified locally, against the demo provider:**
  - the sign-in policy, the preview, and the refusal to shut out the saving
    owner;
  - every refusal reason, and the 15-minute check and its cut-off;
  - logging and owner alerts.
- **Unit tests only, against recorded provider answers:** the real check of
  Google's and Microsoft's token endpoints.
- **Needs real Google and Microsoft accounts to verify:**
  - the real OAuth round trip;
  - which fields Supabase stores for each provider (read from its source);
  - each provider's answers to a disabled account.
