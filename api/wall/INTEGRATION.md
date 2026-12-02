# The Wall: integration

The wall is self-contained. Nothing shared was edited: wiring it in takes the three steps below.

## 1. Frontend

```svelte
<script>
  import Wall from './Wall.svelte';
</script>

<div class="h-full min-h-0"><Wall demo={app.demo} /></div>
```

- `demo` (boolean, default `false`): `true` simulates the feed and never touches the network.
  Switching it at runtime builds a fresh wall, so live and demo never share state.
- `apiBase` (string, optional): API origin override. By default the wall uses the page's own origin on the
  web, `VITE_LIVE_ORIGIN` when set, and `https://midnight.dogs.red` inside the Tauri shells (same rule as `src/live.js`).
- The component fills its parent, so the parent needs a definite height (`h-full min-h-0` in a flex or grid cell).
  Only its post list scrolls. It renders its own `<h2>` title; it has no page chrome.
- It uses only existing theme tokens and variants (`rail:`, `short:`, `tallscreen:`, `tv:`, `ultrawide:`),
  so there is nothing to add to `src/styles/theme.css` or `src/app.css`.
- Where the backend is not deployed (the demo-only site), pass `demo`. Live mode there shows
  "The wall is out of reach" and keeps retrying.

Local storage keys: `midnight.wall.live.draft`, `midnight.wall.live.mine`, `midnight.wall.demo.draft`,
`midnight.wall.demo.mine`, `midnight.wall.demo.posts`.

## 2. Worker entry (`api/src/index.js`)

```js
import { handleWallRequest } from '../wall/index.js';

export { WallRoom } from '../wall/index.js';

// first lines of fetch(request, env):
const wall = await handleWallRequest(request, env);
if (wall) return wall;
```

`handleWallRequest` returns `null` for any path outside `/api/wall`, and does its own origin check, CORS,
body limit and visitor hashing, so it can run before the existing routes.

## 3. Wrangler config (`api/wrangler.jsonc`)

```jsonc
"durable_objects": {
  "bindings": [
    { "name": "LOBBY", "class_name": "Lobby" },
    { "name": "WALL_ROOM", "class_name": "WallRoom" }
  ]
},
// A new tag: append, never edit a tag that has been deployed
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["Lobby"] },
  { "tag": "v2", "new_sqlite_classes": ["WallRoom"] }
],
```

Durable Object bindings are not inherited by environments: repeat the `WALL_ROOM` binding under `env.preview`.

Optional settings:

- `WALL_SALT` (secret, recommended in production): salt for the daily visitor hash.
  `npx wrangler secret put WALL_SALT`. Without it a fixed development salt is used.
- `WALL_ALLOWED_ORIGINS` (var): comma-separated extra origins. The production origin, the Tauri WebView
  origins, the Worker's own host and localhost are already allowed.

No D1 database, migration file or new dependency is involved. Posts live in the Durable Object's own SQLite
storage (free plan), whose schema is created by `api/wall/store.js`.

The dev server already proxies `/api` with WebSockets to `127.0.0.1:8787`, so `npm run cloudflare:dev`
plus `npm run dev` gives a working live wall once steps 2 and 3 are in.

## HTTP and WebSocket contract

| Route | Purpose |
| --- | --- |
| `GET /api/wall/live?after=<seq>` (WebSocket) | First frame `hello`: `{ type, posts, reset, hasMore, latestSeq, readers }`. Without `after`, the newest 40 posts; with it, only newer ones. Then `{ type: 'post', post, readers }` for every new post and `{ type: 'remove', id, readers }` when a post is reported away. Text `ping` is answered `pong` at the edge. Any other client frame closes the socket (1008). |
| `GET /api/wall/posts?limit=&before=&after=` | `{ posts, reset, hasMore, latestSeq }`, newest first, at most 100. Used for older pages and as the polling fallback. |
| `POST /api/wall/posts` | Body `{ id, name, mood, text }`, `id` a client-made UUID. `201 { post }`; `200 { post }` when the same author retries the same id. |
| `POST /api/wall/posts/<id>/report` | `204`. Three distinct reporters hide the post for everyone. |

A post is `{ id, seq, name, mood, text, at }`. Errors are `{ error: { code, retryAfter? } }` with the codes
in `src/wall/rules.js` (`WALL_ERROR`); `429` and `503` also carry `Retry-After`.

Limits: 2 to 280 characters and 6 lines per post, 24-character alias, five moods, 2 KB body, no links,
no emails or phone numbers, no invisible characters or character floods. One post per 15 s and 20 per hour per
visitor, no repeated text within 10 minutes, 90 posts per minute wall-wide, 10 reports per hour per visitor,
6 sockets per visitor, 5000 readers, newest 5000 posts kept. A hidden `website` form field is a bot trap.

## Running and testing the wall on its own

```sh
npx vitest run api/wall                       # unit tests, no server needed

cd api/wall/dev && npx --yes wrangler dev --port 8931     # standalone Worker with only the wall
WALL_ORIGIN=http://127.0.0.1:8931 npx vitest run api/wall # adds the two-client end-to-end tests
```

`api/wall/dev/` is a local-only Worker config for this; it is never deployed and can be deleted once the
wall is wired into the shared entry.

## Notes

- `src/wall/rules.js` is shared by the client and the Worker and lives under `src/` on purpose: the dev
  server proxies every `/api/*` request, so a browser module imported from `api/` would never load.
- Reports hide a post after three distinct visitors flag it. There is no moderator view or word filter;
  a post can be hidden by hand through the Durable Object's SQL (`UPDATE posts SET hidden = 1 WHERE id = ?`).
- A refused post (for example the 15 s cooldown hit from a second tab) is logged by the browser as a failed
  request in the console. The Post button counts the cooldown down so one tab does not run into it.
