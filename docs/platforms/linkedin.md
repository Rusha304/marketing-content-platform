# Linkedin publishing API notes

Researched from the official documentation on 2 December 2026 for the M7 adapter. Items marked UNVERIFIED were not confirmed in the docs.

LINKEDIN ADAPTER BRIEF: PERSONAL-PROFILE IMAGE POSTS (researched 2 Dec 2026)

Sources: official LinkedIn docs on learn.microsoft.com/en-us/linkedin/..., fetched today. Each source is cited with its ms.date or updated_at.

0. BASIS AND VERSION
- Use the versioned Posts API and Images API. Both pages list w_member_social as sufficient to post for a member.
  - Posts API: /marketing/community-management/shares/posts-api, ms.date 2026-05-07.
  - Images API: /shares/images-api, ms.date 2026-06-19.
- The "Share on LinkedIn" product page (/consumer/integrations/self-serve/share-on-linkedin, updated 2023-12) documents only the legacy flow. That flow is POST /v2/ugcPosts plus /v2/assets?action=registerUpload.
  - The Posts page says "The Posts API replaces the ugcPosts API".
  - Keep ugcPosts only as a fallback.
- Required headers on every /rest call:
  - `Authorization: Bearer <token>`
  - `Linkedin-Version: 202611`
  - `X-Restli-Protocol-Version: 2.0.0`
  - `Content-Type: application/json` (on bodies)
- Versions (/marketing/versioning and /marketing/integrations/migrations, both updated 2026-11-16):
  - Latest is 202611 (November 2026), sunset November 16, 2027.
  - Active versions are 202601 to 202611. 202601 sunsets January 15, 2027.
  - 202511 and older are deprecated. There is no December release.
  - Make the version a config value.
- Version errors:
  - Missing header: 400 `{"status":400,"code":"VERSION_MISSING",...}`
  - Sunset version: 426 `{"status":426,"code":"NONEXISTENT_VERSION","message":"Requested version ... is not active"}`
  - The error-handling page calls the header "X-LinkedIn-Version". That is a doc inconsistency; use `Linkedin-Version`.

1. CONNECTION AND AUTH
Doc: /shared/authentication/authorization-code-flow, ms.date 2025-11-10, updated 2026-05-15.

- Authorize: `GET https://www.linkedin.com/oauth/v2/authorization`
  - Params: response_type=code, client_id, redirect_uri (must exactly match a portal entry), state, scope.
  - scope is URL-encoded and space-delimited: `openid profile w_member_social` (add `email` if wanted).
  - state is "optional" in the doc. Always send it and verify it.
  - The user must accept all scopes; there is no partial consent.
- Callback:
  - Success: `?code=...&state=...`. The code lives 30 minutes.
  - Failure: `?error=user_cancelled_login|user_cancelled_authorize&error_description=...&state=...`
- Token: `POST https://www.linkedin.com/oauth/v2/accessToken`
  - Content-Type: application/x-www-form-urlencoded
  - Params: grant_type=authorization_code, code, client_id, client_secret, redirect_uri.
  - Response: access_token, expires_in, scope, plus id_token when openid is requested. refresh_token and refresh_token_expires_in come only if programmatic refresh is enabled.
  - Plan storage for tokens of 1000+ characters (they are about 500 today).
- PKCE is not available for a web or server app.
  - It exists only for native clients at `GET https://www.linkedin.com/oauth/native-pkce/authorization` (code_challenge, code_challenge_method=S256; code_verifier at the token step).
  - Native PKCE allows loopback redirects only (http://127.0.0.1:port or [::1]), and LinkedIn must enable it per app.
  - Doc: /authorization-code-flow-native, 2018, updated 2023. Use the confidential flow with state.
- Lifetimes:
  - Access token: "all access tokens are issued with a 60-day lifespan".
  - Requesting a different scope set invalidates all earlier tokens.
- Refresh: programmatic refresh tokens are "available for a limited set of partners".
  - /programmatic-refresh-tokens (ms.date 2025-05-31) says "approved Marketing Developer Platform (MDP) partners".
  - Self-serve Share on LinkedIn and OIDC apps should expect no refresh_token.
  - Refreshing means sending the member through the authorize URL again. The consent screen is skipped if the member is logged in to linkedin.com and the current token has not expired.
  - The adapter needs a "reconnect required" state. Prompt re-authorization before day 60.
  - For reference only (MDP partners): POST the same accessToken URL with grant_type=refresh_token, refresh_token, client_id, client_secret.
    - Refresh tokens last 365 days and do not rotate: the TTL keeps counting down from the original grant.
    - Expired or revoked: 400 invalid_request "The provided authorization grant or refresh token is invalid, expired or revoked".
- Identity: `GET https://api.linkedin.com/v2/userinfo` with Bearer only (no version headers).
  - Doc: /consumer/integrations/self-serve/sign-in-with-linkedin-v2, updated 2024-08-08.
  - Returns `{sub, name, given_name, family_name, picture, locale, email?, email_verified?}`. The email fields are optional even with the email scope.
  - The author URN is `urn:li:person:{sub}`. The Share page points to the OIDC page for the Person URN, and sub is the only id there.
  - Display name is `name`. Neither userinfo nor these scopes return a vanity name or handle, so you cannot build a profile URL.
  - The id_token is a JWT. Its claims include iss=https://www.linkedin.com, sub, aud, iat, exp. It can be verified with the JWKS at https://www.linkedin.com/oauth/openid/jwks.
  - Discovery document: https://www.linkedin.com/oauth/.well-known/openid-configuration

2. PUBLISHING
Single image, in order:

a) Initialize the upload.
   - `POST https://api.linkedin.com/rest/images?action=initializeUpload`
   - Body: `{"initializeUploadRequest":{"owner":"urn:li:person:{sub}"}}`
   - The owner must equal the caller or author.
   - 200 response: `{"value":{"uploadUrlExpiresAt":<epoch ms>,"uploadUrl":"https://www.linkedin.com/dms-uploads/...","image":"urn:li:image:C4E..."}}`

b) Upload the bytes.
   - `PUT <uploadUrl>` with the raw binary body and `Authorization: Bearer <token>`.
   - The doc says image uploads require the OAuth header, unlike video.
   - Expect 201 with an empty body.
   - This is documented on /shares/vector-asset-api ("Upload the Image"), which the Images page links to.
   - A Content-Type header on the PUT is not specified (UNVERIFIED). Sending the image MIME type is reasonable.
   - No public URL is needed; you push the bytes yourself.
   - SYNCHRONOUS_UPLOAD is not supported by the Images API.

c) Create the post. This is the call that makes it public.
   - `POST https://api.linkedin.com/rest/posts`
   - Body:
     `{"author":"urn:li:person:{sub}","commentary":"<little text>","visibility":"PUBLIC","distribution":{"feedDistribution":"MAIN_FEED","targetEntities":[],"thirdPartyDistributionChannels":[]},"content":{"media":{"id":"urn:li:image:...","altText":"optional"}},"lifecycleState":"PUBLISHED","isReshareDisabledByAuthor":false}`
   - Response: 201, empty body, header `x-restli-id` = post URN (`urn:li:share:...` or `urn:li:ugcPost:...`).
   - lifecycleState PUBLISHED is "the only accepted field during creation". There is no draft or publish step.

Multi-image (/shares/multiimage-post-api, updated 2026-04-30):
- Run steps a and b once per image.
- Then send the same post body with `"content":{"multiImage":{"images":[{"id":"urn:li:image:A","altText":"..."},{"id":"urn:li:image:B"}]}}`.
- Requires 2 to 20 images, organic posts only.
- Organic "carousel" is not supported (sponsored only). multiImage is the gallery format.

Media rules:
- Pixel count must be under 36,152,320.
- JPG, GIF and PNG only. GIF allows up to 250 frames.
- altText max 4,086 characters; under 120 recommended.
- Byte-size limit: UNVERIFIED (none documented for images). Handle 413 REQUEST_ENTITY_TOO_LARGE and 415 UNSUPPORTED_MEDIA_TYPE from the upload.
- An image can be reused across posts.

Status polling:
- Image status values are WAITING_UPLOAD, PROCESSING, AVAILABLE and PROCESSING_FAILED, read via `GET /rest/images/{urn}`.
- But the Images page says `w_member_social` is write-only: "tokens with only w_member_social permissions would be unable to perform a GET call for rest/images" on versioned calls. The 403 message is "Accessing this image resource is forbidden...".
- The page adds that w_member_social suffices for "legacy GET calls to rest/images". The endpoint is unspecified (UNVERIFIED).
- Reading posts back (GET /rest/posts/...) needs the restricted r_member_social.
- So with this scope set, the adapter cannot poll or verify. No interval or timeout is documented.
- Plan: once the PUT returns 201, create the post.
  - Server-side processing is asynchronous. The post schema has lifecycleStateInfo.contentStatus (PENDING, PROCESSING, FAILED) and states PUBLISH_REQUESTED and PUBLISH_FAILED, which you cannot read with this scope.
  - Optional: wait a few seconds after the PUT. This is a heuristic, not documented.

Legacy fallback (Share page):
- `POST /v2/assets?action=registerUpload` with recipe `urn:li:digitalmediaRecipe:feedshare-image`, then upload the bytes.
- Then `POST /v2/ugcPosts` with `X-Restli-Protocol-Version: 2.0.0` and body `specificContent["com.linkedin.ugc.ShareContent"]{shareCommentary{text}, shareMediaCategory:"IMAGE", media[{status:"READY", media:"urn:li:digitalmediaAsset:..."}]}`, plus `visibility{"com.linkedin.ugc.MemberNetworkVisibility":"PUBLIC"}`.
- The response header is X-RestLi-Id.

3. POST ID AND PERMALINK
- The id is the `x-restli-id` response header, a full URN. Store it verbatim.
- Documented URL: `https://www.linkedin.com/feed/update/urn:li:ugcPost:<id>/` (Posts API page).
- The Shares overview's permalink table gives `https://www.linkedin.com` + `/feed/update/<activityUrn>`.
- The form `https://www.linkedin.com/feed/update/urn:li:share:<id>/` is not in the fetched docs (UNVERIFIED, widely used). Build `https://www.linkedin.com/feed/update/${urn}/` from whatever URN comes back.
- An activity URN cannot be fetched with w_member_social.

4. TEXT RULES (commentary is "little" format; /shares/little-text-format, updated 2025-10-16)
- Reserved characters must be escaped with a backslash "even if those characters are not used in one of the supported elements": `| { } @ [ ] ( ) < > # \ * _ ~`
  - In JSON the escape is doubled, for example `"\\* Point 1"` or `"C\\#"`.
  - Escape the backslash itself first.
  - Unescaped `*` and `_` are not formatting, they are just reserved.
- Hashtags:
  - Write `#tag`. The HashtagElement is '#' plus a single word, left unescaped.
  - Or use the template `{hashtag|\\#|tag}`; reads return this template form.
  - A literal # that is not a hashtag must be `\#`.
- Mentions:
  - `@[Name](urn:li:person:ID)` or `@[Org Name](urn:li:organization:ID)`.
  - The text must match the entity name, case-sensitive. Members can match the first, last or full name; organizations need the full name.
  - Without a match it renders as plain text.
- Links: there is no link element, so write the URL as plain text.
  - Auto-linking in the feed is UNVERIFIED.
  - Whether reserved characters inside URLs (_ ( ) ~ #) must be escaped is not stated, but the grammar implies yes (UNVERIFIED). Escape them, then test that the link still works.
  - Article cards need content.article with an uploaded thumbnail. There is no URL scraping.
- Length: 3,000 characters.
  - This is stated only on the legacy UGC Post API page ("The maximum length of the text of a UGC Post is 3,000 characters"). The Posts schema gives no number, only error 400 FIELD_LENGTH_TOO_LONG.
  - The counting unit, and whether escapes count, are UNVERIFIED. Validate the unescaped text at or under 3,000 and handle the 400.
- Field values:
  - visibility: PUBLIC, CONNECTIONS, LOGGED_IN (CONTAINER is for groups).
  - feedDistribution: MAIN_FEED (NONE creates a "dark" post, not wanted).
  - targetEntities is organization-only targeting; send [].
  - Literal JSON escaping of an apostrophe (`\'`) breaks parsing (legacy page).

5. ERRORS AND LIMITS
- Error body: `{"message":"...","serviceErrorCode":<int>,"status":<int>}`. Some APIs add `code`, `errorDetailType` and `errorDetails`.
- Posts API codes:
  - 400: INVALID_URN_TYPE, INVALID_URN_ID, MISSING_FIELD, INVALID_VALUE_FOR_FIELD, FIELD_LENGTH_TOO_LONG, INVALID_VALUE_BLANK_FIELD
  - 401: EMPTY_ACCESS_TOKEN
  - 403: ACCESS_DENIED
  - 404: NOT_FOUND
  - 409: CONFLICT ("Retry the request")
  - 422: UNPROCESSABLE_ENTITY
  - 429: TOO_MANY_REQUESTS
  - 500: INTERNAL_SERVER_ERROR (retry)
  - 503: SERVICE_UNAVAILABLE (retry)
  - Shared docs add 504 (retry).
- Image upload adds 413, 415 and 422 (invalid media). These are permanent.
- Permanent, needs reconnect: 401. Causes are an invalid, expired or revoked token, or a token invalidated by a scope change.
  - Note: "Access token downstream verification failures return a 500".
- Permanent, fix the request: 400 errors, 403 (missing scope), 413, 415, 422, and 426 (version sunset).
- Retryable: 429, 409, 500, 503, 504, and network errors. Use exponential backoff.
- Idempotency:
  - No idempotency key exists. Only DELETE /rest/posts/{encoded urn} is documented as idempotent (204).
  - The create cannot be read back, so retrying POST /rest/posts after an ambiguous timeout or 5xx can double-post.
  - Retry initializeUpload and the PUT freely. Retry the create only on a clear 429 or 503 before any 2xx, or accept the risk.
  - Third-party sources only (not in LinkedIn docs): re-posting identical content returns 422 "Content is a duplicate of urn:li:share:...". If you see it, treat it as already published and parse the URN.
- Rate limits (/shared/api-guide/concepts/rate-limits, ms.date 2025-06-18):
  - Daily, per application and per member-per-application, reset at midnight UTC.
  - "Standard rate limits are not published". Look them up per endpoint in the Developer Portal app's Analytics tab, after at least one call that day.
  - Admins get an email at 75% of the app quota, with a 1–2 hour delay.
  - No remaining-quota response headers are documented, and no Retry-After is documented.
  - 429 message: "Resource level throttle limit for calls to this resource is reached". It can also be a transient infrastructure 429.
  - The Share on LinkedIn page (ugcPosts, 2021–2023) lists 150 requests per member per day and 100,000 per app per day. Whether that applies to /rest/posts is UNVERIFIED.
  - If 429 persists after a few backoffs, defer the job until after 00:00 UTC.

6. DEV, TESTING AND APP SETUP
- Create the app at https://www.linkedin.com/developers/apps.
- Products tab: add "Sign In with LinkedIn using OpenID Connect" (openid, profile, email) and "Share on LinkedIn" (w_member_social).
  - These are Open Permissions, "available to all developers without special approval", self-serve.
  - Doc: /shared/authentication/getting-access, updated 2026-06-03.
- Auth tab:
  - Add the absolute redirect URLs, one per environment.
  - Query params are ignored and '#' is not allowed.
  - The doc says "via HTTPS". Whether http://localhost is accepted is UNVERIFIED.
  - Client ID and secret are server-side only; never put them in a URL.
- App-to-LinkedIn-Page association and Page super-admin verification (Settings → Verify): app creation asks for a Page, and some products require verification. Source is LinkedIn help-center pages, not fetched (UNVERIFIED whether required for these two products).
- There is no sandbox, development mode or test-user system for these products. Posts are real; test with your own account and CONNECTIONS visibility, then DELETE.
- The Developer Portal token generator (https://www.linkedin.com/developers/tools/oauth/token-generator) can mint a token manually for testing.
- Postman redirect: https://oauth.pstmn.io/v1/callback

## Analytics (M16)

Checked on 2 December 2026. Post statistics come only from the Community
Management API:
- `organizationalEntityShareStatistics` needs `rw_organization_admin`;
- `memberCreatorPostAnalytics` needs `r_member_postAnalytics`.

LinkedIn lists the Community Management API as a vetted product, and Standard
access needs a screencast review
(https://learn.microsoft.com/en-us/linkedin/marketing/community-management/community-management-overview).
This app does not have it, so LinkedIn accounts show "Metrics not available"
and are never asked.
