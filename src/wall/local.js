// Small browser helpers for the wall: failure-proof localStorage and post ids.

const UUID_BYTES = 16;
const UUID_VERSION_INDEX = 6;
const UUID_VARIANT_INDEX = 8;
const UUID_DASH_AFTER = [4, 6, 8, 10];

/**
 * Reads JSON from localStorage; private modes and corrupt values yield the fallback.
 * @template T
 * @param {string} key
 * @param {T} fallback
 * @returns {T}
 */
export function readStored(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : JSON.parse(raw);
  } catch {
    return fallback;
  }
}

/** Writes JSON to localStorage, ignoring a full or unavailable store. @param {string} key @param {unknown} value */
export function writeStored(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage is a convenience here; the wall works without it
  }
}

/** A v4 UUID. crypto.randomUUID needs a secure context, so plain-http LAN testing falls back to random bytes. */
export function makeId() {
  if (crypto.randomUUID) return crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(UUID_BYTES));
  bytes[UUID_VERSION_INDEX] = (bytes[UUID_VERSION_INDEX] & 0x0f) | 0x40;
  bytes[UUID_VARIANT_INDEX] = (bytes[UUID_VARIANT_INDEX] & 0x3f) | 0x80;
  return Array.from(bytes, (byte, index) => (UUID_DASH_AFTER.includes(index) ? '-' : '') + byte.toString(16).padStart(2, '0')).join('');
}
