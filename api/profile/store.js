// Profile persistence: text and the media index in D1 (`env.DB`), media bytes in the private R2 bucket
// (`env.PROFILE_MEDIA`). Every write is addressed by the authenticated account id, so one account can
// never reach another's rows. Schema: api/migrations/*_profiles.sql.
import { KIND_PHOTO, UPLOADS_PER_WINDOW, UPLOAD_WINDOW_MS } from '../../src/profile/shared/limits.js';
import { ERROR, ProfileError } from '../../src/profile/shared/errors.js';

export const DEFAULT_BASE_PATH = '/api/profile';
const R2_KEY_PREFIX = 'profile';
const MEDIA_ID_BYTES = 16;
const MAX_USER_ID_LENGTH = 128;
/** Most ids one discovery lookup may ask for, and the D1 bound-parameter budget it stays under. */
export const MAX_SUMMARY_IDS = 50;
/** An orphaned key younger than this may be an upload still in flight; the sweep leaves it alone. */
export const ORPHAN_GRACE_MS = 60 * 60 * 1000;
const SWEEP_BATCH = 100;
const STATUS_CONFLICT = 409;
const STATUS_NOT_FOUND = 404;
const STATUS_RATE_LIMITED = 429;
const STATUS_STORAGE = 502;
const MS_PER_SECOND = 1000;

const MEDIA_COLUMNS = 'id, user_id, kind, slot, content_type, bytes, duration_ms, prompt_id, created_at';

/**
 * @typedef {object} ProfileEnv
 * @property {D1Database} DB
 * @property {R2Bucket} PROFILE_MEDIA private bucket, never given a public domain
 */

/**
 * @typedef {object} Media
 * @property {string} id
 * @property {'photo'|'video'|'audio'} kind
 * @property {number} slot
 * @property {string} contentType
 * @property {number} bytes
 * @property {number|null} durationMs measured by the server
 * @property {string|null} promptId
 * @property {number} createdAt epoch ms
 * @property {string} url path of the access-checked file route
 */

/**
 * @typedef {object} ProfileView
 * @property {string} userId
 * @property {string} name
 * @property {string} bio
 * @property {string[]} interests
 * @property {Media[]} media occupied slots only, ordered by kind then slot
 * @property {number} updatedAt epoch ms
 * @property {boolean} isOwner
 * @property {number} [version] owners only: send it back with the next text save
 */

/** @param {unknown} userId */
export function isValidUserId(userId) {
  return typeof userId === 'string' && userId.length > 0 && userId.length <= MAX_USER_ID_LENGTH;
}

/** @param {Record<string, any>} row @param {string} basePath @returns {Media} */
function toMedia(row, basePath) {
  return {
    id: row.id,
    kind: row.kind,
    slot: row.slot,
    contentType: row.content_type,
    bytes: row.bytes,
    durationMs: row.duration_ms,
    promptId: row.prompt_id,
    createdAt: row.created_at,
    url: `${basePath}/file/${row.id}`,
  };
}

/** @param {string} interests */
function parseInterests(interests) {
  try {
    const list = JSON.parse(interests);
    return Array.isArray(list) ? list.filter((item) => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

/** @param {Record<string, any>} row @param {Record<string, any>[]} mediaRows @param {boolean} isOwner @param {string} basePath @returns {ProfileView} */
function toView(row, mediaRows, isOwner, basePath) {
  /** @type {ProfileView} */
  const view = {
    userId: row.user_id,
    name: row.name,
    bio: row.bio,
    interests: parseInterests(row.interests),
    media: mediaRows.map((media) => toMedia(media, basePath)),
    updatedAt: row.updated_at,
    isOwner,
  };
  if (isOwner) view.version = row.version;
  return view;
}

/** Creates the empty profile row on an account's first visit. Idempotent. @param {ProfileEnv} env @param {string} userId @param {number} now */
export async function ensureProfile(env, userId, now) {
  await env.DB.prepare('INSERT OR IGNORE INTO profiles (user_id, created_at, updated_at) VALUES (?1, ?2, ?2)').bind(userId, now).run();
}

/**
 * Reads one profile and its media in a single consistent snapshot.
 * @param {ProfileEnv} env
 * @param {string} userId whose profile
 * @param {{isOwner: boolean, basePath?: string}} options
 * @returns {Promise<ProfileView|null>} null when the account has no profile
 */
export async function readProfile(env, userId, { isOwner, basePath = DEFAULT_BASE_PATH }) {
  const [profile, media] = await env.DB.batch([
    env.DB.prepare('SELECT user_id, name, bio, interests, version, updated_at FROM profiles WHERE user_id = ?1').bind(userId),
    env.DB.prepare(`SELECT ${MEDIA_COLUMNS} FROM profile_media WHERE user_id = ?1 ORDER BY kind, slot`).bind(userId),
  ]);
  const row = profile.results[0];
  return row ? toView(row, media.results, isOwner, basePath) : null;
}

/**
 * Saves the text fields if the caller edited the current version. Two devices saving at once cannot
 * silently overwrite each other: the second gets `version_conflict` with the profile as it now stands.
 * @param {ProfileEnv} env @param {string} userId
 * @param {{name: string, bio: string, interests: string[]}} text already normalized
 * @param {number} expectedVersion
 * @param {{now: number, basePath?: string}} options
 * @returns {Promise<ProfileView>}
 */
export async function saveProfileText(env, userId, text, expectedVersion, { now, basePath = DEFAULT_BASE_PATH }) {
  await ensureProfile(env, userId, now);
  const saved = await env.DB.prepare(
    'UPDATE profiles SET name = ?1, bio = ?2, interests = ?3, version = version + 1, updated_at = ?4 WHERE user_id = ?5 AND version = ?6 RETURNING version',
  ).bind(text.name, text.bio, JSON.stringify(text.interests), now, userId, expectedVersion).first();
  const current = /** @type {ProfileView} */ (await readProfile(env, userId, { isOwner: true, basePath }));
  if (!saved) {
    throw new ProfileError(STATUS_CONFLICT, ERROR.VERSION_CONFLICT, 'Your profile was changed somewhere else. Check it and save again.', { profile: current });
  }
  return current;
}

/**
 * Counts one upload against the account's hourly allowance, atomically, before any body is read.
 * @param {ProfileEnv} env @param {string} userId @param {number} now
 */
export async function reserveUpload(env, userId, now) {
  await ensureProfile(env, userId, now);
  const reserved = await env.DB.prepare(
    `UPDATE profiles SET
       upload_window_count = CASE WHEN ?2 - upload_window_start >= ?3 THEN 1 ELSE upload_window_count + 1 END,
       upload_window_start = CASE WHEN ?2 - upload_window_start >= ?3 THEN ?2 ELSE upload_window_start END
     WHERE user_id = ?1 AND (?2 - upload_window_start >= ?3 OR upload_window_count < ?4)
     RETURNING upload_window_start`,
  ).bind(userId, now, UPLOAD_WINDOW_MS, UPLOADS_PER_WINDOW).first();
  if (reserved) return;
  const row = await env.DB.prepare('SELECT upload_window_start FROM profiles WHERE user_id = ?1').bind(userId).first();
  const retryAfter = Math.max(1, Math.ceil(((row?.upload_window_start ?? now) + UPLOAD_WINDOW_MS - now) / MS_PER_SECOND));
  throw new ProfileError(STATUS_RATE_LIMITED, ERROR.RATE_LIMITED, 'Too many uploads. Try again later.', { retryAfter });
}

/** Removes objects from R2 and, once gone, their orphan rows. Never throws: what fails stays queued for the sweep. @param {ProfileEnv} env @param {string[]} keys */
async function discardObjects(env, keys) {
  if (keys.length === 0) return;
  try {
    await env.PROFILE_MEDIA.delete(keys);
    const marks = keys.map((_, index) => `?${index + 1}`).join(', ');
    await env.DB.prepare(`DELETE FROM profile_media_orphans WHERE r2_key IN (${marks})`).bind(...keys).run();
  } catch (error) {
    console.error('profile: could not remove stored media, left for the sweep', error);
  }
}

/**
 * Stores validated bytes in a slot, replacing whatever was there. The slot swap is one D1 transaction,
 * so simultaneous uploads to the same slot leave exactly one winner and every loser's file is removed.
 * @param {ProfileEnv} env
 * @param {{userId: string, kind: 'photo'|'video'|'audio', slot: number, bytes: Uint8Array, contentType: string, durationMs: number|null, promptId: string|null}} upload
 * @param {{now: number, basePath?: string}} options
 * @returns {Promise<Media>}
 */
export async function putMedia(env, upload, { now, basePath = DEFAULT_BASE_PATH }) {
  const { userId, kind, slot, bytes, contentType, durationMs, promptId } = upload;
  const idBytes = crypto.getRandomValues(new Uint8Array(MEDIA_ID_BYTES));
  const id = Array.from(idBytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
  const key = `${R2_KEY_PREFIX}/${encodeURIComponent(userId)}/${kind}/${id}`;
  const db = env.DB;

  await ensureProfile(env, userId, now);
  // Queue the key for cleanup before the object exists; it is dequeued only when a row points at it
  await db.prepare('INSERT INTO profile_media_orphans (r2_key, created_at) VALUES (?1, ?2)').bind(key, now).run();
  try {
    await env.PROFILE_MEDIA.put(key, bytes, { httpMetadata: { contentType }, customMetadata: { userId, kind } });
  } catch (error) {
    await discardObjects(env, [key]);
    console.error('profile: R2 put failed', error);
    throw new ProfileError(STATUS_STORAGE, ERROR.STORAGE_FAILED, 'Could not store that file. Try again.');
  }

  let replaced;
  try {
    [replaced] = await db.batch([
      db.prepare('INSERT INTO profile_media_orphans (r2_key, created_at) SELECT r2_key, ?4 FROM profile_media WHERE user_id = ?1 AND kind = ?2 AND slot = ?3 RETURNING r2_key')
        .bind(userId, kind, slot, now),
      db.prepare('DELETE FROM profile_media WHERE user_id = ?1 AND kind = ?2 AND slot = ?3').bind(userId, kind, slot),
      db.prepare(`INSERT INTO profile_media (${MEDIA_COLUMNS}, r2_key) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)`)
        .bind(id, userId, kind, slot, contentType, bytes.length, durationMs, promptId, now, key),
      db.prepare('DELETE FROM profile_media_orphans WHERE r2_key = ?1').bind(key),
      db.prepare('UPDATE profiles SET updated_at = ?2 WHERE user_id = ?1').bind(userId, now),
    ]);
  } catch (error) {
    await discardObjects(env, [key]);
    throw error;
  }
  await discardObjects(env, replaced.results.map((row) => row.r2_key));
  return toMedia({ id, kind, slot, content_type: contentType, bytes: bytes.length, duration_ms: durationMs, prompt_id: promptId, created_at: now }, basePath);
}

/**
 * Empties one of the caller's own slots.
 * @param {ProfileEnv} env @param {string} userId @param {'photo'|'video'|'audio'} kind @param {number} slot @param {number} now
 */
export async function deleteMedia(env, userId, kind, slot, now) {
  const db = env.DB;
  const [removed] = await db.batch([
    db.prepare('INSERT INTO profile_media_orphans (r2_key, created_at) SELECT r2_key, ?4 FROM profile_media WHERE user_id = ?1 AND kind = ?2 AND slot = ?3 RETURNING r2_key')
      .bind(userId, kind, slot, now),
    db.prepare('DELETE FROM profile_media WHERE user_id = ?1 AND kind = ?2 AND slot = ?3').bind(userId, kind, slot),
    db.prepare('UPDATE profiles SET updated_at = ?2 WHERE user_id = ?1').bind(userId, now),
  ]);
  if (removed.results.length === 0) throw new ProfileError(STATUS_NOT_FOUND, ERROR.NOT_FOUND, 'That slot is already empty.');
  await discardObjects(env, removed.results.map((row) => row.r2_key));
}

/**
 * Looks up a stored file by its id, with the owner needed for the access decision.
 * @param {ProfileEnv} env @param {string} mediaId
 * @returns {Promise<{id: string, userId: string, key: string, contentType: string, bytes: number}|null>}
 */
export async function findMedia(env, mediaId) {
  const row = await env.DB.prepare('SELECT id, user_id, r2_key, content_type, bytes FROM profile_media WHERE id = ?1').bind(mediaId).first();
  return row ? { id: row.id, userId: row.user_id, key: row.r2_key, contentType: row.content_type, bytes: row.bytes } : null;
}

/**
 * Card data for discovery and matching. No auth of its own: call it only for ids the viewer may see.
 * @param {ProfileEnv} env
 * @param {string[]} userIds at most MAX_SUMMARY_IDS; extra ids are ignored
 * @param {{basePath?: string}} [options]
 * @returns {Promise<Array<{userId: string, name: string, bio: string, interests: string[], photo: Media|null, photoCount: number, videoCount: number, audioCount: number, isComplete: boolean, updatedAt: number}>>}
 */
export async function getProfileSummaries(env, userIds, { basePath = DEFAULT_BASE_PATH } = {}) {
  const ids = [...new Set(userIds.filter(isValidUserId))].slice(0, MAX_SUMMARY_IDS);
  if (ids.length === 0) return [];
  const marks = ids.map((_, index) => `?${index + 1}`).join(', ');
  const [profiles, media] = await env.DB.batch([
    env.DB.prepare(`SELECT user_id, name, bio, interests, updated_at FROM profiles WHERE user_id IN (${marks})`).bind(...ids),
    env.DB.prepare(`SELECT ${MEDIA_COLUMNS} FROM profile_media WHERE user_id IN (${marks}) ORDER BY kind, slot`).bind(...ids),
  ]);
  return profiles.results.map((row) => {
    const own = media.results.filter((item) => item.user_id === row.user_id);
    const photos = own.filter((item) => item.kind === KIND_PHOTO);
    return {
      userId: row.user_id,
      name: row.name,
      bio: row.bio,
      interests: parseInterests(row.interests),
      photo: photos[0] ? toMedia(photos[0], basePath) : null,
      photoCount: photos.length,
      videoCount: own.filter((item) => item.kind === 'video').length,
      audioCount: own.filter((item) => item.kind === 'audio').length,
      // Discovery should list only profiles with a name and a face
      isComplete: row.name !== '' && photos.length > 0,
      updatedAt: row.updated_at,
    };
  });
}

/**
 * Removes an account's profile and every stored file. For account deletion.
 * @param {ProfileEnv} env @param {string} userId @param {number} [now]
 */
export async function deleteProfile(env, userId, now = Date.now()) {
  const db = env.DB;
  const [removed] = await db.batch([
    db.prepare('INSERT INTO profile_media_orphans (r2_key, created_at) SELECT r2_key, ?2 FROM profile_media WHERE user_id = ?1 RETURNING r2_key').bind(userId, now),
    db.prepare('DELETE FROM profile_media WHERE user_id = ?1').bind(userId),
    db.prepare('DELETE FROM profiles WHERE user_id = ?1').bind(userId),
  ]);
  await discardObjects(env, removed.results.map((row) => row.r2_key));
}

/**
 * Deletes stored files nothing points at any more. Safe to run from a cron trigger at any time.
 * @param {ProfileEnv} env
 * @param {{now?: number, graceMs?: number}} [options]
 * @returns {Promise<number>} how many objects were removed
 */
export async function sweepOrphans(env, { now = Date.now(), graceMs = ORPHAN_GRACE_MS } = {}) {
  const stale = await env.DB.prepare('SELECT r2_key FROM profile_media_orphans WHERE created_at <= ?1 ORDER BY created_at LIMIT ?2')
    .bind(now - graceMs, SWEEP_BATCH).all();
  const keys = stale.results.map((row) => row.r2_key);
  if (keys.length === 0) return 0;
  await env.PROFILE_MEDIA.delete(keys);
  const marks = keys.map((_, index) => `?${index + 1}`).join(', ');
  await env.DB.prepare(`DELETE FROM profile_media_orphans WHERE r2_key IN (${marks})`).bind(...keys).run();
  return keys.length;
}
