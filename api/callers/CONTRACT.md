# Live Callers integration contract

Live Callers is self-contained. Nothing in the shared shell or Worker configuration has been edited;
the three edits below switch it on.

## 1. Worker (`api/wrangler.jsonc`)

Add a second Durable Object next to `LOBBY`, in the top-level block and again under `env.preview`
(bindings are not inherited by environments), and append a migration. Never edit the existing `v1` tag.

```jsonc
"durable_objects": {
  "bindings": [
    { "name": "LOBBY", "class_name": "Lobby" },
    { "name": "CALLERS", "class_name": "CallersRoom" }
  ]
},
"migrations": [
  { "tag": "v1", "new_sqlite_classes": ["Lobby"] },
  { "tag": "<next unused tag>", "new_sqlite_classes": ["CallersRoom"] }
]
```

## 2. Worker entry (`api/src/index.js`)

```js
import { ROUTE_CALLERS, handleCallers } from '../callers/index.js';
export { CallersRoom } from '../callers/index.js';

// in fetch(), before the 404:
if (url.pathname === ROUTE_CALLERS) return handleCallers(request, env);
```

`handleCallers` does its own WebSocket-upgrade and Origin checks (same allow-list as `/api/live`) and
answers 503 while the `CALLERS` binding is missing. `/api/*` already runs the Worker first and the Vite
dev proxy already forwards `/api` with WebSockets, so no other routing is needed.

## 3. Shell (`src/App.svelte` or wherever screens are chosen)

```svelte
<Callers demo={app.demo} onMatched={({ person, session }) => startChat(person, session)} />
<!-- later -->
<Chat {person} {session} demo={app.demo} onLeave={...} />
```

- Props: `demo` (boolean, default false) and `onMatched({ person, session })`.
- `person` is `{ name, city, topic }`; `city` is Cloudflare's approximate city, `''` when unknown.
- `session` is the `src/live.js` session: `send(type, payload)`, `subscribe(cb)` with `{ type, payload }`
  (returns an unsubscribe function, holds events until the first subscriber), `close()`, `initiator`.
  The inviter is the initiator. The session ends with one `{ type: 'peer-left', payload: null }`.
- `onMatched` fires only after both people said yes. Callers never touches the microphone; voice stays
  behind Chat's own opt-in.
- The session outlives the component: unmount Callers when Chat opens. Unmounting without a match leaves
  the list and ends any invitation. If Callers stays mounted during the call it shows an "in a call" cover.
- In the demo `session` is an inert stub and no connection is ever opened; pass `demo` on to Chat.
- Callers fills its parent (`h-full`), scrolls only its list, and reads the visitor's name once from the
  shell's `mn_profile`. Its own drafts are stored under `mn_callers` and `mn_callers_demo`.

## Wire protocol (`wss://<origin>/api/callers`, JSON text frames)

Keepalive is the literal text `ping` every 15 s, answered `pong` at the edge. A socket silent for 45 s is
unlisted and closed.

| Client sends | Meaning |
| --- | --- |
| `{t:'available', name, topic}` | List me. Name up to 24 characters, topic up to 80, both required. |
| `{t:'unavailable'}` | Unlist me; people waiting on me are told I left. |
| `{t:'invite', to, name}` | Invite one listed caller. One waiting invitation per person. |
| `{t:'cancel'}` | Withdraw my invitation. |
| `{t:'respond', invite, accept}` | Answer an invitation addressed to me. |
| `{t:'msg', type, payload}` | Relay to the other side of my call. Dropped outside a call. |
| `{t:'hangup'}` | End my call (or leave the room). |

| Server sends | Meaning |
| --- | --- |
| `{t:'welcome', id, now, callers}` | My id and the current list. |
| `{t:'callers', now, callers}` | The list changed. Entries are `{id, name, topic, city, since}`. |
| `{t:'me', name, topic, available}` | My listing changed. |
| `{t:'invited', now, invite:{id, from, expiresAt}}` | Someone invited me. |
| `{t:'invite-gone', id, reason}` | An invitation to me ended. |
| `{t:'outgoing', invite:{id, to, status, expiresAt?}}` | My invitation: `pending`, `declined`, `cancelled`, `expired`, `busy`, `left`. |
| `{t:'match', person, initiator}` | Both said yes. From here the socket only carries `msg` and `left`. |
| `{t:'msg', type, payload}` | Relayed from the other side. |
| `{t:'left'}` | The other side is gone; the socket closes. |
| `{t:'error', code}` | `name-required`, `topic-required`, `in-call`, `self`, `unavailable`, `busy`, `invite-pending`, `cooldown`, `gone`. |

Limits: invitations lapse after 30 s; a declined inviter waits 60 s before inviting the same person;
5 waiting invitations per person; 50 listed callers; 64 KB per frame; 60-frame burst, 10 per second
sustained. A frame that is malformed, too large or over the rate closes the socket.

## Tests

- `npx vitest run api/callers src/callers` covers the room rules and the demo with in-memory clients.
- With the Worker running: `CALLERS_ORIGIN=http://127.0.0.1:8787 npx vitest run api/callers/callers.e2e.test.js`
  drives `src/callers/live.js` clients through invite, accept, relay, hang up and cleanup.
