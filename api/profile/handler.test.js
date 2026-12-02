import { beforeEach, describe, expect, it } from 'vitest';
import { handleProfileRequest } from './handler.js';
import { deleteProfile, getProfileSummaries, sweepOrphans } from './store.js';
import { AUDIO_MAX_MS, BIO_MAX_LENGTH, KIND_AUDIO, KIND_PHOTO, KIND_VIDEO, MAX_BYTES, SLOT_COUNTS, UPLOADS_PER_WINDOW, UPLOAD_WINDOW_MS } from '../../src/profile/shared/limits.js';
import { ERROR } from '../../src/profile/shared/errors.js';
import { createFakeEnv } from './testing/fakes.js';
import { HTML, JPEG, PNG, SVG, makeMp4, makeWav } from './testing/fixtures.js';

const ORIGIN = 'https://midnight.test';
const ADA = 'user-ada';
const BO = 'user-bo';
const PROMPT = 'green-flag';
const OTHER_PROMPT = 'sunday';
const START = 1_800_000_000_000;
const ORPHAN_GRACE_MS = 60 * 60 * 1000;
const RATE_LIMIT_TEST_TIMEOUT_MS = 30_000;

let env;
let clock;

beforeEach(() => {
  env = createFakeEnv();
  clock = START;
});

/**
 * @param {string|null} userId @param {string} method @param {string} path
 * @param {{body?: BodyInit, headers?: Record<string, string>, canView?: Function}} [init]
 */
function call(userId, method, path, { body, headers, canView } = {}) {
  const request = new Request(ORIGIN + path, { method, body, headers, duplex: body instanceof ReadableStream ? 'half' : undefined });
  return handleProfileRequest(request, env, { userId, canView, now: () => clock });
}

/** @param {string} userId @param {string} kind @param {number} slot @param {Uint8Array} bytes @param {string} [prompt] */
const upload = (userId, kind, slot, bytes, prompt) =>
  call(userId, 'PUT', `/api/profile/media/${kind}/${slot}${prompt ? `?prompt=${prompt}` : ''}`, { body: bytes, headers: { 'Content-Type': 'application/octet-stream' } });

/** @param {string} userId */
const ownProfile = async (userId) => (await (await call(userId, 'GET', '/api/profile')).json()).profile;

/** @param {Response} response */
const errorCode = async (response) => (await response.json()).error.code;

const storedKeys = () => [...env.PROFILE_MEDIA.objects.keys()].sort();
const count = (table) => env.DB.sqlite.prepare(`SELECT count(*) AS n FROM ${table}`).get().n;

describe('authentication and routing', () => {
  it('answers 401 to every route without an account', async () => {
    for (const [method, path] of [['GET', '/api/profile'], ['PUT', '/api/profile'], ['GET', '/api/profile/user/x'], ['PUT', '/api/profile/media/photo/0'], ['DELETE', '/api/profile/media/photo/0'], ['GET', `/api/profile/file/${'a'.repeat(32)}`]]) {
      const response = await call(null, method, path);
      expect(response.status, `${method} ${path}`).toBe(401);
    }
    expect(count('profiles')).toBe(0);
  });

  it('answers 404 and 405 for unknown routes and methods', async () => {
    expect((await call(ADA, 'GET', '/api/other')).status).toBe(404);
    expect((await call(ADA, 'GET', '/api/profile/nope')).status).toBe(404);
    expect((await call(ADA, 'GET', '/api/profile/%E0%A4%A')).status).toBe(404);
    expect((await call(ADA, 'POST', '/api/profile')).status).toBe(405);
    expect((await call(ADA, 'GET', '/api/profile/media/photo/0')).status).toBe(405);
  });
});

describe('profile text', () => {
  it('creates an empty editable profile on first read', async () => {
    const profile = await ownProfile(ADA);
    expect(profile).toMatchObject({ userId: ADA, name: '', bio: '', interests: [], media: [], isOwner: true, version: 1 });
  });

  it('saves cleaned text and bumps the version', async () => {
    await ownProfile(ADA);
    const response = await call(ADA, 'PUT', '/api/profile', { body: JSON.stringify({ name: '  Ada\n Lovelace ', bio: 'Hi\r\n\r\n\r\n\r\nthere\u0007', interests: ['Jazz', 'jazz', ' Night  walks ', ''], version: 1 }) });
    expect(response.status).toBe(200);
    const { profile } = await response.json();
    expect(profile).toMatchObject({ name: 'Ada Lovelace', bio: 'Hi\n\nthere', interests: ['Jazz', 'Night walks'], version: 2 });
    expect(await ownProfile(ADA)).toMatchObject({ name: 'Ada Lovelace', version: 2 });
  });

  it('rejects invalid text and unbounded bodies', async () => {
    const put = (body) => call(ADA, 'PUT', '/api/profile', { body: typeof body === 'string' ? body : JSON.stringify(body) });
    expect(await errorCode(await put({ name: '', version: 1 }))).toBe(ERROR.INVALID_INPUT);
    expect(await errorCode(await put({ name: 'x'.repeat(41), version: 1 }))).toBe(ERROR.INVALID_INPUT);
    expect(await errorCode(await put({ name: 'Ada', bio: 'x'.repeat(BIO_MAX_LENGTH + 1), version: 1 }))).toBe(ERROR.INVALID_INPUT);
    expect(await errorCode(await put({ name: 'Ada', interests: Array.from({ length: 11 }, (_, index) => `i${index}`), version: 1 }))).toBe(ERROR.INVALID_INPUT);
    expect(await errorCode(await put({ name: 'Ada', interests: ['x'.repeat(25)], version: 1 }))).toBe(ERROR.INVALID_INPUT);
    expect(await errorCode(await put({ name: 'Ada' }))).toBe(ERROR.INVALID_INPUT);
    expect(await errorCode(await put('{not json'))).toBe(ERROR.INVALID_INPUT);
    expect((await put(JSON.stringify({ name: 'Ada', bio: 'x'.repeat(20_000), version: 1 }))).status).toBe(413);
  });

  it('lets exactly one of two simultaneous saves win', async () => {
    await ownProfile(ADA);
    const save = (name) => call(ADA, 'PUT', '/api/profile', { body: JSON.stringify({ name, version: 1 }) });
    const responses = await Promise.all([save('Phone'), save('Laptop')]);
    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([200, 409]);
    const loser = await responses.find((response) => response.status === 409).json();
    const winner = await responses.find((response) => response.status === 200).json();
    expect(loser.error.code).toBe(ERROR.VERSION_CONFLICT);
    // The loser is handed the profile as it now stands, so it can retry against version 2
    expect(loser.error.profile).toMatchObject({ name: winner.profile.name, version: 2 });
  });
});

describe('media validation', () => {
  it('stores each kind with the type and duration the server measured', async () => {
    const photo = await (await upload(ADA, KIND_PHOTO, 0, PNG)).json();
    const video = await (await upload(ADA, KIND_VIDEO, 1, makeMp4(12))).json();
    const audio = await (await upload(ADA, KIND_AUDIO, 0, makeWav(7), PROMPT)).json();
    expect(photo.media).toMatchObject({ kind: 'photo', slot: 0, contentType: 'image/png', durationMs: null, promptId: null, bytes: PNG.length });
    expect(video.media).toMatchObject({ kind: 'video', slot: 1, contentType: 'video/mp4', durationMs: 12_000 });
    expect(audio.media).toMatchObject({ kind: 'audio', slot: 0, contentType: 'audio/wav', durationMs: 7000, promptId: PROMPT });
    expect(photo.media.url).toBe(`/api/profile/file/${photo.media.id}`);
    expect((await ownProfile(ADA)).media.map((item) => item.id)).toEqual([audio.media.id, photo.media.id, video.media.id]);
  });

  it('ignores the declared Content-Type and reads the bytes', async () => {
    const disguised = await call(ADA, 'PUT', '/api/profile/media/photo/0', { body: HTML, headers: { 'Content-Type': 'image/jpeg' } });
    expect(await errorCode(disguised)).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(await errorCode(await upload(ADA, KIND_PHOTO, 0, SVG))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(await errorCode(await upload(ADA, KIND_VIDEO, 0, JPEG))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 0, makeMp4(5), PROMPT))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(await errorCode(await upload(ADA, KIND_PHOTO, 0, new Uint8Array(0)))).toBe(ERROR.EMPTY_BODY);
    expect(storedKeys()).toEqual([]);
    expect(count('profile_media')).toBe(0);
  });

  it('enforces the 30 second ceiling on voice answers from the file itself', async () => {
    expect((await upload(ADA, KIND_AUDIO, 0, makeWav(AUDIO_MAX_MS / 1000), PROMPT)).status).toBe(201);
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 1, makeWav(30.001), PROMPT))).toBe(ERROR.TOO_LONG);
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 1, makeWav(40, { declaredDataBytes: 5 * 32_000 }), PROMPT))).toBe(ERROR.TOO_LARGE);
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 1, makeWav(20, { declaredDataBytes: 5 * 32_000 }), PROMPT))).toBe(ERROR.MALFORMED_MEDIA);
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 1, makeWav(0.2), PROMPT))).toBe(ERROR.TOO_SHORT);
    expect(await errorCode(await upload(ADA, KIND_VIDEO, 0, makeMp4(90, { claimedSeconds: 3 })))).toBe(ERROR.TOO_LONG);
    expect(await errorCode(await upload(ADA, KIND_VIDEO, 0, makeMp4(5, { fragmented: true })))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(storedKeys()).toHaveLength(1);
  });

  it('requires a listed question for every voice answer', async () => {
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 0, makeWav(3)))).toBe(ERROR.INVALID_PROMPT);
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 0, makeWav(3), 'made-up'))).toBe(ERROR.INVALID_PROMPT);
    expect(count('profile_media')).toBe(0);
  });

  it('refuses oversized uploads by header and by actual length', async () => {
    const declared = await call(ADA, 'PUT', '/api/profile/media/photo/0', { body: JPEG, headers: { 'Content-Length': String(MAX_BYTES[KIND_PHOTO] + 1) } });
    expect(declared.status).toBe(413);
    // A streamed body with no Content-Length is cut off as soon as it passes the limit
    let sent = 0;
    const chunk = new Uint8Array(1024 * 1024);
    chunk.set(JPEG);
    const endless = new ReadableStream({
      pull(controller) {
        sent += chunk.length;
        controller.enqueue(chunk);
      },
    });
    const streamed = await call(ADA, 'PUT', '/api/profile/media/photo/0', { body: endless });
    expect(streamed.status).toBe(413);
    expect(sent).toBeLessThan(MAX_BYTES[KIND_PHOTO] + 4 * chunk.length);
    expect(storedKeys()).toEqual([]);
  });
});

describe('quotas', () => {
  it('holds exactly 6 photos, 2 videos and 2 voice answers', async () => {
    for (let slot = 0; slot < SLOT_COUNTS[KIND_PHOTO]; slot += 1) expect((await upload(ADA, KIND_PHOTO, slot, JPEG)).status).toBe(201);
    for (let slot = 0; slot < SLOT_COUNTS[KIND_VIDEO]; slot += 1) expect((await upload(ADA, KIND_VIDEO, slot, makeMp4(3))).status).toBe(201);
    for (let slot = 0; slot < SLOT_COUNTS[KIND_AUDIO]; slot += 1) expect((await upload(ADA, KIND_AUDIO, slot, makeWav(3), PROMPT)).status).toBe(201);
    expect(await errorCode(await upload(ADA, KIND_PHOTO, 6, JPEG))).toBe(ERROR.INVALID_SLOT);
    expect(await errorCode(await upload(ADA, KIND_VIDEO, 2, makeMp4(3)))).toBe(ERROR.INVALID_SLOT);
    expect(await errorCode(await upload(ADA, KIND_AUDIO, 2, makeWav(3), PROMPT))).toBe(ERROR.INVALID_SLOT);
    for (const slot of ['-1', '1.5', '01', 'x', '1e0']) expect((await upload(ADA, KIND_PHOTO, slot, JPEG)).status, slot).toBeGreaterThanOrEqual(400);
    expect((await upload(ADA, 'gif', 0, JPEG)).status).toBe(404);
    expect(count('profile_media')).toBe(10);
    expect(storedKeys()).toHaveLength(10);
  });

  it('is enforced by the database even if the handler is bypassed', async () => {
    await ownProfile(ADA);
    const insert = (kind, slot, duration, prompt) => env.DB.sqlite
      .prepare('INSERT INTO profile_media (id, user_id, kind, slot, r2_key, content_type, bytes, duration_ms, prompt_id, created_at) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, 0)')
      .run(crypto.randomUUID(), ADA, kind, slot, crypto.randomUUID(), 'x/y', duration, prompt);
    expect(() => insert('photo', 6, null, null)).toThrow(/CHECK/);
    expect(() => insert('video', 2, 1000, null)).toThrow(/CHECK/);
    expect(() => insert('audio', 2, 1000, PROMPT)).toThrow(/CHECK/);
    expect(() => insert('audio', 0, AUDIO_MAX_MS + 1, PROMPT)).toThrow(/CHECK/);
    expect(() => insert('audio', 0, 1000, null)).toThrow(/CHECK/);
    insert('photo', 0, null, null);
    expect(() => insert('photo', 0, null, null)).toThrow(/UNIQUE/);
  });

  it('never exceeds a quota under simultaneous uploads to every slot', async () => {
    const attempts = [];
    for (let round = 0; round < 3; round += 1) {
      for (let slot = 0; slot < SLOT_COUNTS[KIND_PHOTO] + 2; slot += 1) attempts.push(upload(ADA, KIND_PHOTO, slot, JPEG));
      for (let slot = 0; slot < SLOT_COUNTS[KIND_AUDIO] + 2; slot += 1) attempts.push(upload(ADA, KIND_AUDIO, slot, makeWav(2), PROMPT));
    }
    const statuses = (await Promise.all(attempts)).map((response) => response.status);
    expect(statuses.filter((status) => status === 201)).toHaveLength(3 * (SLOT_COUNTS[KIND_PHOTO] + SLOT_COUNTS[KIND_AUDIO]));
    const media = (await ownProfile(ADA)).media;
    expect(media.filter((item) => item.kind === KIND_PHOTO)).toHaveLength(SLOT_COUNTS[KIND_PHOTO]);
    expect(media.filter((item) => item.kind === KIND_AUDIO)).toHaveLength(SLOT_COUNTS[KIND_AUDIO]);
    // Every losing upload's file is gone: stored objects match the index exactly
    expect(storedKeys()).toHaveLength(SLOT_COUNTS[KIND_PHOTO] + SLOT_COUNTS[KIND_AUDIO]);
    expect(count('profile_media_orphans')).toBe(0);
  });

  it('rate limits uploads per account and recovers after the window', async () => {
    for (let attempt = 0; attempt < UPLOADS_PER_WINDOW; attempt += 1) expect((await upload(ADA, KIND_PHOTO, 0, JPEG)).status).toBe(201);
    const limited = await upload(ADA, KIND_PHOTO, 0, JPEG);
    expect(limited.status).toBe(429);
    expect(Number(limited.headers.get('Retry-After'))).toBe(UPLOAD_WINDOW_MS / 1000);
    expect((await upload(BO, KIND_PHOTO, 0, JPEG)).status).toBe(201);
    clock += UPLOAD_WINDOW_MS;
    expect((await upload(ADA, KIND_PHOTO, 0, JPEG)).status).toBe(201);
  }, RATE_LIMIT_TEST_TIMEOUT_MS);
});

describe('replace and delete', () => {
  it('replaces a slot with a new id and removes the old file', async () => {
    const first = (await (await upload(ADA, KIND_AUDIO, 0, makeWav(3), PROMPT)).json()).media;
    const [firstKey] = storedKeys();
    const second = (await (await upload(ADA, KIND_AUDIO, 0, makeWav(9), OTHER_PROMPT)).json()).media;
    expect(second.id).not.toBe(first.id);
    expect(storedKeys()).toHaveLength(1);
    expect(storedKeys()[0]).not.toBe(firstKey);
    expect((await ownProfile(ADA)).media).toEqual([expect.objectContaining({ id: second.id, promptId: OTHER_PROMPT, durationMs: 9000 })]);
    expect((await call(ADA, 'GET', first.url)).status).toBe(404);
  });

  it('leaves one winner when the same slot is replaced simultaneously', async () => {
    const responses = await Promise.all(Array.from({ length: 8 }, (_, index) => upload(ADA, KIND_VIDEO, 0, makeMp4(index + 1))));
    expect(responses.every((response) => response.status === 201)).toBe(true);
    const media = (await ownProfile(ADA)).media;
    expect(media).toHaveLength(1);
    expect(storedKeys()).toEqual([`profile/${ADA}/video/${media[0].id}`]);
    const served = await call(ADA, 'GET', media[0].url);
    expect((await served.arrayBuffer()).byteLength).toBe(media[0].bytes);
  });

  it('deletes a slot, its file, and reports an empty slot as 404', async () => {
    await upload(ADA, KIND_PHOTO, 2, JPEG);
    const removed = await call(ADA, 'DELETE', '/api/profile/media/photo/2');
    expect(await removed.json()).toEqual({ deleted: { kind: 'photo', slot: 2 } });
    expect(storedKeys()).toEqual([]);
    expect((await ownProfile(ADA)).media).toEqual([]);
    expect((await call(ADA, 'DELETE', '/api/profile/media/photo/2')).status).toBe(404);
  });

  it('survives simultaneous delete and replace of one slot without stranding files', async () => {
    await upload(ADA, KIND_PHOTO, 0, JPEG);
    await Promise.all([call(ADA, 'DELETE', '/api/profile/media/photo/0'), upload(ADA, KIND_PHOTO, 0, PNG), call(ADA, 'DELETE', '/api/profile/media/photo/0'), upload(ADA, KIND_PHOTO, 0, JPEG)]);
    expect(storedKeys()).toHaveLength(count('profile_media'));
    expect(count('profile_media_orphans')).toBe(0);
  });
});

describe('ownership and access', () => {
  it('keeps each account inside its own slots', async () => {
    const adaPhoto = (await (await upload(ADA, KIND_PHOTO, 0, JPEG)).json()).media;
    await call(ADA, 'PUT', '/api/profile', { body: JSON.stringify({ name: 'Ada', version: 1 }) });

    // Bo addresses "photo 0": it can only ever be Bo's own
    expect((await call(BO, 'DELETE', '/api/profile/media/photo/0')).status).toBe(404);
    const boPhoto = (await (await upload(BO, KIND_PHOTO, 0, PNG)).json()).media;
    await call(BO, 'PUT', '/api/profile', { body: JSON.stringify({ name: 'Bo', version: 1 }) });
    await call(BO, 'DELETE', '/api/profile/media/photo/0');

    const ada = await ownProfile(ADA);
    expect(ada).toMatchObject({ name: 'Ada', version: 2 });
    expect(ada.media).toEqual([expect.objectContaining({ id: adaPhoto.id })]);
    expect(storedKeys()).toEqual([`profile/${ADA}/photo/${adaPhoto.id}`]);
    expect((await call(BO, 'GET', boPhoto.url)).status).toBe(404);
  });

  it('shows another profile read-only, without owner fields', async () => {
    await upload(ADA, KIND_AUDIO, 1, makeWav(4), PROMPT);
    await call(ADA, 'PUT', '/api/profile', { body: JSON.stringify({ name: 'Ada', bio: 'Night owl', interests: ['Jazz'], version: 1 }) });
    const { profile } = await (await call(BO, 'GET', `/api/profile/user/${ADA}`)).json();
    expect(profile).toMatchObject({ userId: ADA, name: 'Ada', bio: 'Night owl', interests: ['Jazz'], isOwner: false });
    expect(profile).not.toHaveProperty('version');
    expect(profile.media).toEqual([expect.objectContaining({ kind: 'audio', slot: 1, promptId: PROMPT, durationMs: 4000 })]);
    expect((await (await call(ADA, 'GET', `/api/profile/user/${ADA}`)).json()).profile).toMatchObject({ isOwner: true, version: 2 });
    expect((await call(BO, 'GET', '/api/profile/user/nobody')).status).toBe(404);
    expect((await call(BO, 'PUT', `/api/profile/user/${ADA}`, { body: '{}' })).status).toBe(405);
  });

  it('applies the host access rule to profiles and to files alike', async () => {
    const media = (await (await upload(ADA, KIND_PHOTO, 0, JPEG)).json()).media;
    const blocked = ({ viewerId }) => viewerId !== BO;
    expect((await call(BO, 'GET', `/api/profile/user/${ADA}`, { canView: blocked })).status).toBe(404);
    expect((await call(BO, 'GET', media.url, { canView: blocked })).status).toBe(404);
    expect((await call(ADA, 'GET', media.url, { canView: () => false })).status).toBe(200);
    expect((await call(null, 'GET', media.url)).status).toBe(401);
    expect((await call(BO, 'GET', media.url)).status).toBe(200);
  });
});

describe('serving stored files', () => {
  it('serves bytes privately as inert media, with ranges and revalidation', async () => {
    const wav = makeWav(2);
    wav.set([1, 2, 3, 4, 5, 6, 7, 8], 44);
    const media = (await (await upload(ADA, KIND_AUDIO, 0, wav, PROMPT)).json()).media;

    const whole = await call(BO, 'GET', media.url);
    expect(whole.status).toBe(200);
    expect(whole.headers.get('Content-Type')).toBe('audio/wav');
    expect(whole.headers.get('Cache-Control')).toContain('private');
    expect(whole.headers.get('X-Content-Type-Options')).toBe('nosniff');
    expect(whole.headers.get('Content-Security-Policy')).toContain('sandbox');
    expect(new Uint8Array(await whole.arrayBuffer())).toEqual(wav);

    const part = await call(BO, 'GET', media.url, { headers: { Range: 'bytes=44-47' } });
    expect(part.status).toBe(206);
    expect(part.headers.get('Content-Range')).toBe(`bytes 44-47/${wav.length}`);
    expect([...new Uint8Array(await part.arrayBuffer())]).toEqual([1, 2, 3, 4]);
    const tail = await call(BO, 'GET', media.url, { headers: { Range: 'bytes=-2' } });
    expect(tail.headers.get('Content-Range')).toBe(`bytes ${wav.length - 2}-${wav.length - 1}/${wav.length}`);
    expect((await call(BO, 'GET', media.url, { headers: { Range: `bytes=${wav.length}-` } })).status).toBe(416);

    expect((await call(BO, 'GET', media.url, { headers: { 'If-None-Match': whole.headers.get('ETag') } })).status).toBe(304);
    const head = await call(BO, 'HEAD', media.url);
    expect(head.headers.get('Content-Length')).toBe(String(wav.length));
    expect((await call(BO, 'GET', '/api/profile/file/not-an-id')).status).toBe(404);
    expect((await call(BO, 'GET', `/api/profile/file/${'0'.repeat(32)}`)).status).toBe(404);
  });
});

describe('persistence and cleanup', () => {
  it('keeps text and media across requests', async () => {
    await call(ADA, 'PUT', '/api/profile', { body: JSON.stringify({ name: 'Ada', bio: 'Hello', interests: ['Chess'], version: 1 }) });
    await upload(ADA, KIND_PHOTO, 3, PNG);
    await upload(ADA, KIND_VIDEO, 0, makeMp4(6));
    await upload(ADA, KIND_AUDIO, 1, makeWav(5), PROMPT);
    const profile = await ownProfile(ADA);
    expect(profile).toMatchObject({ name: 'Ada', bio: 'Hello', interests: ['Chess'], version: 2 });
    expect(profile.media.map(({ kind, slot }) => `${kind}:${slot}`)).toEqual(['audio:1', 'photo:3', 'video:0']);
    for (const media of profile.media) {
      const served = await call(ADA, 'GET', media.url);
      expect((await served.arrayBuffer()).byteLength).toBe(media.bytes);
    }
  });

  it('stores nothing when R2 rejects the upload', async () => {
    env.PROFILE_MEDIA.failPuts = true;
    const response = await upload(ADA, KIND_PHOTO, 0, JPEG);
    expect(response.status).toBe(502);
    expect(count('profile_media')).toBe(0);
    env.PROFILE_MEDIA.failPuts = false;
    expect((await upload(ADA, KIND_PHOTO, 0, JPEG)).status).toBe(201);
    expect(storedKeys()).toHaveLength(1);
  });

  it('queues files it could not remove and sweeps them later', async () => {
    await upload(ADA, KIND_PHOTO, 0, JPEG);
    env.PROFILE_MEDIA.failDeletes = true;
    expect((await upload(ADA, KIND_PHOTO, 0, PNG)).status).toBe(201);
    expect((await call(ADA, 'DELETE', '/api/profile/media/photo/0')).status).toBe(200);
    expect(storedKeys()).toHaveLength(2);
    expect(count('profile_media_orphans')).toBe(2);
    env.PROFILE_MEDIA.failDeletes = false;
    expect(await sweepOrphans(env, { now: clock })).toBe(0);
    expect(await sweepOrphans(env, { now: clock + ORPHAN_GRACE_MS })).toBe(2);
    expect(storedKeys()).toEqual([]);
    expect(count('profile_media_orphans')).toBe(0);
  });

  it('deletes a whole profile and its files without touching others', async () => {
    await upload(ADA, KIND_PHOTO, 0, JPEG);
    await upload(ADA, KIND_AUDIO, 0, makeWav(3), PROMPT);
    await upload(BO, KIND_PHOTO, 0, JPEG);
    await deleteProfile(env, ADA, clock);
    expect(storedKeys()).toHaveLength(1);
    expect(storedKeys()[0]).toContain(BO);
    expect((await call(BO, 'GET', `/api/profile/user/${ADA}`)).status).toBe(404);
    expect((await ownProfile(BO)).media).toHaveLength(1);
  });
});

describe('getProfileSummaries', () => {
  it('returns card data with the first photo and completeness', async () => {
    await call(ADA, 'PUT', '/api/profile', { body: JSON.stringify({ name: 'Ada', interests: ['Jazz'], version: 1 }) });
    await upload(ADA, KIND_PHOTO, 4, JPEG);
    const second = (await (await upload(ADA, KIND_PHOTO, 1, PNG)).json()).media;
    await upload(ADA, KIND_AUDIO, 0, makeWav(3), PROMPT);
    await ownProfile(BO);
    const summaries = await getProfileSummaries(env, [ADA, BO, 'nobody', ADA]);
    expect(summaries).toHaveLength(2);
    expect(summaries.find((item) => item.userId === ADA)).toMatchObject({ name: 'Ada', interests: ['Jazz'], photoCount: 2, audioCount: 1, videoCount: 0, isComplete: true, photo: { id: second.id } });
    expect(summaries.find((item) => item.userId === BO)).toMatchObject({ name: '', photo: null, isComplete: false });
    expect(await getProfileSummaries(env, [])).toEqual([]);
  });
});
