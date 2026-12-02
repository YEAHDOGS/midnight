// Unit tests for the wall backend. The Durable Object's SQLite API is stood in for by node:sqlite and
// its WebSockets by plain objects; api/wall/wall.e2e.test.js covers the real runtime.
import { DatabaseSync } from 'node:sqlite';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { handleWallRequest } from './handler.js';
import { EVENT, KEY_HEADER, WallRoom } from './room.js';
import { WALL_ERROR, WALL_NAME_MAX, WALL_TEXT_MAX, checkWallPost, cleanWallText } from '../../src/wall/rules.js';
import { DUPLICATE_WINDOW_MS, PAGE_DEFAULT, POSTS_PER_HOUR_MAX, POST_COOLDOWN_MS, REPORTS_TO_HIDE, WallStore } from './store.js';

const START = Date.UTC(2026, 11, 2);
const ORIGIN = 'https://midnight.dogs.red';
const POSTS_URL = ORIGIN + '/api/wall/posts';
const ZERO_WIDTH_SPACE = String.fromCharCode(0x200b);
const COMBINING_ACUTE = String.fromCharCode(0x301);

/** `ctx.storage.sql` of a Durable Object, backed by an in-memory node:sqlite database. */
function fakeSql() {
  const database = new DatabaseSync(':memory:');
  // Like the real cursor, the statement runs when exec is called, not when rows are read
  return {
    exec(query, ...bindings) {
      const rows = database.prepare(query).all(...bindings);
      return { toArray: () => rows };
    },
  };
}

/** A reader's socket that records what the room sends. */
const fakeSocket = () => ({ sent: [], closed: null, send(message) { this.sent.push(JSON.parse(message)); }, close(code) { this.closed = code; } });

/** Durable Object state with hibernatable-socket bookkeeping. */
function fakeCtx() {
  const sockets = [];
  return {
    storage: { sql: fakeSql() },
    setWebSocketAutoResponse() {},
    acceptWebSocket: (socket, tags) => sockets.push({ socket, tags }),
    getWebSockets: (tag) => sockets.filter((entry) => !tag || entry.tags.includes(tag)).map((entry) => entry.socket),
  };
}

let serial = 0;
/** @param {string} text @param {object} [extra] */
const draft = (text, extra = {}) => ({ id: crypto.randomUUID(), name: 'Tester', mood: 'awake', text, ...extra });
/** A different sentence each call, far apart in time, to stay clear of the cooldown and duplicate rules. */
const fill = (store, key, count, from = START) => {
  for (let i = 0; i < count; i++) store.add(draft(`note number ${serial++}`), key + i, from + i);
};

describe('rules', () => {
  it('cleans invisible characters, stacked accents and whitespace', () => {
    expect(cleanWallText(`  hi${ZERO_WIDTH_SPACE}\tthere \r\n\n\n\n  you  `, true)).toBe('hi there\n\nyou');
    expect(cleanWallText('e' + COMBINING_ACUTE.repeat(9), true)).toHaveLength(3);
    expect(cleanWallText('two\nlines', false)).toBe('two lines');
  });

  it('accepts an ordinary post and falls back to a default name', () => {
    expect(checkWallPost({ text: ' Anyone else awake? ', mood: 'ask', name: '' })).toEqual({
      ok: true,
      post: { name: 'Night owl', mood: 'ask', text: 'Anyone else awake?' },
    });
    expect(checkWallPost({ text: 'ok then', name: 'n'.repeat(80) }).post.name).toHaveLength(WALL_NAME_MAX);
  });

  it.each([
    ['x', WALL_ERROR.TEXT_SHORT],
    ['y'.repeat(WALL_TEXT_MAX + 1), WALL_ERROR.TEXT_LONG],
    ['a\nb\nc\nd\ne\nf\ng', WALL_ERROR.TEXT_LONG],
    ['see https://example.test/win', WALL_ERROR.LINK],
    ['find me at spam-site.com tonight', WALL_ERROR.LINK],
    ['text me 555 010 4477 now', WALL_ERROR.CONTACT],
    ['mail someone@example.test', WALL_ERROR.CONTACT],
    ['aaaaaaaaaaaaaaaaaaaaaaaa', WALL_ERROR.FLOOD],
  ])('rejects %j as %s', (text, code) => {
    expect(checkWallPost({ text })).toEqual({ ok: false, code });
  });

  it('rejects an unknown mood and counts emoji as one character', () => {
    expect(checkWallPost({ text: 'hello', mood: 'rage' })).toEqual({ ok: false, code: WALL_ERROR.MOOD });
    expect(checkWallPost({ text: '🌙✨'.repeat(WALL_TEXT_MAX / 2) }).ok).toBe(true);
  });
});

describe('WallStore', () => {
  /** @type {WallStore} */
  let store;
  beforeEach(() => {
    store = new WallStore(fakeSql());
  });

  it('stores a post and lists newest first', () => {
    store.add(draft('first light'), 'a', START);
    store.add(draft('second wind'), 'b', START + 1);
    const page = store.page();
    expect(page.posts.map((post) => post.text)).toEqual(['second wind', 'first light']);
    expect(page).toMatchObject({ reset: true, hasMore: false, latestSeq: 2 });
    expect(page.posts[0]).toEqual({ id: expect.any(String), seq: 2, name: 'Tester', mood: 'awake', text: 'second wind', at: START + 1 });
  });

  it('pages backwards and returns only what a reconnecting reader missed', () => {
    fill(store, 'k', PAGE_DEFAULT + 5);
    const first = store.page();
    expect(first.posts).toHaveLength(PAGE_DEFAULT);
    expect(first.hasMore).toBe(true);
    const older = store.page({ before: first.posts.at(-1).seq });
    expect(older.posts.map((post) => post.seq)).toEqual([5, 4, 3, 2, 1]);
    expect(older.hasMore).toBe(false);

    const missed = store.page({ after: String(PAGE_DEFAULT + 2) });
    expect(missed.posts.map((post) => post.seq)).toEqual([PAGE_DEFAULT + 5, PAGE_DEFAULT + 4, PAGE_DEFAULT + 3]);
    expect(missed.reset).toBe(false);
    expect(store.page({ after: 1, limit: 10 }).reset).toBe(true);
  });

  it('bounds hostile paging input', () => {
    fill(store, 'k', 3);
    expect(store.page({ limit: '999999', after: 'x; DROP TABLE posts', before: '-4' }).posts).toHaveLength(3);
    expect(store.page({ limit: '0' }).posts).toHaveLength(1);
  });

  it('is idempotent for a retried id and refuses a stolen id', () => {
    const input = draft('did this send?');
    const created = store.add(input, 'a', START);
    expect(created).toMatchObject({ ok: true, created: true });
    expect(store.add(input, 'a', START + 1)).toEqual({ ok: true, created: false, post: created.post });
    expect(store.add(input, 'b', START + 2)).toMatchObject({ ok: false, status: 409, code: WALL_ERROR.ID_TAKEN });
    expect(store.page().posts).toHaveLength(1);
  });

  it('refuses malformed ids and invalid posts', () => {
    expect(store.add(draft('fine text', { id: 'nope' }), 'a', START)).toMatchObject({ status: 400, code: WALL_ERROR.BAD_REQUEST });
    expect(store.add(null, 'a', START)).toMatchObject({ status: 400 });
    expect(store.add(draft('www.example.test'), 'a', START)).toMatchObject({ status: 400, code: WALL_ERROR.LINK });
  });

  it('enforces the per-author cooldown with a retry hint', () => {
    store.add(draft('one thought'), 'a', START);
    expect(store.add(draft('another thought'), 'a', START + 5000)).toEqual({ ok: false, status: 429, code: WALL_ERROR.COOLDOWN, retryAfter: 10 });
    expect(store.add(draft('another thought'), 'b', START + 5000).ok).toBe(true);
    expect(store.add(draft('another thought!'), 'a', START + POST_COOLDOWN_MS).ok).toBe(true);
  });

  it('refuses the same text from the same author inside the duplicate window', () => {
    store.add(draft('Call me maybe'), 'a', START);
    expect(store.add(draft('call me MAYBE'), 'a', START + POST_COOLDOWN_MS)).toMatchObject({ status: 409, code: WALL_ERROR.DUPLICATE });
    expect(store.add(draft('call me maybe'), 'a', START + DUPLICATE_WINDOW_MS).ok).toBe(true);
  });

  it('caps posts per author per hour', () => {
    for (let i = 0; i < POSTS_PER_HOUR_MAX; i++) {
      expect(store.add(draft(`hourly ${i}`), 'a', START + i * POST_COOLDOWN_MS).ok).toBe(true);
    }
    const refused = store.add(draft('one too many'), 'a', START + POSTS_PER_HOUR_MAX * POST_COOLDOWN_MS);
    expect(refused).toMatchObject({ status: 429, code: WALL_ERROR.HOURLY });
    expect(refused.retryAfter).toBeGreaterThan(60);
  });

  it('brakes a wall-wide flood', () => {
    fill(store, 'bot', 90);
    expect(store.add(draft('late arrival'), 'human', START + 500)).toMatchObject({ status: 503, code: WALL_ERROR.BUSY });
  });

  it('hides a post after enough distinct reports and ignores repeats', () => {
    const { post } = store.add(draft('borderline'), 'a', START);
    expect(store.report(post.id, 'r1', START)).toEqual({ ok: true, hidden: false });
    expect(store.report(post.id, 'r1', START)).toEqual({ ok: true, hidden: false });
    for (let i = 2; i < REPORTS_TO_HIDE; i++) store.report(post.id, 'r' + i, START);
    expect(store.report(post.id, 'last', START)).toEqual({ ok: true, hidden: true });
    expect(store.page().posts).toHaveLength(0);
    expect(store.page().latestSeq).toBe(1);
    expect(store.report(post.id, 'late', START)).toMatchObject({ status: 404 });
  });
});

describe('WallRoom', () => {
  /** @type {WallRoom} */
  let room;
  beforeEach(() => {
    vi.stubGlobal('WebSocketRequestResponsePair', class {});
    vi.useFakeTimers({ now: START });
    room = new WallRoom(fakeCtx());
  });

  /** @param {object} body @param {string} key */
  const post = (body, key = 'a') =>
    room.fetch(new Request(POSTS_URL, { method: 'POST', headers: { [KEY_HEADER]: key }, body: JSON.stringify(body) }));

  it('greets a reader with history and broadcasts new posts to every reader immediately', async () => {
    await post(draft('before anyone listened'));
    const [ada, bo] = [fakeSocket(), fakeSocket()];
    room.welcome(ada, 'ada', null);
    room.welcome(bo, 'bo', null);
    expect(ada.sent[0]).toMatchObject({ type: EVENT.HELLO, reset: true, latestSeq: 1, readers: 1 });
    expect(ada.sent[0].posts[0].text).toBe('before anyone listened');

    const response = await post(draft('hello, night'), 'ada-key');
    expect(response.status).toBe(201);
    const { post: saved } = await response.json();
    for (const socket of [ada, bo]) {
      expect(socket.sent.at(-1)).toEqual({ type: EVENT.POST, post: saved, readers: 2 });
    }
  });

  it('sends a reconnecting reader only what it missed', async () => {
    await post(draft('seen already'), 'a');
    await post(draft('missed while away'), 'b');
    const socket = fakeSocket();
    room.welcome(socket, 'ada', '1');
    expect(socket.sent[0]).toMatchObject({ reset: false, latestSeq: 2 });
    expect(socket.sent[0].posts.map((item) => item.text)).toEqual(['missed while away']);
  });

  it('does not broadcast a retried post twice, nor a refused one', async () => {
    const socket = fakeSocket();
    room.welcome(socket, 'ada', null);
    const input = draft('only once');
    await post(input);
    expect((await post(input)).status).toBe(200);
    const refused = await post(draft('too soon'));
    expect(refused.status).toBe(429);
    expect(refused.headers.get('Retry-After')).toBe('15');
    expect(socket.sent.filter((event) => event.type === EVENT.POST)).toHaveLength(1);
  });

  it('drops honeypot submissions silently and survives a dead socket', async () => {
    const dead = { send() { throw new Error('closed'); } };
    const alive = fakeSocket();
    room.welcome(alive, 'ada', null);
    room.ctx.acceptWebSocket(dead, ['x']);
    expect((await post(draft('buy now', { website: 'spam' }))).status).toBe(204);
    expect((await post(draft('still delivered'))).status).toBe(201);
    expect(alive.sent.at(-1)).toMatchObject({ type: EVENT.POST });
    expect(alive.sent.filter((event) => event.type === EVENT.POST)).toHaveLength(1);
  });

  it('tells readers to remove a post once it is reported away', async () => {
    const socket = fakeSocket();
    room.welcome(socket, 'ada', null);
    const { post: saved } = await (await post(draft('report me'))).json();
    for (let i = 0; i < REPORTS_TO_HIDE; i++) {
      const response = await room.fetch(new Request(`${POSTS_URL}/${saved.id}/report`, { method: 'POST', headers: { [KEY_HEADER]: 'r' + i } }));
      expect(response.status).toBe(204);
    }
    expect(socket.sent.at(-1)).toEqual({ type: EVENT.REMOVE, id: saved.id, readers: 1 });
  });

  it('closes a reader that tries to write on the socket and rejects bad JSON', async () => {
    const socket = fakeSocket();
    room.webSocketMessage(socket);
    expect(socket.closed).toBe(1008);
    const response = await room.fetch(new Request(POSTS_URL, { method: 'POST', body: '{nope' }));
    expect(response.status).toBe(400);
  });
});

describe('handleWallRequest', () => {
  /** Env whose room echoes what it was sent. */
  const env = () => {
    const calls = [];
    const room = { fetch: async (request) => (calls.push(request), Response.json({ ok: true })) };
    return { calls, WALL_ROOM: { idFromName: (name) => name, get: () => room } };
  };
  /** @param {string} origin @param {object} [init] */
  const send = (fake, origin, init = {}) =>
    handleWallRequest(new Request(POSTS_URL, { ...init, headers: { ...(origin ? { Origin: origin } : {}), ...init.headers } }), fake);

  it('ignores paths outside the wall', async () => {
    expect(await handleWallRequest(new Request(ORIGIN + '/api/health'), env())).toBeNull();
    expect(await handleWallRequest(new Request(ORIGIN + '/api/wallet'), env())).toBeNull();
  });

  it('allows the app origins and refuses other sites', async () => {
    expect((await send(env(), 'https://evil.example')).status).toBe(403);
    for (const origin of [ORIGIN, 'tauri://localhost', 'http://localhost:5173', '']) {
      expect((await send(env(), origin)).status).toBe(200);
    }
    const allowed = await send(env(), 'tauri://localhost');
    expect(allowed.headers.get('Access-Control-Allow-Origin')).toBe('tauri://localhost');
    expect(allowed.headers.get('Cache-Control')).toBe('no-store');
    expect((await send({ ...env(), WALL_ALLOWED_ORIGINS: 'https://beta.example' }, 'https://beta.example')).status).toBe(200);
  });

  it('answers preflight without reaching the room', async () => {
    const fake = env();
    const response = await send(fake, 'tauri://localhost', { method: 'OPTIONS' });
    expect(response.status).toBe(204);
    expect(response.headers.get('Access-Control-Allow-Methods')).toContain('POST');
    expect(fake.calls).toHaveLength(0);
  });

  it('forwards a stable hashed visitor key, never the address or a client-sent key', async () => {
    const fake = env();
    const headers = { 'CF-Connecting-IP': '203.0.113.7', [KEY_HEADER]: 'forged' };
    await send(fake, '', { headers });
    await send(fake, '', { headers });
    await send(fake, '', { headers: { 'CF-Connecting-IP': '203.0.113.8' } });
    const keys = fake.calls.map((request) => request.headers.get(KEY_HEADER));
    expect(keys[0]).toMatch(/^[0-9a-f]{32}$/);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[0]).not.toBe(keys[2]);
    expect(fake.calls[0].headers.get('CF-Connecting-IP')).toBeNull();
  });

  it('bounds the post body and requires JSON', async () => {
    const fake = env();
    const json = { 'Content-Type': 'application/json' };
    expect((await send(fake, ORIGIN, { method: 'POST', headers: json, body: JSON.stringify({ text: 'x'.repeat(5000) }) })).status).toBe(413);
    expect((await send(fake, ORIGIN, { method: 'POST', body: 'text=hi' })).status).toBe(415);
    expect(fake.calls).toHaveLength(0);
    expect((await send(fake, ORIGIN, { method: 'POST', headers: json, body: '{"text":"hi"}' })).status).toBe(200);
    expect(await fake.calls[0].text()).toBe('{"text":"hi"}');
  });

  it('requires a WebSocket upgrade on the live route', async () => {
    const response = await handleWallRequest(new Request(ORIGIN + '/api/wall/live'), env());
    expect(response.status).toBe(426);
  });
});
