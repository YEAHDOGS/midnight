// End-to-end check of the wall against a running Worker: two real readers on WebSockets, posts over
// HTTP. Skipped unless WALL_ORIGIN is set:
//   cd api/wall/dev && npx --yes wrangler dev --port 8799      (another terminal)
//   WALL_ORIGIN=http://127.0.0.1:8799 npx vitest run api/wall/wall.e2e.test.js
// Each run needs a fresh visitor, so every request carries its own CF-Connecting-IP (honoured locally).
import { describe, expect, it } from 'vitest';

const WALL_ORIGIN = process.env.WALL_ORIGIN;
const POSTS_URL = WALL_ORIGIN + '/api/wall/posts';
const LIVE_URL = (WALL_ORIGIN ?? '').replace(/^http/, 'ws') + '/api/wall/live';
const WAIT_MS = 3000;
const RUN = crypto.randomUUID().slice(0, 8);

let visitors = 0;
/** A visitor address no other test or run has used, so rate limits start clean. */
const visitor = () => `${RUN}-${visitors++}`;

/**
 * A wall reader that records every frame.
 * @param {number} [after] reconnect cursor
 */
async function reader(after) {
  const socket = new WebSocket(after === undefined ? LIVE_URL : `${LIVE_URL}?after=${after}`);
  /** @type {any[]} */
  const frames = [];
  /** @type {Array<{test: (frame: any) => boolean, resolve: (frame: any) => void}>} */
  const waiting = [];
  socket.onmessage = ({ data }) => {
    const frame = data === 'pong' ? { type: 'pong' } : JSON.parse(data);
    frames.push(frame);
    for (const entry of waiting.filter((item) => item.test(frame))) {
      waiting.splice(waiting.indexOf(entry), 1);
      entry.resolve(frame);
    }
  };
  /** Resolves with the first frame, past or future, that passes `test`. @param {(frame: any) => boolean} test */
  const next = (test) => {
    const seen = frames.find(test);
    if (seen) return Promise.resolve(seen);
    return new Promise((resolve, reject) => {
      waiting.push({ test, resolve });
      setTimeout(() => reject(new Error('timed out waiting for a wall frame')), WAIT_MS);
    });
  };
  const hello = await next((frame) => frame.type === 'hello');
  return { socket, frames, next, hello };
}

/** @param {string} text @param {string} address @param {object} [extra] */
const post = (text, address, extra = {}) =>
  fetch(POSTS_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': address },
    body: JSON.stringify({ id: crypto.randomUUID(), name: 'E2E', mood: 'awake', text, ...extra }),
  });

describe.skipIf(!WALL_ORIGIN)('wall, two clients', () => {
  it('delivers a post to both connected readers immediately, with history for a late joiner', async () => {
    const [ada, bo] = await Promise.all([reader(), reader()]);
    expect(bo.hello.readers).toBeGreaterThanOrEqual(2);

    const text = `hello from ada ${RUN}`;
    const sentAt = Date.now();
    const response = await post(text, visitor());
    expect(response.status).toBe(201);
    const { post: saved } = await response.json();
    const frames = await Promise.all([ada, bo].map((client) => client.next((frame) => frame.post?.id === saved.id)));
    expect(frames[0]).toMatchObject({ type: 'post', post: { text, name: 'E2E', mood: 'awake', seq: saved.seq } });
    expect(frames[1].post).toEqual(saved);
    expect(Date.now() - sentAt).toBeLessThan(WAIT_MS);

    const late = await reader();
    expect(late.hello.posts[0]).toEqual(saved);
    expect(late.hello.reset).toBe(true);
    for (const client of [ada, bo, late]) client.socket.close();
  });

  it('catches a reconnecting reader up without duplicates, newest first', async () => {
    const first = await reader();
    const cursor = first.hello.latestSeq;
    first.socket.close();

    const missed = [`missed one ${RUN}`, `missed two ${RUN}`];
    for (const text of missed) expect((await post(text, visitor())).status).toBe(201);

    const back = await reader(cursor);
    expect(back.hello.reset).toBe(false);
    expect(back.hello.posts.map((item) => item.text)).toEqual([...missed].reverse());
    expect(back.hello.posts.every((item) => item.seq > cursor)).toBe(true);

    const page = await (await fetch(POSTS_URL)).json();
    const ids = page.posts.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(page.posts.map((item) => item.seq)).toEqual([...page.posts.map((item) => item.seq)].sort((a, b) => b - a));
    back.socket.close();
  });

  it('applies input limits and abuse controls on the real route', async () => {
    const address = visitor();
    const input = { id: crypto.randomUUID() };
    const text = `retry safe ${RUN}`;
    expect((await post(text, address, input)).status).toBe(201);
    expect((await post(text, address, input)).status).toBe(200);

    const tooSoon = await post(`second thought ${RUN}`, address);
    expect(tooSoon.status).toBe(429);
    expect((await tooSoon.json()).error.code).toBe('cooldown');
    expect(Number(tooSoon.headers.get('Retry-After'))).toBeGreaterThan(0);

    expect((await post('x'.repeat(281), visitor())).status).toBe(400);
    expect((await post('visit www.example.test', visitor())).status).toBe(400);
    expect((await post('y'.repeat(5000), visitor())).status).toBe(413);

    const foreign = await fetch(POSTS_URL, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://evil.example' }, body: '{}' });
    expect(foreign.status).toBe(403);
  });

  it('keeps readers read-only and answers keepalive pings', async () => {
    const client = await reader();
    client.socket.send('ping');
    await client.next((frame) => frame.type === 'pong');

    const closed = new Promise((resolve) => (client.socket.onclose = (event) => resolve(event.code)));
    client.socket.send(JSON.stringify({ type: 'post', text: 'sneaky' }));
    expect(await closed).toBe(1008);
  });

  it('removes a post for everyone after three distinct reports', async () => {
    const client = await reader();
    const { post: saved } = await (await post(`report target ${RUN}`, visitor())).json();
    await client.next((frame) => frame.post?.id === saved.id);
    for (let i = 0; i < 3; i++) {
      const response = await fetch(`${POSTS_URL}/${saved.id}/report`, { method: 'POST', headers: { 'CF-Connecting-IP': visitor() } });
      expect(response.status).toBe(204);
    }
    expect(await client.next((frame) => frame.type === 'remove')).toMatchObject({ id: saved.id });
    const page = await (await fetch(POSTS_URL)).json();
    expect(page.posts.some((item) => item.id === saved.id)).toBe(false);
    client.socket.close();
  });
});
