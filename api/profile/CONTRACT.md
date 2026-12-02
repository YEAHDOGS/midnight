# Profiles: integration contract

Full profiles: name, bio, optional interests, up to 6 photos, 2 videos and 2 prompted voice answers
(one question and one recorded answer of at most 30 seconds per slot).

Nothing here is wired into `src/App.svelte`, `api/src/index.js` or `api/wrangler.jsonc`. The steps
below are what their owners add.

## Files

| Path | What it is |
| --- | --- |
| `src/Profile.svelte` | The screen. Edits the signed-in person's profile, or shows another one read-only. |
| `src/profile/client.js` | `createProfileClient()`: the remote (Worker) and demo (this device) backends. |
| `src/profile/shared/` | Limits, prompts, error codes and the byte-level media checks. Imported by the app and by the Worker. |
| `api/profile/index.js` | Everything the Worker and sibling modules import. |
| `api/migrations/20261202091500_profiles.sql` | Tables `profiles`, `profile_media`, `profile_media_orphans`. |

The shared modules sit under `src/` because the dev server proxies every `/api/*` URL to the Worker, so
the browser cannot import a module whose path starts with `api/`.

## Worker (`api/src/index.js`, `api/wrangler.jsonc`)

Bindings the module reads from `env`. Add them to the top level and to `env.preview`, with separate
staging resources:

```jsonc
"d1_databases": [{ "binding": "DB", "database_name": "midnight-production", "database_id": "…", "migrations_dir": "migrations" }],
"r2_buckets": [{ "binding": "PROFILE_MEDIA", "bucket_name": "midnight-profile-media" }]
```

The bucket stays private: no public domain, no `r2.dev` access. Files are only ever read through the
route below.

Routing. The module does no authentication. The Worker resolves the account and passes its id:

```js
import { handleProfileRequest, ROUTE_PREFIX, sweepOrphans } from '../profile/index.js';

if (url.pathname === ROUTE_PREFIX || url.pathname.startsWith(ROUTE_PREFIX + '/')) {
  const userId = await authenticate(request, env);          // yours; null or '' answers 401
  return handleProfileRequest(request, env, { userId, canView });
}
```

| Option | Meaning |
| --- | --- |
| `userId` | Authenticated account id: an opaque string of 1 to 128 characters. Never take it from the request body or query. |
| `canView({ viewerId, ownerId, env })` | Optional. Return `false` to hide a profile and its files from a viewer (blocks, unmatched, moderation). Default: every signed-in account may view. A refused viewer gets the same 404 as a missing profile. |
| `basePath` | Optional, default `/api/profile`. |

Also the host's job, because the handler adds none of it:

- **CORS** for the Tauri origins, including `PUT`, `DELETE` and the `Range`, `Content-Type` and
  `Authorization` request headers. File responses carry `Cross-Origin-Resource-Policy: same-site`;
  override it when the app and the API are on different sites.
- **CSRF** if sessions are cookies. Every write is `PUT` or `DELETE`, so a cross-site page cannot send
  one without passing CORS preflight.
- **Cron** (optional but recommended): `ctx.waitUntil(sweepOrphans(env))` from a `scheduled` handler,
  for example hourly. It removes stored files left behind when R2 or D1 failed mid-request.
- **Account deletion**: `await deleteProfile(env, userId)`.

## HTTP routes

All require an account. Errors are `{ "error": { "code", "message", … } }`; `message` is safe to show.

| Method and path | Body | Answer |
| --- | --- | --- |
| `GET /api/profile` | | `{ profile }`, own, created empty on first read |
| `PUT /api/profile` | `{ name, bio, interests, version }` | `{ profile }`; `409 version_conflict` with `error.profile` when `version` is stale |
| `GET /api/profile/user/:userId` | | `{ profile }` read-only, no `version`; 404 when missing or `canView` refuses |
| `PUT /api/profile/media/:kind/:slot` | raw file bytes; voice answers add `?prompt=<id>` | `201 { media }`; replaces what the slot held |
| `DELETE /api/profile/media/:kind/:slot` | | `{ deleted: { kind, slot } }`; 404 when already empty |
| `GET`/`HEAD /api/profile/file/:mediaId` | | the bytes; supports `Range` and `If-None-Match` |

`kind` is `photo` (slots 0-5), `video` (0-1) or `audio` (0-1). A media address has no account id in it:
a slot is always the caller's own.

```ts
profile = { userId, name, bio, interests: string[], media: Media[], updatedAt, isOwner, version? }
Media   = { id, kind, slot, contentType, bytes, durationMs | null, promptId | null, createdAt, url }
```

Error codes (`ERROR` in `src/profile/shared/errors.js`): `unauthenticated` 401, `not_found` 404,
`method_not_allowed` 405, `invalid_input` / `invalid_slot` / `invalid_prompt` / `empty_body` 400,
`version_conflict` 409, `too_large` 413, `unsupported_type` 415, `malformed_media` / `too_long` /
`too_short` 422, `rate_limited` 429 (with `Retry-After`), `storage_failed` 502.

## What the server enforces

- **Ownership**: every write is keyed by the authenticated id.
- **Quotas**: slot ranges are CHECK and UNIQUE constraints in D1, so simultaneous uploads cannot exceed
  6 / 2 / 2. Replacing a slot is one D1 transaction with exactly one winner; losers' files are deleted.
- **Type**: decided from the bytes. JPEG, PNG or WebP for photos; MP4 or MOV for videos; WAV for voice.
  The upload's `Content-Type` header is ignored. SVG, HTML and everything else is refused.
- **Size**: 8 MB photo, 32 MB video, about 0.96 MB voice, enforced while reading the body.
- **Duration**: voice answers must be 16 kHz mono 16-bit PCM WAV whose sample chunk runs to the end of the
  file, so length is a function of byte count (1 to 30 s). Videos are measured from the MP4 index as
  the longest of the movie, track and media headers and each track's sample table (at most 30 s).
  Fragmented MP4 is refused.
- **Rate**: 60 uploads per account per hour, counted in D1 before the body is read.
- **Serving**: `Cache-Control: private, max-age=86400, immutable` (a replaced file gets a new id and
  URL), `nosniff`, and a sandboxing CSP.
- **Text saves** carry the `version` they edited; of two simultaneous saves one gets `409`.

## Shell (`src/App.svelte`)

```svelte
<script>
  import Profile from './Profile.svelte';
  import { createProfileClient } from './profile/client.js';

  // Signed in. Pass your own fetch when the session is a header rather than a same-origin cookie.
  const client = createProfileClient({ fetch: authorizedFetch, baseUrl: API_ORIGIN + '/api/profile' });
  // Demo mode: nothing leaves the device.
  const demoClient = createProfileClient({ mode: 'demo', seeds });
</script>

<Profile {client} onback={close} />                  <!-- own profile, editable -->
<Profile {client} userId={person.id} onback={close} /> <!-- someone else, read-only -->
```

| Prop | Meaning |
| --- | --- |
| `client` | Required. Create it once, not per render. |
| `userId` | Whose profile. Omit or `null` for the signed-in person's own. |
| `onback` | Optional. Shows a back button and is called when it is pressed. |
| `onchange(profile)` | Optional. Called after each saved change to the own profile. |

The component fills its parent (`h-full`) and scrolls only its own body, so give it a sized container.
It uses existing tokens from `src/styles/theme.css` and adds none.

`createProfileClient` options: `mode` (`'remote'` default, or `'demo'`), `fetch`, `baseUrl`,
`mediaAccess` (`'direct'`: `<img>`/`<video>` load the file URL themselves, the default without a custom
`fetch`; `'blob'`: files are fetched through `fetch`, the default with one, needed when the session is
an `Authorization` header). Demo adds `seeds: [{ userId, name, bio?, interests? }]` for simulated
people (map `src/lib/profiles.json` as `{ userId: id, name, bio, interests: tags }`), `userId`, and
`storage`.

Demo media lives in its own IndexedDB database, `midnight-demo-profile`, under the Web Lock of the
same name. It is never uploaded and the remote client never reads it. `client.reset()` wipes it.

Native shells: recording needs `NSMicrophoneUsageDescription` in the iOS `Info.plist`, and the
`RECORD_AUDIO` and `MODIFY_AUDIO_SETTINGS` permissions on Android.

## Callers and discovery (server side)

```js
import { getProfileSummaries, readProfile, SLOT_COUNTS, PROMPTS } from '../profile/index.js';

const cards = await getProfileSummaries(env, userIds);        // at most 50 ids per call
// [{ userId, name, bio, interests, photo: Media | null, photoCount, videoCount, audioCount, isComplete, updatedAt }]
const full = await readProfile(env, userId, { isOwner: false }); // or null
```

These two do no access checks: call them only for ids the viewer is allowed to see. `isComplete` is
"has a name and at least one photo". `photo.url` goes through the access-checked file route, so the
viewer must also pass `canView` for the image to load.

## Limits

- `user_id` has no foreign key to an accounts table; none existed when this was written.
- Videos are buffered in Worker memory to be checked (32 MB ceiling). Many phone clips at 1080p exceed
  it; there is no client-side video compression.
- Voice answers are uncompressed WAV, up to about 0.96 MB each.
- Video duration is read from the file's own index. It is cross-checked against the sample tables, but
  the Worker does not decode frames.
- Photos are re-encoded in the browser, which removes EXIF; a photo uploaded straight to the API keeps
  its metadata. There is no content moderation.
- No photo reordering: the first occupied photo slot is the main photo.
- `.mov` files are served as `video/mp4`; HEVC clips play only where the browser decodes HEVC.
- The rate limit covers uploads only, not text saves or reads.

## Tests

`npx vitest run api/profile src/profile`. The D1 double is real SQLite running the migration above
(needs Node 22.5+ for `node:sqlite`); R2 is in memory.
