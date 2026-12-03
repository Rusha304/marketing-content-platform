# Bluesky publishing API notes

Researched from the official documentation on 2 December 2026 for the M7 adapter. Items marked UNVERIFIED were not confirmed in the docs.

BLUESKY (AT PROTOCOL) PUBLISHING ADAPTER BRIEF (researched 2 Dec 2026)

SOURCE TAGS
- [docs]: official docs. docs.bsky.app now redirects (308) to https://bsky.network/docs/... The pages used were /docs/rate-limits, /docs/about-bluesky-content/posts, /docs/about-bluesky-content/post-richtext, /docs/bluesky-api, /docs/bluesky-api/creating-a-post, /docs/entryway, /docs/oembed and /docs/developer-guidelines. No page shows a date; the footer says only "2026".
- [lexicon]: the main branch of the official schemas. The app.bsky.* schemas now live at github.com/bluesky-social/bsky/lexicons and the com.atproto.* schemas at github.com/bluesky-social/atproto/lexicons.
- [src]: the reference PDS source (bluesky-social/atproto packages/pds, main). The bsky.social entryway is closed source, so its values may differ.
- [probe]: live requests I made on 2 Dec 2026.
- [spec]: atproto.com/specs/xrpc, /specs/did and /specs/handle.

1. CONNECTION / AUTH
- This app uses an app password, not OAuth. Caveat from [docs /bluesky-api]: "Use OAuth for authentication instead of password auth (bots and command-line tools can stick with passwords)". I found no deprecation notice for app passwords.
- Resolve the host before logging in:
  1. Lowercase the handle [spec].
  2. GET https://public.api.bsky.app/xrpc/com.atproto.identity.resolveHandle?handle=<handle> returns {"did":"..."} [probe]. bsky.social answers the same request [probe].
  3. Fetch the DID document. For did:plc: GET https://plc.directory/<did> [probe]. For did:web:<host>: https://<host>/.well-known/did.json (UNVERIFIED in docs; this is the standard did:web rule).
  4. The PDS is the service entry whose id ends "#atproto_pds" and whose type is "AtprotoPersonalDataServer". Its serviceEndpoint holds the HTTPS URL [spec, probe]. The handle is the alsoKnownAs entry "at://<handle>".
- Host rule: if the PDS host ends with ".host.bsky.network" (Bluesky-hosted), send session routes to https://bsky.social, the "entryway". Sessions are managed there, and a refresh sent to a PDS is forwarded to it [docs /entryway]. Otherwise send session routes to the PDS. Calling createSession directly on a *.host.bsky.network PDS is UNVERIFIED. Data routes (uploadBlob, createRecord) work on either host, and the docs encourage going to the PDS directly.
- createSession:
  - Request: POST {sessionHost}/xrpc/com.atproto.server.createSession with Content-Type: application/json and body {"identifier":"<handle>","password":"<app password>"}. Optional fields: authFactorToken, allowTakendown.
  - Response always has accessJwt, refreshJwt, handle and did. It may also have didDoc, email, emailConfirmed, emailAuthFactor, active, and status ("takendown" | "suspended" | "deactivated") [lexicon].
  - Errors: AccountTakedown and AuthFactorTokenRequired [lexicon]. A wrong password returns 401 with message "Invalid identifier or password" [src].
  - App passwords skip email two-factor [src]. AuthFactorTokenRequired therefore means the user entered their main password; ask for an app password instead.
  - Optional heuristic [src]: the accessJwt payload "scope" is "com.atproto.appPass" or "com.atproto.appPassPrivileged" for an app password and "com.atproto.access" for the main password. You can warn on the latter. Otherwise treat tokens as opaque [spec].
- Token lifetimes: the docs say only that the access token expires "after a few minutes" and the refresh token "lasts longer". The reference PDS defaults are 120 minutes for access and 90 days for refresh [src]. Do not hardcode these. Refresh when you get ExpiredToken, and optionally read the JWT "exp" claim to refresh early.
- refreshSession:
  - Request: POST {sessionHost}/xrpc/com.atproto.server.refreshSession with header Authorization: Bearer <refreshJwt> and no body.
  - Response has the same shape as createSession and includes a NEW refreshJwt.
  - Errors: AccountTakedown, InvalidToken, ExpiredToken [lexicon].
  - Refresh tokens ROTATE. The old one stays valid for min(original expiry, now + 2h), and reusing it in that window returns the same next token [src].
  - Persist the new pair atomically and serialise refreshes per account with a lock.
  - If the refresh fails, call createSession again with the stored, encrypted app password, or mark the account "reconnect required".
- createSession is limited to 30 per 5 minutes and 300 per day per account [docs]. Persist sessions and never log in on each publish.
- Account id and name: store the did (stable) and the handle (it can change) from createSession. For the display name, GET https://public.api.bsky.app/xrpc/app.bsky.actor.getProfile?actor=<did> with no auth. The response requires did and handle; displayName and avatar are optional [lexicon, probe].

2. PUBLISHING
- No status polling, no version header and no public image URL are involved. Image bytes are uploaded directly, and createRecord publishes the post immediately.
- Step A, uploadBlob (once per image):
  - Request: POST {pds}/xrpc/com.atproto.repo.uploadBlob with Authorization: Bearer <accessJwt>, Content-Type: <mime> (e.g. image/jpeg), and the raw bytes as the body.
  - Response: {"blob":{"$type":"blob","ref":{"$link":"<cid>"},"mimeType":"image/jpeg","size":12345}} [docs].
  - Put the blob object into the record unchanged. The server sniffs the MIME type, and a mismatched mimeType or size fails with InvalidMimeType or InvalidSize [src, spec].
  - Size: the app.bsky.embed.images lexicon sets maxSize 2000000 bytes ("May be up to 2 MB, formerly limited to 1 MB") and accepts "image/*" [lexicon]. The docs conflict: the posts page says 1,000,000 bytes and the creating-a-post page says 2 MB. Enforce at most 2,000,000 bytes and downscale or recompress anything larger.
  - Limits are checked at createRecord, not at upload [lexicon]. The PDS upload ceiling is 50 MB [docs].
  - Formats: the exact accepted list is UNVERIFIED; use JPEG, PNG or WebP. Strip EXIF metadata [docs].
  - Blobs that no record references are deleted after a short window ("eg, minutes") [lexicon]. Upload just before createRecord, and upload again if a retry comes late.
  - uploadBlob is limited to 1000 per day per account [src].
- Step B, createRecord:
  - Request: POST {pds}/xrpc/com.atproto.repo.createRecord with Authorization: Bearer <accessJwt> and Content-Type: application/json.
  - Body:
    {"repo":"<did>","collection":"app.bsky.feed.post","record":{"$type":"app.bsky.feed.post","text":"...","createdAt":"2026-12-02T12:00:00.000Z","langs":["en"],"facets":[...],"embed":{"$type":"app.bsky.embed.images","images":[{"alt":"...","image":<blob>,"aspectRatio":{"width":1200,"height":800}}]}}}
  - Response: {"uri":"at://<did>/app.bsky.feed.post/<rkey>","cid":"...","commit":{...},"validationStatus":"valid"} [lexicon].
  - Rules for embed.images: 1 to 4 images; "alt" is required but may be an empty string; aspectRatio is optional, with integer width and height of at least 1. Omit aspectRatio if the dimensions are unknown [docs, lexicon].
  - langs takes at most 3 entries. text may be "" when there is an embed. Use RFC 3339 for createdAt, with a trailing "Z" preferred [docs].
- More than 4 images (carousel): app.bsky.embed.gallery exists ONLY in the lexicon; the docs still say "up to four images".
  - Shape: {"$type":"app.bsky.embed.gallery","items":[{"$type":"app.bsky.embed.gallery#image","image":<blob>,"alt":"...","aspectRatio":{...}}]}.
  - Limits: items maxLength 20, with a soft limit of 10 for clients. aspectRatio is REQUIRED. Blobs are limited to 2,000,000 bytes.
  - The "#image" $type on items follows from the lexicon union rule and is UNVERIFIED.
  - Only third-party press reports app v1.123 (June 2026) showing 5+ images side by side; this is UNVERIFIED officially.
  - Recommendation: use embed.images for 1 to 4 images. Put 5 to 10 behind a feature flag after a manual test post.

3. POST ID AND PERMALINK
- Store the uri and cid. The rkey is the last path segment of the uri.
- Permalink: https://bsky.app/profile/<handle>/post/<rkey>. The docs confirm only the wildcard pattern "https://bsky.app/profile/*/post/*" [docs /oembed].
- The DID form https://bsky.app/profile/<did>/post/<rkey> survives handle changes. It is widely used but UNVERIFIED in docs. Build the permalink with the handle you hold at publish time.

4. TEXT RULES
- text is limited to 300 graphemes (maxGraphemes) and 3000 UTF-8 bytes (maxLength) [lexicon]. Count graphemes with Intl.Segmenter(undefined,{granularity:"grapheme"}).
- Links, hashtags and mentions are NOT auto-detected; you must supply facets [docs].
- Facet shape: {"index":{"byteStart":N,"byteEnd":M},"features":[...]}.
  - Link: {"$type":"app.bsky.richtext.facet#link","uri":"https://full.url"}. The display text may be shortened, but uri must be the complete URL.
  - Hashtag: {"$type":"app.bsky.richtext.facet#tag","tag":"marketing"}, with no "#" and at most 64 graphemes or 640 bytes.
  - Mention: {"$type":"app.bsky.richtext.facet#mention","did":"did:..."}. Resolve the handle first and leave it as plain text if resolution fails.
- Offsets are zero-indexed UTF-8 byte offsets, start inclusive and end exclusive. The range covers the visible "#tag" or "@handle". Facets must not overlap [lexicon, docs].
- In JS: byteStart = new TextEncoder().encode(text.slice(0, jsIdx)).length. Never use JS string indices directly [docs].
- Parsing guidance [docs]: a hashtag is "#" followed by a non-digit, non-whitespace character. Strip trailing punctuation from links and tags. Prefix bare domains with https://.
- Optional record.tags holds up to 8 extra hashtags that do not appear in the text [lexicon].
- No API version header is required.

5. ERRORS AND LIMITS
- Error body: {"error":"<Name>","message":"<human text>"} [spec, probe].
- HTTP statuses [spec, src]:
  - 400 InvalidRequest, which also carries ExpiredToken, InvalidToken, InvalidMimeType, InvalidSize, BlobNotFound, InvalidSwap and schema failures.
  - 401 AuthenticationRequired or AuthMissing.
  - 403, 413 PayloadTooLarge, 429 RateLimitExceeded (may include Retry-After), 500, 501, 502, 503, 504.
- Live results [probe]:
  - A well-formed fake JWT returned 400 {"error":"InvalidToken","message":"Token could not be verified"} on both bsky.social and a *.host.bsky.network PDS.
  - No auth returned 401 AuthMissing.
  - A non-JWT garbage token returned 500 InternalServerError on bsky.social.
  - An expired token returns 400 ExpiredToken per [src]; I did not probe this on hosted servers.
- Branch on body.error, not on the status code:
  - ExpiredToken: call refreshSession, then retry once.
  - InvalidToken: refresh once; if that fails, the error is permanent and the account needs to reconnect.
  - AccountTakedown, AccountDeactivated, AuthFactorTokenRequired, or a 401 at login: permanent; the account needs to reconnect.
  - InvalidRequest, InvalidMimeType, InvalidSize or 413: permanent for this payload.
  - BlobNotFound: upload the images again and retry once.
  - 429: wait until Retry-After or ratelimit-reset.
  - 500, 502, 503, 504: retry with jittered exponential backoff, capped at about 3 attempts.
  - 501: do not retry.
- Limits [docs /rate-limits]:
  - Writes: 5,000 points per hour and 35,000 per day per account. CREATE costs 3, UPDATE 2, DELETE 1, so about 1,666 posts per hour and 11,666 per day.
  - createSession: 30 per 5 minutes and 300 per day per account.
  - ALL API requests: 3,000 per 5 minutes PER IP. Every user of the server shares this budget.
  - The rate-limit status is HTTP 429.
- Quota headers [probe]: ratelimit-limit, ratelimit-remaining, ratelimit-reset (Unix seconds) and ratelimit-policy (e.g. "3000;w=300"). Which limit these headers report on write calls is UNVERIFIED.
- Idempotency: there is no idempotency key.
  - createRecord accepts an optional "rkey" (post keys are TIDs). A deterministic rkey per job could turn retries into collisions instead of duplicates. Both the format and the duplicate error are UNVERIFIED; see atproto.com/specs/tid and /specs/record-key.
  - Safer: after an ambiguous failure, such as a timeout after the request was sent, check recent posts before retrying with GET {pds}/xrpc/com.atproto.repo.listRecords?repo=<did>&collection=app.bsky.feed.post&limit=10. These listRecords parameters were not re-verified.

6. DEVELOPMENT AND TESTING
- There is no app registration, review, development mode, API key or redirect URL. "AT Protocol apps can be published at any time, with no involvement from Bluesky" [docs /developer-guidelines].
- The guidelines treat automated or bulk interactions as spam. They also require a way to delete content when users ask, a monitored contact email, and a process for handling reports.
- There is no sandbox. Test with a dedicated real account. Posts are public at once; delete them with com.atproto.repo.deleteRecord (POST with {repo, collection, rkey}; body not re-verified).
- Users create the app password in the Bluesky app's settings under App passwords; the exact menu path is UNVERIFIED.
- Data to persist per account: did, handle, pdsUrl, sessionHost, accessJwt, refreshJwt, and the app password, encrypted and only if you want silent re-login.

## Analytics (M16)

Checked on 2 December 2026 against the lexicons
(https://github.com/bluesky-social/bsky/blob/main/lexicons/app/bsky/feed/getPosts.json
and defs.json).
- The app's own posts are read with `app.bsky.feed.getPosts` on
  `https://public.api.bsky.app`: at most 25 at-uris a call, no sign-in. It goes
  through `publicFetch`.
- `likeCount`, `replyCount`, `repostCount` + `quoteCount` (as shares) and
  `bookmarkCount` (as saves) are stored.
- `viewCount` exists but is returned only to the post's author when signed
  in, and is left out below 100. The public host never shows it, so Bluesky's
  primary metric is engagements, and its lift is measured on engagements.
- Nothing is imported from Bluesky. Only posts published from the app are
  measured.
