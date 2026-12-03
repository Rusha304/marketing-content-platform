# Facebook publishing API notes

Researched from the official documentation on 2 December 2026 for the M7 adapter. Items marked UNVERIFIED were not confirmed in the docs.

FACEBOOK PAGE PUBLISHING: IMPLEMENTATION BRIEF (Graph API, researched 2 Dec 2026)

VERSION
- The current version is v27.0, released 4 Nov 2026. v26.0 came out 29 Jul 2026, and v25.0 is supported until 29 Jul 2028. Source: https://developers.facebook.com/docs/graph-api/changelog
- All examples use v27.0. Put the version in the path: https://graph.facebook.com/v27.0/... No version header exists.
- The v27.0 changelog page returned 404. The Pages API changelog (https://developers.facebook.com/documentation/pages-api/changelog) shows no publishing changes in 2025–26. Treat the v27-specific changes as UNVERIFIED.

1. CONNECTION / AUTH
Sources: https://developers.facebook.com/docs/facebook-login/guides/advanced/manual-flow and https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived

App-owner fork (make this configurable in the adapter):
- (a) Classic Facebook Login: the dialog takes `scope`.
- (b) Facebook Login for Business (FLB): new Business-type or use-case apps get this automatically. The dialog takes `config_id=<CONFIG_ID>` instead of `scope`; Meta says not to send `scope` with it. Every permission in the configuration must be granted, or the app gets none. Classic Login rejects `config_id`. Source: https://developers.facebook.com/documentation/facebook-login/facebook-login-for-business
- UNVERIFIED: how Page tokens are obtained under FLB with User-token configurations. The flow below is documented for classic Login.

Authorize (browser redirect):
- GET https://www.facebook.com/v27.0/dialog/oauth
- Params: client_id, redirect_uri, state (CSRF value, returned unchanged), response_type=code, scope=pages_show_list,pages_read_engagement,pages_manage_posts
- Optional: auth_type=rerequest to re-ask for declined permissions.
- redirect_uri must exactly match the URI registered in the app dashboard.
- Cancel/deny redirects to: REDIRECT_URI?error_reason=user_denied&error=access_denied&error_description=...

PKCE: not part of the standard manual flow.
- A separate "OIDC code flow with PKCE" exists. Its examples use v11.0, the page says it "is still in testing", and it requires `openid` scope, `nonce`, `code_challenge` and `code_challenge_method=S256`.
- That page does not say whether its token can be exchanged for a long-lived one. Source: https://developers.facebook.com/documentation/facebook-login/guides/advanced/oidc-token.md
- Recommendation: use the confidential server-side code flow with `state` and `client_secret`, without PKCE.

Code exchange (server-side):
- GET https://graph.facebook.com/v27.0/oauth/access_token?client_id=&redirect_uri=&client_secret=&code=
- Returns {access_token, token_type, expires_in}. This is a short-lived user token (about 1–2 hours).

Long-lived user token (required before fetching Pages):
- GET https://graph.facebook.com/v27.0/oauth/access_token?grant_type=fb_exchange_token&client_id=&client_secret=&fb_exchange_token=<short token>
- Returns {access_token, token_type:"bearer", expires_in} (example value 5183944, about 60 days). The new token is a different string, so replace the stored one.
- An expired token cannot be exchanged.

Page tokens:
- GET https://graph.facebook.com/v27.0/me/accounts?fields=id,name,access_token,tasks&access_token=<LONG-LIVED user token>
- The documented form is /{app-scoped-user-id}/accounts. The getting-started guide uses /me/accounts in Graph Explorer.
- Returns data[] with {id, name, access_token, category, category_list, tasks}, plus paging cursors. Follow paging.next.
- Keep only Pages whose `tasks` include CREATE_CONTENT. The user must have a role on the Page.
- Expiry: "Long-lived Page access token do not have an expiration date and only expire or are invalidated under certain conditions." A Page token taken from a short-lived user token lasts about 1 hour. So the order is mandatory: code → short-lived → fb_exchange_token → /me/accounts.

Profile and Page metadata:
- User: GET /v27.0/me?fields=id,name (public_profile is granted automatically).
- Page: GET /v27.0/{page-id}?fields=id,name,username,link with the Page token. `username` is the alias and `link` is the Page URL, both from https://developers.facebook.com/docs/graph-api/reference/page/

Refresh:
- There is no refresh token and no rotation. Store the Page token, which has no scheduled expiry.
- Verify it with GET https://graph.facebook.com/debug_token?input_token=<token>&access_token=<app token "APPID|SECRET" or a dev token>. Fields: data.{is_valid, expires_at, data_access_expires_at, scopes, granular_scopes[].target_ids, user_id, app_id}.
- expires_at=0 meaning "never" comes from community reports only.
- On error 190, mark the connection as needing reconnect and send the user through login again.
- Pages permissions are exempt from the 90-day data-access expiration. A permission the app does not use for 90 days "may expire". Source: https://developers.facebook.com/documentation/facebook-login/auth-vs-data
- After connecting, check GET /me/permissions: each entry has {permission, status: granted|declined}.

Permissions (minimal set):
- pages_show_list, pages_read_engagement and pages_manage_posts, per the /photos and /feed reference pages.
- pages_manage_posts depends on the other two.
- The posts guide also lists pages_manage_engagement and pages_read_user_engagement, which are for comments. The getting-started page lists "pages_manage_metadata" and a mistyped "pages_manage_read_engagement". Neither is needed for publishing.
- UNVERIFIED whether Pages owned by a business portfolio need business_management to appear in /me/accounts.
- Optional hardening: send appsecret_proof = hex(HMAC-SHA256(key=app_secret, msg=access_token)) with each call. It is mandatory only when "Require App Secret" is on (App Settings > Advanced). Source: https://developers.facebook.com/docs/graph-api/securing-requests

2. PUBLISHING
Sources: https://developers.facebook.com/docs/graph-api/reference/page/photos, https://developers.facebook.com/docs/graph-api/reference/page/feed and https://developers.facebook.com/docs/pages-api/posts

General:
- Use the Page token. The caller's user must have CREATE_CONTENT on the Page.
- Send params form-encoded (application/x-www-form-urlencoded), or multipart for file uploads. The getting-started page also shows a JSON body.
- Passing access_token as a parameter is documented. Authorization: Bearer is UNVERIFIED.
- Publishing is synchronous: there is no container or status polling.

A. Single photo with text:
- POST https://graph.facebook.com/v27.0/{page-id}/photos
- Params: access_token, caption=<text>, and published=true (the default).
- Image: either url=<publicly reachable image URL> or a multipart file. The field name is flexible; `source` is conventional but not listed as a parameter. Only one of url or file is allowed.
- Optional: alt_text_custom.
- Response: {"id":"<photo id>","post_id":"<page post id>"}
- Formats: JPEG, BMP, PNG, GIF, TIFF. Max 10 MB. Keep PNGs under about 1 MB to avoid pixelation. Facebook resizes images and strips location metadata.
- `message` and `name` are deprecated on /photos; use `caption`.

B. Multi-photo post:
1. For each image, POST /v27.0/{page-id}/photos with url (or file) and published=false. Add temporary=true only for scheduled posts. Save each returned `id`. Unpublished photos are deleted after about 24 hours if not used.
2. POST /v27.0/{page-id}/feed with access_token, message=<text>, attached_media[0]={"media_fbid":"<id1>"}, attached_media[1]={"media_fbid":"<id2>"}, and so on. Each value is a JSON string in a form field.
3. Response: {"id":"<page post id>"}
- The maximum photos per post is UNVERIFIED.
- attached_media is documented on the /photos reference, not the /feed reference.

C. Link post:
- POST /v27.0/{page-id}/feed with message=<text>&link=<url> (one of the two is required).
- Response: {"id":"<page post id>"}
- Fails if the app cannot see or scrape the URL (error 1609005).

Scheduling (optional): add published=false and scheduled_publish_time=<unix>. For multi-photo, also add unpublished_content_type=SCHEDULED. The window starts 10 minutes out; the posts guide says up to 30 days, the /feed reference says up to 75. Use 30.

3. POST ID AND PERMALINK
- Feed posts: use `id`. Photos: use `post_id`, not the photo `id`.
- The {pageid}_{postid} format is common but UNVERIFIED; treat ids as opaque strings.
- Fetch the URL with GET /v27.0/{post_id}?fields=permalink_url,created_time,is_published using the Page token. permalink_url is "The permanent static URL to the post on www.facebook.com".
- Documented fallback: https://www.facebook.com/{page_post_id}
- In Development mode or Standard Access, the post is visible only to app role holders, so the permalink looks broken to everyone else.

4. TEXT RULES
- message and caption are plain text, with no facets or offsets. Write URLs and hashtags inline.
- Auto-linking of hashtags and URLs is UNVERIFIED (not stated in the docs).
- Page mentions in /feed message: @[page-id].
- Character limit: not documented in any page read, so UNVERIFIED. Do not hard-code one from memory; enforce a configurable limit.
- There is no version header; the version goes in the URL path. Always pin v27.0.

5. ERRORS AND LIMITS
Sources: https://developers.facebook.com/docs/graph-api/guides/error-handling and https://developers.facebook.com/docs/graph-api/overview/rate-limiting

Error shape: {"error":{"message","type":"OAuthException","code","error_subcode","error_user_title","error_user_msg","fbtrace_id"}}
- `is_transient` does not appear on the Graph error page. It is documented only in Marketing API troubleshooting. If it is present and true, treat it as a retry hint.

Retryable (back off):
- HTTP 5xx.
- Code 1 (unknown, possibly temporary).
- Code 2 (service down).
- Codes 4 (app), 17 (user), 32 (Pages calls with a user token), 613 (custom; subcode 1996 means inconsistent volume) and 80001 (Page-token Pages calls). These are throttling.
- Code 341 (application limit or downtime).
- Meta says to stop calling once throttled, because continued calls extend the block.

Permanent (user or app action needed):
- Code 190 / 102 (token). Subcodes: 463 expired, 467 invalid, 460 logout or password change, 458 app deauthorized, 459/464 user checkpoint, 492 Page token user lacks a Page role, 2069032 needs a Page access token.
- Code 10 and 200–299 (permission), 283 (missing pages_* permission), 100 (invalid parameter), 324 (missing or invalid image).
- Code 506: duplicate post. Identical consecutive posts are rejected; the content must change.
- Code 1609005: link scrape failed. Fix the URL.
- Code 368: temporary policy block. "Wait and retry", but do not auto-retry quickly; surface it to the user.

Rate limits:
- Page tokens fall under Business Use Case limits: 4800 × engaged users per rolling 24 hours, error 80001.
- Read the response header X-Business-Use-Case-Usage. It is JSON keyed by ID, each value an array of {type, call_count, total_cputime, total_time, estimated_time_to_regain_access (minutes)}. The first three are percentages; throttling can start at 100.
- User and app tokens fall under platform limits: X-App-Usage {call_count, total_time, total_cputime}, 200 × users per hour.
- X-Page-Usage is not mentioned on the current page (UNVERIFIED).
- No per-day publish-count limit is documented.

Idempotency:
- None is documented, and there is no idempotency key.
- After a timeout on /feed or /photos, check GET /v27.0/{page-id}/feed?fields=id,message,created_time&limit=5 before retrying, to avoid a 506 or a duplicate.
- Orphaned unpublished photos expire on their own after about 24 hours.

6. DEV/TEST AND APP-OWNER SETUP
Sources: https://developers.facebook.com/docs/development/build-and-test/app-modes, https://developers.facebook.com/docs/graph-api/overview/access-levels, https://developers.facebook.com/docs/pages-api/overview and https://developers.facebook.com/documentation/pages-api/create-an-app.md

App setup:
- Add the use case "Manage everything on your Page". business_management, pages_show_list and public_profile are added by default and cannot be removed. Add pages_manage_posts and pages_read_engagement.
- Click "Ready to test" for each use case.

Facebook Login (for Business) settings:
- Add the Redirect URI and validate it with "Check URI".
- Set a Deauthorize Callback URL and a Data Deletion Request URL.
- For FLB, create a Configuration (token type User, plus permissions) and use its config_id.

Access levels and modes:
- Business apps have no app modes. Under Standard Access, only people with a role on the app (or in the claiming Business) can grant permissions.
- Granting permissions to anyone else needs Advanced Access: App Review per permission, plus Business Verification. The pages_manage_posts submission must demonstrate creating, editing and deleting a post. Annual Data Use Checkup applies.
- Consumer and use-case apps have Development mode: only role users, and posts are visible only to role users until the app goes Live.
- Pages overview: "All Page-related Permissions and Features require App Review" before live use.

Testing:
- Add testers and developers under App Roles. Each needs CREATE_CONTENT on a test Page.
- Test-user availability is UNVERIFIED.

Publishing the app:
- Requires an app icon (512–1024 px, under 5 MB), a Privacy Policy URL, data deletion URL or callback, a category, and an EU DPO contact if applicable.
- Becoming a Tech Provider is needed when the app accesses other businesses' assets.

## Analytics (M16)

Checked against the official documentation on 2 December 2026. Real mode is
built but verified only in mock mode: the owner's app has not yet been given
`read_insights`.

Sources:
- [A1] https://developers.facebook.com/documentation/video-api/guides/get-videos.md
- [A2] https://developers.facebook.com/documentation/video-api/guides/reels-publishing.md
- [A3] https://developers.facebook.com/docs/graph-api/reference/video/video_insights/
- [A4] https://developers.facebook.com/documentation/development/graph-api/changelog/version25.0.md and version27.0.md
- [A5] https://developers.facebook.com/documentation/pages-api/platforminsights/page/deprecated-metrics.md
- [A6] https://developers.facebook.com/documentation/pages-api/platforminsights/page.md

Permissions: `pages_read_engagement` and `read_insights`, with a Page token
from someone who can do the ANALYZE task [A6]. The app asks for them only when
an owner presses "Turn on analytics". With Facebook Login for Business
(`META_CONFIG_ID`), the configuration itself must include `read_insights`.

Listing videos:
- Reels come from `GET /{page-id}/video_reels` [A2], other videos from
  `GET /{page-id}/videos` [A1].
- The only documented fields are `id`, `description` and `updated_time`. The
  app also asks for `created_time`, `permalink_url` and `length`, and falls
  back to the documented three if Graph refuses them.
- A Reel listed by both edges is imported once.

Metrics, `GET /{video-id}/video_insights` [A3]:
- Reels: `blue_reels_play_count` (plays without replays),
  `post_video_avg_time_watched`, `post_video_view_time`,
  `post_video_likes_by_reaction_type` and `post_video_social_actions` (shares
  and comments).
- Other videos: `total_video_views`, `total_video_avg_time_watched`,
  `total_video_view_total_time` and `total_video_reactions_by_type_total`.
- Every `total_video_impressions*` metric and `total_video_views_unique` are
  gone since v26 (29 Jul 2026) [A4], and are never asked for.

App posts, `GET /{post-id}/insights` [A5]:
- `post_media_view` (which replaced `post_impressions`) and
  `post_reactions_by_type_total`.
- Shares and comments come from the post's `shares` and
  `comments.summary(true)`.
- All `post_impressions*` metrics are gone in v27 and are never asked for.
  Page insights need a Page with 100 or more likes.

Errors are read as for Instagram. Rate limits are 80001 with a Page token and
32 with a user token.
