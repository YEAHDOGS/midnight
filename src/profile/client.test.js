import { describe, expect, it } from 'vitest';
import { createDemoProfileClient, createRemoteProfileClient, toSlots } from './client.js';
import { createMemoryStorage } from './demo-store.js';
import { encodeWav, mixToMono, resample, toVoiceWav } from './wav.js';
import { handleProfileRequest } from '../../api/profile/handler.js';
import { inspectMedia, probeWav } from './shared/media-probe.js';
import { AUDIO_MAX_MS, AUDIO_SAMPLE_RATE, KIND_AUDIO, KIND_PHOTO, KIND_VIDEO, SLOT_COUNTS } from './shared/limits.js';
import { ERROR } from './shared/errors.js';
import { createFakeEnv } from '../../api/profile/testing/fakes.js';
import { HTML, JPEG, PNG, makeMp4, makeWav } from '../../api/profile/testing/fixtures.js';

const ORIGIN = 'https://midnight.test';
const PROMPT = 'song-on-repeat';
const BROWSER_RATE = 48_000;
const SEEDS = [{ userId: 'sim-mara', name: 'Mara', bio: 'Night-shift baker.', interests: ['Bread'] }];

/** @param {Uint8Array} bytes @param {string} [type] */
const blobOf = (bytes, type = '') => new Blob([bytes], { type });
/** @param {Promise<unknown>} promise */
const codeOf = (promise) => promise.then(() => null, (error) => error.code);

/** A remote client wired straight into the Worker handler, signed in as `userId`. */
function remoteClient(env, userId) {
  return createRemoteProfileClient({
    baseUrl: `${ORIGIN}/api/profile`,
    fetch: (input, init) => handleProfileRequest(new Request(input, init), env, { userId }),
  });
}

/** Reads what a client serves for a media item. @param {import('./client.js').ProfileClient} client */
async function fetchMedia(client, media) {
  const opened = await client.openMedia(media);
  const bytes = new Uint8Array(await (await fetch(opened.url)).arrayBuffer());
  opened.release();
  return bytes;
}

describe('voice WAV encoding', () => {
  it('produces a file the server measures correctly', () => {
    const seconds = 3.5;
    const stereo = [new Float32Array(BROWSER_RATE * seconds).fill(0.25), new Float32Array(BROWSER_RATE * seconds).fill(-0.75)];
    const wav = toVoiceWav(stereo, BROWSER_RATE);
    expect(inspectMedia(KIND_AUDIO, wav)).toEqual({ contentType: 'audio/wav', durationMs: 3500 });
    // -0.25 after the mix, as 16-bit PCM
    expect(new DataView(wav.buffer).getInt16(44, true)).toBe(Math.round(-0.25 * 0x7fff));
  });

  it('never emits more than 30 seconds, whatever it is given', () => {
    const wav = encodeWav(new Float32Array(AUDIO_SAMPLE_RATE * 45));
    expect(probeWav(wav).durationMs).toBe(AUDIO_MAX_MS);
    expect(inspectMedia(KIND_AUDIO, wav).durationMs).toBe(AUDIO_MAX_MS);
  });

  it('resamples up and down and clamps loud input', () => {
    expect(resample(new Float32Array(44_100), 44_100, AUDIO_SAMPLE_RATE)).toHaveLength(AUDIO_SAMPLE_RATE);
    expect(resample(new Float32Array(8000), 8000, AUDIO_SAMPLE_RATE)).toHaveLength(AUDIO_SAMPLE_RATE);
    expect([...resample(Float32Array.of(0, 1), 1, 2)]).toEqual([0, 0.5, 1, 1]);
    expect([...mixToMono([Float32Array.of(1, 0), Float32Array.of(0, 1)])]).toEqual([0.5, 0.5]);
    const loud = new DataView(encodeWav(Float32Array.of(4, -4)).buffer);
    expect([loud.getInt16(44, true), loud.getInt16(46, true)]).toEqual([0x7fff, -0x7fff]);
  });
});

describe('demo profile client', () => {
  it('persists text and media in its own storage across client instances', async () => {
    const storage = createMemoryStorage();
    const first = createDemoProfileClient({ storage });
    const empty = await first.getProfile();
    expect(empty).toMatchObject({ name: '', media: [], isOwner: true, version: 1 });
    await first.saveProfile({ name: 'Demo Me', bio: 'Hello', interests: ['Jazz'], version: 1 });
    const wav = makeWav(4);
    await first.uploadMedia(KIND_PHOTO, 2, blobOf(PNG));
    await first.uploadMedia(KIND_AUDIO, 0, blobOf(wav), { promptId: PROMPT });

    const reloaded = createDemoProfileClient({ storage });
    const profile = await reloaded.getProfile();
    expect(profile).toMatchObject({ name: 'Demo Me', bio: 'Hello', interests: ['Jazz'], version: 2 });
    expect(profile.media.map(({ kind, slot }) => `${kind}:${slot}`)).toEqual(['audio:0', 'photo:2']);
    expect(profile.media[0]).toMatchObject({ durationMs: 4000, promptId: PROMPT, contentType: 'audio/wav' });
    expect(await fetchMedia(reloaded, profile.media[0])).toEqual(wav);
  });

  it('enforces the same quotas, types and durations as the server', async () => {
    const client = createDemoProfileClient({ storage: createMemoryStorage() });
    expect(await codeOf(client.uploadMedia(KIND_PHOTO, SLOT_COUNTS[KIND_PHOTO], blobOf(JPEG)))).toBe(ERROR.INVALID_SLOT);
    expect(await codeOf(client.uploadMedia(KIND_VIDEO, 2, blobOf(makeMp4(3))))).toBe(ERROR.INVALID_SLOT);
    expect(await codeOf(client.uploadMedia(KIND_PHOTO, 0, blobOf(HTML, 'image/png')))).toBe(ERROR.UNSUPPORTED_TYPE);
    expect(await codeOf(client.uploadMedia(KIND_AUDIO, 0, blobOf(makeWav(30.01)), { promptId: PROMPT }))).toBe(ERROR.TOO_LONG);
    expect(await codeOf(client.uploadMedia(KIND_AUDIO, 0, blobOf(makeWav(3))))).toBe(ERROR.INVALID_PROMPT);
    expect(await codeOf(client.uploadMedia(KIND_VIDEO, 0, blobOf(makeMp4(31))))).toBe(ERROR.TOO_LONG);
    expect(await codeOf(client.saveProfile({ name: '', version: 1 }))).toBe(ERROR.INVALID_INPUT);
    expect(await codeOf(client.saveProfile({ name: 'Me', version: 7 }))).toBe(ERROR.VERSION_CONFLICT);
    expect((await client.getProfile()).media).toEqual([]);
  });

  it('keeps one item per slot under simultaneous uploads, replaces and deletes', async () => {
    const storage = createMemoryStorage();
    const client = createDemoProfileClient({ storage });
    const other = createDemoProfileClient({ storage });
    await Promise.all(Array.from({ length: 12 }, (_, index) => (index % 2 ? client : other).uploadMedia(KIND_PHOTO, index % 3, blobOf(index % 2 ? JPEG : PNG))));
    expect((await client.getProfile()).media.map((item) => item.slot)).toEqual([0, 1, 2]);
    await client.deleteMedia(KIND_PHOTO, 1);
    expect(await codeOf(client.deleteMedia(KIND_PHOTO, 1))).toBe(ERROR.NOT_FOUND);
    const replaced = (await client.getProfile()).media[0];
    await client.uploadMedia(KIND_PHOTO, 0, blobOf(JPEG));
    expect(await codeOf(client.openMedia(replaced))).toBe(ERROR.NOT_FOUND);
    await client.reset();
    expect(await client.getProfile()).toMatchObject({ name: '', media: [], version: 1 });
  });

  it('shows seeded people read-only and nobody else', async () => {
    const client = createDemoProfileClient({ storage: createMemoryStorage(), seeds: SEEDS });
    const mara = await client.getProfile('sim-mara');
    expect(mara).toMatchObject({ name: 'Mara', interests: ['Bread'], isOwner: false, media: [] });
    expect(mara).not.toHaveProperty('version');
    expect(await codeOf(client.getProfile('sim-nobody'))).toBe(ERROR.NOT_FOUND);
  });
});

describe('remote profile client against the Worker handler', () => {
  it('round-trips a full profile and serves another account read-only', async () => {
    const env = createFakeEnv();
    const ada = remoteClient(env, 'ada');
    const bo = remoteClient(env, 'bo');
    const { version } = await ada.getProfile();
    await ada.saveProfile({ name: 'Ada', bio: 'Night owl', interests: ['Chess'], version });
    const wav = makeWav(6);
    const answer = await ada.uploadMedia(KIND_AUDIO, 1, blobOf(wav, 'audio/wav'), { promptId: PROMPT });
    await ada.uploadMedia(KIND_PHOTO, 0, blobOf(JPEG, 'image/jpeg'));
    await ada.uploadMedia(KIND_VIDEO, 0, blobOf(makeMp4(9), 'video/mp4'));
    expect(answer).toMatchObject({ durationMs: 6000, promptId: PROMPT });

    const seen = await bo.getProfile('ada');
    expect(seen).toMatchObject({ name: 'Ada', bio: 'Night owl', interests: ['Chess'], isOwner: false });
    expect(toSlots(seen.media, KIND_AUDIO).map((item) => item?.id ?? null)).toEqual([null, answer.id]);
    expect(toSlots(seen.media, KIND_PHOTO)).toHaveLength(SLOT_COUNTS[KIND_PHOTO]);
    expect(await fetchMedia(bo, answer)).toEqual(wav);

    await ada.deleteMedia(KIND_AUDIO, 1);
    expect(await codeOf(bo.openMedia(answer))).toBe(ERROR.NOT_FOUND);
    expect((await ada.getProfile()).media.map((item) => item.kind)).toEqual([KIND_PHOTO, KIND_VIDEO]);
  });

  it('surfaces server errors with their code, and conflicts with the current profile', async () => {
    const env = createFakeEnv();
    const ada = remoteClient(env, 'ada');
    await ada.getProfile();
    await ada.saveProfile({ name: 'Ada', bio: '', interests: [], version: 1 });
    const conflict = await ada.saveProfile({ name: 'Old tab', bio: '', interests: [], version: 1 }).catch((error) => error);
    expect(conflict).toMatchObject({ code: ERROR.VERSION_CONFLICT, status: 409 });
    expect(conflict.details.profile).toMatchObject({ name: 'Ada', version: 2 });
    expect(await codeOf(ada.uploadMedia(KIND_AUDIO, 0, blobOf(makeWav(31)), { promptId: PROMPT }))).toBe(ERROR.TOO_LARGE);
    expect(await codeOf(remoteClient(env, null).getProfile())).toBe(ERROR.UNAUTHENTICATED);
    const offline = createRemoteProfileClient({ fetch: () => Promise.reject(new TypeError('offline')) });
    expect(await codeOf(offline.getProfile())).toBe('network');
  });
});
