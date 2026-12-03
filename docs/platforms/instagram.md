# Instagram publishing API notes

Researched from the official documentation on 2 December 2026 for the M7 adapter. Items marked UNVERIFIED were not confirmed in the docs.

INSTAGRAM ADAPTER BRIEF (Instagram API with Instagram Login, graph.instagram.com). Researched 2 Dec 2026.

Sources, which show no page dates:
- [A] https://developers.facebook.com/docs/instagram-platform/instagram-api-with-instagram-login/business-login
- [B] https://developers.facebook.com/docs/instagram-platform/content-publishing
- [C] https://developers.facebook.com/docs/instagram-platform/instagram-graph-api/reference/ig-user/media
- [D] .../reference/ig-user/content_publishing_limit
- [E] .../instagram-graph-api/reference/ig-container
- [F] https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media.md
- [G] .../reference/ig-user/media_publish
- [H] .../instagram-graph-api/reference/error-codes
- [I] https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-instagram-login/get-started
- [J] .../reference/access_token and .../reference/refresh_access_token
- [K] https://developers.facebook.com/docs/graph-api/overview/rate-limiting
- [L] https://developers.facebook.com/docs/graph-api/guides/error-handling
- [M] https://developers.facebook.com/documentation/instagram-platform/changelog.md
- [N] .../app-review.md and .../documentation/development/create-an-app/instagram-use-case.md

API VERSION
- Every current Instagram doc example uses v27.0, for example https://graph.instagram.com/v27.0/me ([B][D][F][I]).
- The official versions table (https://developers.facebook.com/docs/graph-api/changelog/versions) still shows v26.0 (released 29 Jul 2026) as the newest. The v27.0 changelog page returned 404.
- The v27.0 release date of 4 Nov 2026 comes from secondary sources only: UNVERIFIED.
- Use a config constant IG_API_VERSION="v27.0". v26.0 is the confirmed fallback.
- The version goes in the URL path. No version header exists.

1. CONNECTION / AUTH
Authorize (browser redirect) [A]: GET https://www.instagram.com/oauth/authorize
- client_id (required): Instagram App ID. This is not the Facebook App ID; it is shown under Instagram > API setup with Instagram login.
- redirect_uri (required): must exactly match a configured OAuth redirect URI.
- response_type=code
- scope: comma-separated, e.g. instagram_business_basic,instagram_business_content_publish
- state (optional): returned unchanged. Use it for CSRF.
- enable_fb_login (optional, default true): false hides the Facebook option.
- force_reauth=true (optional): forces Instagram credential login.
- Old scopes (business_basic and so on) are deprecated. Use the instagram_business_* names.
- PKCE is not documented. Do not send code_challenge. The flow is confidential-client only, using the app secret on the server.

Redirect back:
- Success: ?code=...&state=... Strip a trailing "#_", which is not part of the code.
- The code is valid for 1 hour and can be used once.
- Denial: error=access_denied&error_reason=user_denied&error_description=...

Code to short-lived token [A]: POST https://api.instagram.com/oauth/access_token
- multipart/form-data in the docs' curl; x-www-form-urlencoded is likely fine but UNVERIFIED.
- Fields: client_id, client_secret, grant_type=authorization_code, redirect_uri (same value as in the authorize step), code.
- Documented response: {"data":[{"access_token","user_id","permissions":"instagram_business_basic,..."}]}. permissions is a comma-separated string.
- Parse defensively with body.data?.[0] ?? body, because live responses may be flat (UNVERIFIED).
- Check that permissions includes instagram_business_content_publish. Users can untick scopes (UNVERIFIED).
- The short-lived token lasts 1 hour [J][I].

Short-lived to long-lived token [A][J], server-side only: GET https://graph.instagram.com/access_token?grant_type=ig_exchange_token&client_secret=...&access_token=<short>
- Response: {"access_token","token_type":"bearer","expires_in":5184000}. That is 60 days in seconds.
- Store expires_at = now + expires_in.

Refresh [A][J]: GET https://graph.instagram.com/refresh_access_token?grant_type=ig_refresh_token&access_token=<long-lived>
- No client secret and no separate refresh token. The long-lived token refreshes itself.
- Conditions: the token is at least 24 hours old, has not expired, and the user granted instagram_business_basic.
- Response has the same shape, with a new access_token string. Replace the stored token. Whether the old token stays valid is not documented.
- The new token is valid for 60 days from the refresh. An expired token cannot be refreshed, so the user must reconnect.
- Recommended: a scheduled job that refreshes tokens older than about 7 days or within 10 days of expiry.

Account id and handle [I]: GET https://graph.instagram.com/v27.0/me?fields=user_id,username&access_token=...
- Documented response: {"data":[{"user_id":"<IG_ID>","username":"<IG_USERNAME>"}]}. Parse defensively.
- user_id is the professional account ID (<IG_ID>, the same id used in webhooks). Use it as the path id for publishing.
- id is the app-scoped ID.
- The token response's user_id is described as "Instagram-scoped" and may differ. Store both, and use /me user_id for /<IG_ID>/... calls. Verify this on the first test.
- Other User fields such as name and profile_picture_url exist on the IG User node; which ones are available via Instagram Login is UNVERIFIED.
- Display handle: "@"+username.

2. PUBLISHING
Authentication on calls:
- Pass access_token as a query or form parameter (documented everywhere).
- One example shows "Authorization: Bearer <token>" [B], but only on graph.facebook.com: UNVERIFIED for graph.instagram.com.
- Send POST params form-urlencoded. The JSON example bodies in [B] are malformed (missing commas), so do not copy them.

Image requirements [C]:
- Public URL. Meta fetches it at the time of the call, and the URL must use US-ASCII characters only.
- JPEG only. MPO and JPS are not supported.
- 8 MB maximum (error 36000/2207004 says 8 MiB).
- Aspect ratio between 4:5 and 1.91:1.
- Width 320–1440 px, auto-scaled outside that range. Colour space sRGB (others are converted).
- No byte upload for images. Resumable rupload is video-only and Facebook-Login-only [B]. You must host the JPEG at a public HTTPS URL, for example a signed URL valid for at least about 1 hour.

Single image:
1. POST https://graph.instagram.com/v27.0/<IG_ID>/media
   - image_url (required).
   - caption (optional).
   - alt_text (optional, ≤1000 chars).
   - is_ai_generated=true (optional; AI-info label, added 22 Jun 2026 [M][B]). Works with Instagram Login.
   - Optional: location_id, user_tags=[{username,x,y}], collaborators (≤3 usernames).
   - Response: {"id":"<IG_CONTAINER_ID>"}
2. GET https://graph.instagram.com/v27.0/<CONTAINER_ID>?fields=status_code,status [E]
   - status_code is one of EXPIRED, ERROR, FINISHED, IN_PROGRESS, PUBLISHED.
   - On ERROR, the status field holds an error subcode (exact string format UNVERIFIED).
   - The docs do not say whether image containers need polling.
   - Recommendation (mine, not documented): poll every 3–5 seconds for up to about 60 seconds before publishing.
   - Documented guidance (written for video): "once per minute, for no more than 5 minutes" [B].
3. POST https://graph.instagram.com/v27.0/<IG_ID>/media_publish
   - creation_id=<CONTAINER_ID>
   - Response: {"id":"<IG_MEDIA_ID>"}, which means the post is now public.
   - Optional partial-success fields [G]: config_issue (CAPTION_NOT_ATTACHED or USER_TAGGING_FAILURE) and caption_add_on_attachment_status. Log these as warnings.
   - The reference pages for steps 1–3 show only graph.facebook.com. The host table in [B] maps Instagram Login to graph.instagram.com with the same paths.

Carousel [B][C]:
1. For each image: POST /<IG_ID>/media with image_url and is_carousel_item=true.
   - No caption on children.
   - is_ai_generated on a child causes an error.
2. Poll each child until FINISHED (recommended).
3. POST /<IG_ID>/media with:
   - media_type=CAROUSEL
   - children=<id1>,<id2>,... The guide example uses a comma-separated string; the reference calls it an "array". Use the comma string in form encoding.
   - caption, and is_ai_generated if needed (on the parent only).
4. Poll the parent until FINISHED, then media_publish with creation_id=<parent id>.
- Size: 2 to 20 items. Max 20 per [B][C]. Error 2207028 still says "2–10", which is probably stale; treat the minimum of 2 as firm.
- Carousel images are cropped to the first image's ratio (default 1:1).
- A carousel counts as one post.

Container rules:
- Containers expire after 24 hours (EXPIRED).
- 400 containers per account per rolling 24 hours [C].

3. POST ID AND PERMALINK [F]
- The id from media_publish is the IG Media ID. Store it.
- GET https://graph.instagram.com/v27.0/<IG_MEDIA_ID>?fields=id,permalink,shortcode,timestamp,media_type,is_ai_generated
- permalink is the "Permanent URL to the media". Fetch it rather than constructing it. As a fallback, https://www.instagram.com/p/<shortcode>/ is UNVERIFIED as a documented format.
- Carousel children have no permalink.
- The caption field is NOT readable via Instagram Login [F].

4. TEXT RULES [C][H]
- Caption limits: maximum 2200 characters, 30 hashtags, 20 @ tags. Violations give 36004/2207010, or 100/2207040 for too many @ tags.
- Plain text. Hashtags are literal "#tag" and mentions literal "@user" inside the caption string. No facets, offsets or entity objects.
- The docs say nothing about link handling. Instagram does not make caption URLs clickable (general knowledge, UNVERIFIED in the API docs).
- The docs don't say how characters are counted (UTF-16 or code points). Validate conservatively.
- alt_text ≤1000 chars.
- URL-encode params.

5. ERRORS AND LIMITS
Error shape [H][L]: {"error":{"message","type":"OAuthException","code","error_subcode","error_user_title","error_user_msg","is_transient","fbtrace_id"}}
- is_transient appears in the Instagram sample but is not defined. Log fbtrace_id.

Publishing quota [D]: GET https://graph.instagram.com/v27.0/<IG_ID>/content_publishing_limit?fields=quota_usage,config
- since=<unix> is optional and must be within the last 24 hours.
- Response: {"data":[{"quota_usage":2,"config":{"quota_total":50,"quota_duration":86400}}]}
- The doc example requests fields=quota_usage,rate_limit_settings but returns config. Request config.
- The limit conflicts across pages: [B] says "100 API-published posts within a 24-hour moving period" in one place and 50 in another; [D] and [G] say 50.
- Do not hardcode the limit. Read config.quota_total before each publish and block when quota_usage >= quota_total.
- The limit is enforced on media_publish. Once exceeded, you get 9/2207042.

Call rate limit [K]:
- 4800 × impressions per 24 hours (Business Use Case).
- Usage is reported in the X-Business-Use-Case-Usage response header: JSON keyed by business id, each entry with [{type,call_count,total_cputime,total_time,estimated_time_to_regain_access(min)}]. Whether graph.instagram.com sends this header is UNVERIFIED.
- The Instagram throttle error is code 80002. The generic codes 4 and 17 also mean throttling [L].
- Correction to the task: on the Instagram error table, code 4 is 4/2207051, "flagged as spam". It is not a rate limit.

Retryable (backoff):
- HTTP 5xx and 429.
- Codes 1, 2, 4 (without subcode 2207051), 17, 341, 80002.
- -1/2207001 (server error) and -1/2207032 (creation failed).
- -2/2207003 (download timeout).
- 9007/2207027 (media not ready): poll the status, then publish.
- 24/2207008 (container missing or expired): retry 1–2 times after 30 s to 2 min, then recreate.
- -2/2207020 (media expired) and -1/2207053: create a new container and retry.

Permanent:
- 190 and OAuthException with no subcode, and subcodes 463 and 467: token expired or invalid. Mark the account disconnected and re-auth.
- 10 and 200–299: permission missing. Re-auth with the scopes.
- 36000 (>8 MiB), 36001/2207005 (format), 36003/2207009 (aspect ratio), 36004/2207010 (caption), 100/2207028 (carousel count), 100/2207040 (@ tags).
- 9004/2207052: cannot fetch the URL. Fix the hosting; retry only after the fix.
- 9/2207042: quota. Wait until the window frees up.
- 25/2207050: account restricted. The user acts in the Instagram app.
- 4/2207051: spam flag.
- 368: policy block. Wait.
- 24/2207006: media not found. Recreate.

Idempotency:
- None documented; there is no idempotency key.
- Before retrying a timed-out media_publish, GET the container's status_code. If it is PUBLISHED, do not republish.
- How to recover the media id in that case is not documented. Option: GET /<IG_ID>/media and match by timestamp (UNVERIFIED for this use).
- Persist the container id before calling publish.
- Error 506 "Duplicate Post" exists in the generic Graph list [L]; whether it applies to Instagram is UNVERIFIED.

6. DEV / TESTING / APP SETUP [A][I][N]
- The Meta app must be a Business-type app.
- Add the Instagram product/use case, then go to Instagram > "API setup with Instagram login". There:
  - Note the Instagram app ID and Instagram app secret.
  - "Generate access tokens > Add account": dashboard tokens last 60 days, useful for quick tests.
  - "Set up Instagram business login > Business login settings": add OAuth redirect URIs (exact match), the Deauthorize callback URL and the Data deletion request URL.
- Add the instagram_business_content_publish permission. The setup adds instagram_business_basic by default; whether content_publish must be added manually is UNVERIFIED.
- Target accounts must be Instagram professional (Business or Creator). No Facebook Page is needed.
- Some accounts need Page Publishing Authorization first [B].
- Access levels:
  - Standard Access works without App Review, only for accounts the developer owns or manages that are added to the app.
  - Advanced Access plus App Review is needed to serve other people's accounts. Review requires at least one successful API call and a screencast per permission.
- Testers: an Instagram Tester role, with the invite accepted at Instagram Settings > Apps and websites, is supported by third-party sources only. UNVERIFIED in the current official docs.
- Development vs Live mode behaviour for Instagram Login is not covered by the docs. UNVERIFIED.
- Webhooks require the app to be published [N]; they are not needed for publishing.

Clean-up note: the changelog lists enable_fb_login and force_authentication as deprecated (14 Jun 2025), but also lists enable_fb_login support added on 6 Feb 2026. Treat enable_fb_login as optional and current per [A].

## Analytics (M16)

Checked against the official documentation on 2 December 2026. Real mode is
built but verified only in mock mode: the owner's app has not yet been given
`instagram_business_manage_insights`.

Sources:
- [Q1] https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media/insights.md
- [Q2] https://developers.facebook.com/documentation/instagram-platform/changelog.md
- [Q3] https://developers.facebook.com/documentation/instagram-platform/reference/instagram-media.md
- [Q4] https://developers.facebook.com/documentation/instagram-platform/instagram-graph-api/reference/ig-user/media.md
- [Q5] https://developers.facebook.com/docs/graph-api/overview/rate-limiting/

Permissions: `instagram_business_basic` and `instagram_business_manage_insights`
[Q1]. The app asks for the second one only when an owner presses "Turn on
analytics". A plain connect never asks for it, so connecting keeps working
before the permission is added to the Meta app.

Listing media [Q3][Q4]:
- `GET /{ig-user-id}/media` returns the 10,000 most recent media, without
  stories. Paging uses cursors.
- The app imports only `media_type = VIDEO`.
- `caption` and `media_product_type` are marked "Facebook Login only". The app
  asks for them and, if Graph refuses with error 100, asks again without them.
  It then reads every video with the feed metrics, which every video supports.
- There is no duration field.

Metrics, `GET /{media-id}/insights?metric=...` [Q1]:
- Reels: `views`, `reach`, `likes`, `comments`, `shares`, `saved`,
  `total_interactions`, `ig_reels_avg_watch_time` and
  `ig_reels_video_view_total_time` (both in milliseconds).
- Feed media: `views`, `reach`, `likes`, `comments`, `shares`, `saved` and
  `total_interactions`.
- `follows` and `profile_visits` are feed-only and not used.
- Removed, and never asked for [Q2]:
  - `video_views`: v21 and later from 2 Oct 2024, every version from 8 Jan 2025.
  - `plays`, `clips_replays_count`, `ig_reels_aggregated_all_plays_count` and
    `impressions`: v22 and later from 21 Jan 2025, every version from 21 Apr 2025.
- The answer is `data[]` with `name` and `values[0].value` (or
  `total_value.value`). An empty `data` means no data yet, and is stored as
  null, never 0.
- Data can lag up to 48 hours. There is no follower minimum for media
  insights.

Errors:
- Which code an unsupported metric returns is not documented. The app treats
  error 100 on an insights call as "a metric was refused": it asks for each
  metric alone, drops the refused ones for that account
  (`analytics_syncs.unsupported_metrics`) and asks again.
- 190 and subcodes 460, 463 and 467 mean the token is gone.
- 10 and 200–299 mean the permission is missing.
- 4, 17, 32, 613 and 80002 are rate limits. The wait comes from
  `X-Business-Use-Case-Usage.estimated_time_to_regain_access` when it is
  present [Q5].
