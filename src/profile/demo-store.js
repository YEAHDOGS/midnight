// Demo profile backend: the same rules as the Worker (api/profile), kept entirely on this device.
// Media goes into its own IndexedDB database and is never sent anywhere; real accounts never read it.
import { inspectMedia } from './shared/media-probe.js';
import { normalizeProfileText, parsePromptId, parseSlot } from './shared/validate.js';
import { KIND_AUDIO, KIND_PHOTO, MAX_BYTES } from './shared/limits.js';
import { ERROR, ProfileError } from './shared/errors.js';

export const DEMO_DATABASE = 'midnight-demo-profile';
export const DEMO_USER_ID = 'demo-me';
const DEMO_STORE = 'entries';
const DEMO_LOCK = 'midnight-demo-profile';
const PROFILE_KEY_PREFIX = 'profile:';
const BLOB_KEY_PREFIX = 'blob:';
const STATUS_CONFLICT = 409;
const STATUS_NOT_FOUND = 404;
const STATUS_TOO_LARGE = 413;
const KIND_ORDER = [KIND_AUDIO, KIND_PHOTO, 'video'];

/**
 * @typedef {object} DemoStorage async key-value storage that can hold Blobs
 * @property {(key: string) => Promise<any>} get resolves undefined for a missing key
 * @property {(key: string, value: any) => Promise<void>} set
 * @property {(key: string) => Promise<void>} delete
 */

/** Storage that lasts only as long as the page: for tests, and where IndexedDB is unavailable. @returns {DemoStorage} */
export function createMemoryStorage() {
  const entries = new Map();
  return {
    get: async (key) => entries.get(key),
    set: async (key, value) => void entries.set(key, value),
    delete: async (key) => void entries.delete(key),
  };
}

/** IndexedDB storage in the demo's own database. Falls back to memory when the browser refuses IndexedDB. @returns {DemoStorage} */
export function createIndexedDbStorage() {
  const fallback = createMemoryStorage();
  /** @type {Promise<IDBDatabase|null>|null} */
  let opening = null;
  const open = () => {
    opening ??= new Promise((resolve) => {
      if (typeof indexedDB === 'undefined') return resolve(null);
      const request = indexedDB.open(DEMO_DATABASE, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(DEMO_STORE);
      request.onsuccess = () => resolve(request.result);
      // Private windows in some browsers refuse storage: the demo still works, it just forgets on reload
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    });
    return opening;
  };
  /** @param {'get'|'put'|'delete'} method @param {IDBTransactionMode} mode @param {unknown[]} args */
  const run = (method, mode, args) => open().then((database) => new Promise((resolve, reject) => {
    const transaction = /** @type {IDBDatabase} */ (database).transaction(DEMO_STORE, mode);
    const request = transaction.objectStore(DEMO_STORE)[method](...args);
    transaction.oncomplete = () => resolve(request.result);
    transaction.onabort = () => reject(transaction.error);
    transaction.onerror = () => reject(transaction.error);
  }));
  return {
    get: async (key) => ((await open()) ? run('get', 'readonly', [key]) : fallback.get(key)),
    set: async (key, value) => ((await open()) ? run('put', 'readwrite', [value, key]) : fallback.set(key, value)),
    delete: async (key) => ((await open()) ? run('delete', 'readwrite', [key]) : fallback.delete(key)),
  };
}

/**
 * @typedef {object} DemoSeed a simulated person the demo can show read-only
 * @property {string} userId
 * @property {string} name
 * @property {string} [bio]
 * @property {string[]} [interests]
 */

/**
 * @param {object} [options]
 * @param {DemoStorage} [options.storage] default: IndexedDB database DEMO_DATABASE
 * @param {string} [options.userId] the demo visitor's own id
 * @param {DemoSeed[]} [options.seeds] simulated people viewable with getProfile(userId)
 * @param {() => number} [options.now]
 */
export function createDemoBackend({ storage = createIndexedDbStorage(), userId: ownId = DEMO_USER_ID, seeds = [], now = Date.now } = {}) {
  /** Tail of the in-tab write queue. @type {Promise<unknown>} */
  let queue = Promise.resolve();

  /**
   * Runs one read-modify-write at a time, in this tab and (where the browser has Web Locks) across tabs.
   * @template T @param {() => Promise<T>} task @returns {Promise<T>}
   */
  function exclusive(task) {
    const locked = () => (globalThis.navigator?.locks ? navigator.locks.request(DEMO_LOCK, task) : task());
    const result = queue.then(locked, locked);
    queue = result.catch(() => {});
    return result;
  }

  /** @param {string} userId */
  async function load(userId) {
    const stored = await storage.get(PROFILE_KEY_PREFIX + userId);
    if (stored) return stored;
    if (userId === ownId) return { userId, name: '', bio: '', interests: [], version: 1, updatedAt: now(), media: [] };
    const seed = seeds.find((item) => item.userId === userId);
    if (!seed) throw new ProfileError(STATUS_NOT_FOUND, ERROR.NOT_FOUND, 'Not found.');
    return { userId, name: seed.name, bio: seed.bio ?? '', interests: seed.interests ?? [], version: 1, updatedAt: now(), media: [] };
  }

  /** @param {any} record @returns {import('../../api/profile/store.js').ProfileView} */
  function toView(record) {
    const isOwner = record.userId === ownId;
    const media = [...record.media].sort((a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || a.slot - b.slot);
    const { version, ...shared } = { ...record, media, isOwner };
    return isOwner ? { ...shared, version } : shared;
  }

  return {
    userId: ownId,

    /** @param {string} [userId] omit for the demo visitor's own profile */
    async getProfile(userId = ownId) {
      return toView(await load(userId));
    },

    /** @param {{name: string, bio?: string, interests?: string[], version: number}} input */
    async saveProfile(input) {
      const text = normalizeProfileText(input);
      return exclusive(async () => {
        const record = await load(ownId);
        if (record.version !== input.version) {
          throw new ProfileError(STATUS_CONFLICT, ERROR.VERSION_CONFLICT, 'Your profile was changed somewhere else. Check it and save again.', { profile: toView(record) });
        }
        const next = { ...record, ...text, version: record.version + 1, updatedAt: now() };
        await storage.set(PROFILE_KEY_PREFIX + ownId, next);
        return toView(next);
      });
    },

    /**
     * @param {string} kindInput @param {number} slotInput @param {Blob} blob
     * @param {{promptId?: string}} [options]
     */
    async uploadMedia(kindInput, slotInput, blob, { promptId } = {}) {
      const { kind, slot } = parseSlot(kindInput, slotInput);
      const prompt = kind === KIND_AUDIO ? parsePromptId(promptId) : null;
      if (blob.size > MAX_BYTES[kind]) throw new ProfileError(STATUS_TOO_LARGE, ERROR.TOO_LARGE, 'This file is too large.');
      const { contentType, durationMs } = inspectMedia(kind, new Uint8Array(await blob.arrayBuffer()));
      const media = { id: crypto.randomUUID().replaceAll('-', ''), kind, slot, contentType, bytes: blob.size, durationMs, promptId: prompt, createdAt: now(), url: '' };
      return exclusive(async () => {
        const record = await load(ownId);
        const replaced = record.media.filter((item) => item.kind === kind && item.slot === slot);
        await storage.set(BLOB_KEY_PREFIX + media.id, new Blob([blob], { type: contentType }));
        await storage.set(PROFILE_KEY_PREFIX + ownId, { ...record, updatedAt: now(), media: [...record.media.filter((item) => !replaced.includes(item)), media] });
        for (const old of replaced) await storage.delete(BLOB_KEY_PREFIX + old.id);
        return media;
      });
    },

    /** @param {string} kindInput @param {number} slotInput */
    async deleteMedia(kindInput, slotInput) {
      const { kind, slot } = parseSlot(kindInput, slotInput);
      return exclusive(async () => {
        const record = await load(ownId);
        const removed = record.media.filter((item) => item.kind === kind && item.slot === slot);
        if (removed.length === 0) throw new ProfileError(STATUS_NOT_FOUND, ERROR.NOT_FOUND, 'That slot is already empty.');
        await storage.set(PROFILE_KEY_PREFIX + ownId, { ...record, updatedAt: now(), media: record.media.filter((item) => !removed.includes(item)) });
        for (const old of removed) await storage.delete(BLOB_KEY_PREFIX + old.id);
      });
    },

    /** @param {{id: string}} media @returns {Promise<Blob>} */
    async readMedia(media) {
      const blob = await storage.get(BLOB_KEY_PREFIX + media.id);
      if (!blob) throw new ProfileError(STATUS_NOT_FOUND, ERROR.NOT_FOUND, 'Not found.');
      return blob;
    },

    /** Wipes the demo visitor's profile and media from this device. */
    reset() {
      return exclusive(async () => {
        const record = await load(ownId);
        for (const media of record.media) await storage.delete(BLOB_KEY_PREFIX + media.id);
        await storage.delete(PROFILE_KEY_PREFIX + ownId);
      });
    },
  };
}
