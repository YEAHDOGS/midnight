// The one object Profile.svelte talks to. Two interchangeable backends: `remote` (the Worker API in
// api/profile) and `demo` (this device only, src/profile/demo-store.js). See api/profile/CONTRACT.md.
import { KIND_AUDIO, SLOT_COUNTS } from './shared/limits.js';
import { ERROR, ProfileError } from './shared/errors.js';
import { createDemoBackend } from './demo-store.js';

export const MODE_REMOTE = 'remote';
export const MODE_DEMO = 'demo';
/** `direct`: media elements load the file URL themselves (same-origin cookie sessions). `blob`: files are fetched with the client's fetch, for sessions that authenticate with a header. */
export const MEDIA_ACCESS_DIRECT = 'direct';
export const MEDIA_ACCESS_BLOB = 'blob';
const DEFAULT_BASE_URL = '/api/profile';
const PROMPT_PARAM = 'prompt';
const CONTENT_TYPE_BINARY = 'application/octet-stream';
const NETWORK_ERROR = 'network';
const NETWORK_MESSAGE = 'Could not reach Midnight. Check your connection and try again.';
const UNKNOWN_MESSAGE = 'Something went wrong. Try again.';

/**
 * @typedef {import('../../api/profile/store.js').ProfileView} ProfileView
 * @typedef {import('../../api/profile/store.js').Media} Media
 */

/**
 * @typedef {object} ProfileClient
 * @property {'remote'|'demo'} mode
 * @property {(userId?: string) => Promise<ProfileView>} getProfile own profile when userId is omitted
 * @property {(input: {name: string, bio: string, interests: string[], version: number}) => Promise<ProfileView>} saveProfile
 * @property {(kind: 'photo'|'video'|'audio', slot: number, blob: Blob, options?: {promptId?: string}) => Promise<Media>} uploadMedia stores or replaces one slot
 * @property {(kind: 'photo'|'video'|'audio', slot: number) => Promise<void>} deleteMedia
 * @property {(media: Media) => Promise<{url: string, release: () => void}>} openMedia a URL an <img>, <video> or <audio> can load; call release() when done
 */

/**
 * Every rejection from a ProfileClient is a ProfileError: `code` (src/profile/shared/errors.js ERROR, or
 * 'network'), `status`, a displayable `message`, and for `version_conflict` the current `details.profile`.
 * @param {typeof fetch} fetchFn @param {string} url @param {RequestInit} [init]
 */
async function request(fetchFn, url, init) {
  let response;
  try {
    response = await fetchFn(url, init);
  } catch {
    throw new ProfileError(0, NETWORK_ERROR, NETWORK_MESSAGE);
  }
  if (response.ok) return response;
  const { error = {} } = await response.json().catch(() => ({}));
  const { code = 'http_' + response.status, message = UNKNOWN_MESSAGE, ...details } = error;
  throw new ProfileError(response.status, code, message, details);
}

/**
 * @param {object} [options]
 * @param {typeof fetch} [options.fetch] a fetch that already carries the session (cookie or Authorization header)
 * @param {string} [options.baseUrl] where the Worker mounted the profile routes; absolute for native shells
 * @param {'direct'|'blob'} [options.mediaAccess] default: 'blob' when a custom fetch is given, otherwise 'direct'
 * @returns {ProfileClient}
 */
export function createRemoteProfileClient({ fetch: customFetch, baseUrl = DEFAULT_BASE_URL, mediaAccess } = {}) {
  const fetchFn = customFetch ?? ((input, init) => fetch(input, { credentials: 'same-origin', ...init }));
  const access = mediaAccess ?? (customFetch ? MEDIA_ACCESS_BLOB : MEDIA_ACCESS_DIRECT);
  /** File URLs come back as paths; resolve them against the API origin. @param {string} path */
  const absolute = (path) => (/^https?:/.test(baseUrl) ? new URL(path, baseUrl).href : path);

  return {
    mode: MODE_REMOTE,

    async getProfile(userId) {
      const url = userId ? `${baseUrl}/user/${encodeURIComponent(userId)}` : baseUrl;
      return (await (await request(fetchFn, url)).json()).profile;
    },

    async saveProfile(input) {
      const response = await request(fetchFn, baseUrl, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      return (await response.json()).profile;
    },

    async uploadMedia(kind, slot, blob, { promptId } = {}) {
      const query = kind === KIND_AUDIO ? `?${PROMPT_PARAM}=${encodeURIComponent(promptId ?? '')}` : '';
      const response = await request(fetchFn, `${baseUrl}/media/${kind}/${slot}${query}`, {
        method: 'PUT',
        headers: { 'Content-Type': blob.type || CONTENT_TYPE_BINARY },
        body: blob,
      });
      return (await response.json()).media;
    },

    async deleteMedia(kind, slot) {
      await request(fetchFn, `${baseUrl}/media/${kind}/${slot}`, { method: 'DELETE' });
    },

    async openMedia(media) {
      if (access === MEDIA_ACCESS_DIRECT) return { url: absolute(media.url), release() {} };
      const url = URL.createObjectURL(await (await request(fetchFn, absolute(media.url))).blob());
      return { url, release: () => URL.revokeObjectURL(url) };
    },
  };
}

/**
 * @param {Parameters<typeof createDemoBackend>[0]} [options] storage, userId, seeds (simulated people to view)
 * @returns {ProfileClient & {reset: () => Promise<void>}}
 */
export function createDemoProfileClient(options) {
  const backend = createDemoBackend(options);
  return {
    mode: MODE_DEMO,
    getProfile: backend.getProfile,
    saveProfile: backend.saveProfile,
    uploadMedia: backend.uploadMedia,
    deleteMedia: backend.deleteMedia,
    reset: backend.reset,
    async openMedia(media) {
      const url = URL.createObjectURL(await backend.readMedia(media));
      return { url, release: () => URL.revokeObjectURL(url) };
    },
  };
}

/**
 * @param {{mode?: 'remote'|'demo'} & Parameters<typeof createRemoteProfileClient>[0] & Parameters<typeof createDemoBackend>[0]} [options]
 * @returns {ProfileClient}
 */
export function createProfileClient({ mode = MODE_REMOTE, ...options } = {}) {
  return mode === MODE_DEMO ? createDemoProfileClient(options) : createRemoteProfileClient(options);
}

/**
 * Lays a profile's media out as fixed slot rows for rendering: index = slot, null = empty.
 * @param {Media[]} media @param {'photo'|'video'|'audio'} kind
 * @returns {Array<Media|null>}
 */
export function toSlots(media, kind) {
  return Array.from({ length: SLOT_COUNTS[kind] }, (_, slot) => media.find((item) => item.kind === kind && item.slot === slot) ?? null);
}

export { ERROR, ProfileError };
