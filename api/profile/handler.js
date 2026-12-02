// Profiles HTTP API. Host-agnostic: takes a Request, an env with `DB` (D1) and `PROFILE_MEDIA` (R2), and
// the already-authenticated account id; returns a Response. It does no authentication and sets no CORS
// headers of its own. See api/profile/CONTRACT.md.
import { KIND_AUDIO, MAX_BYTES } from '../../src/profile/shared/limits.js';
import { ERROR, ProfileError } from '../../src/profile/shared/errors.js';
import { inspectMedia } from '../../src/profile/shared/media-probe.js';
import { normalizeProfileText, parsePromptId, parseSlot } from '../../src/profile/shared/validate.js';
import {
  DEFAULT_BASE_PATH, deleteMedia, ensureProfile, findMedia, isValidUserId, putMedia, readProfile, reserveUpload, saveProfileText,
} from './store.js';

export const ROUTE_PREFIX = DEFAULT_BASE_PATH;
const PROMPT_PARAM = 'prompt';
const MAX_TEXT_BODY_BYTES = 16 * 1024;
const MEDIA_ID_PATTERN = /^[0-9a-f]{32}$/;
const RANGE_PATTERN = /^bytes=(\d*)-(\d*)$/;
// A file id never changes content, so the viewer's own device may keep it; shared caches may not
const MEDIA_CACHE_CONTROL = 'private, max-age=86400, immutable';
const JSON_CACHE_CONTROL = 'private, no-store';
// Stored bytes are served as inert media: no type guessing, no scripts, no embedding documents
const MEDIA_SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; sandbox",
  'Content-Disposition': 'inline',
  'Cross-Origin-Resource-Policy': 'same-site',
};

const STATUS = {
  OK: 200, CREATED: 201, PARTIAL: 206, NOT_MODIFIED: 304, BAD_REQUEST: 400, UNAUTHENTICATED: 401,
  NOT_FOUND: 404, METHOD_NOT_ALLOWED: 405, TOO_LARGE: 413, RANGE_NOT_SATISFIABLE: 416, INTERNAL: 500,
};

/**
 * @typedef {object} ProfileRequestOptions
 * @property {string|null|undefined} userId the authenticated account, from the host's own auth. Falsy answers 401.
 * @property {string} [basePath] where the host mounted these routes; default '/api/profile'
 * @property {(access: {viewerId: string, ownerId: string, env: import('./store.js').ProfileEnv}) => boolean|Promise<boolean>} [canView]
 *   may the viewer see the owner's profile and files (blocks, matches, moderation). Default: every signed-in account may.
 * @property {() => number} [now] clock, for tests
 */

/** @param {unknown} body @param {number} [status] @param {Record<string, string>} [headers] */
function json(body, status = STATUS.OK, headers = {}) {
  return Response.json(body, { status, headers: { 'Cache-Control': JSON_CACHE_CONTROL, ...headers } });
}

/** @param {ProfileError} error */
function errorResponse(error) {
  const { retryAfter, ...details } = error.details;
  const headers = retryAfter ? { 'Retry-After': String(retryAfter) } : {};
  return json({ error: { code: error.code, message: error.message, ...details } }, error.status, headers);
}

/** @param {string} allow @returns {never} */
function methodNotAllowed(allow) {
  throw new ProfileError(STATUS.METHOD_NOT_ALLOWED, ERROR.METHOD_NOT_ALLOWED, 'Method not allowed.', { allow });
}

/**
 * Reads a request body but never more than `maxBytes` of it, whatever Content-Length says.
 * @param {Request} request @param {number} maxBytes
 * @returns {Promise<Uint8Array>}
 */
async function readBodyCapped(request, maxBytes) {
  const tooLarge = () => new ProfileError(STATUS.TOO_LARGE, ERROR.TOO_LARGE, 'This file is too large.');
  if (Number(request.headers.get('Content-Length') ?? 0) > maxBytes) throw tooLarge();
  if (!request.body) return new Uint8Array(0);
  const reader = request.body.getReader();
  /** @type {Uint8Array[]} */
  const chunks = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > maxBytes) {
      await reader.cancel();
      throw tooLarge();
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  return bytes;
}

/**
 * Parses a single-range header against a known size.
 * @param {string|null} header @param {number} size
 * @returns {{offset: number, length: number}|null|false} null without a usable header, false when unsatisfiable
 */
function parseRange(header, size) {
  const match = header ? RANGE_PATTERN.exec(header) : null;
  if (!match || (match[1] === '' && match[2] === '')) return null;
  if (match[1] === '') {
    const suffix = Math.min(Number(match[2]), size);
    return suffix > 0 ? { offset: size - suffix, length: suffix } : false;
  }
  const start = Number(match[1]);
  const end = match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  return start <= end ? { offset: start, length: end - start + 1 } : false;
}

/**
 * Serves one stored file to its owner or to a viewer `canView` lets in. Everyone else gets the same 404
 * as a file that does not exist.
 * @param {Request} request @param {import('./store.js').ProfileEnv} env @param {string} mediaId @param {string} viewerId
 * @param {NonNullable<ProfileRequestOptions['canView']>} canView
 */
async function serveFile(request, env, mediaId, viewerId, canView) {
  const notFound = new ProfileError(STATUS.NOT_FOUND, ERROR.NOT_FOUND, 'Not found.');
  if (request.method !== 'GET' && request.method !== 'HEAD') methodNotAllowed('GET, HEAD');
  if (!MEDIA_ID_PATTERN.test(mediaId)) throw notFound;
  const media = await findMedia(env, mediaId);
  if (!media) throw notFound;
  if (media.userId !== viewerId && !(await canView({ viewerId, ownerId: media.userId, env }))) throw notFound;

  const etag = `"${media.id}"`;
  const headers = new Headers({
    ...MEDIA_SECURITY_HEADERS,
    'Content-Type': media.contentType,
    'Cache-Control': MEDIA_CACHE_CONTROL,
    'Accept-Ranges': 'bytes',
    ETag: etag,
    Vary: 'Authorization, Cookie',
  });
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: STATUS.NOT_MODIFIED, headers });

  const range = parseRange(request.headers.get('Range'), media.bytes);
  if (range === false) {
    headers.set('Content-Range', `bytes */${media.bytes}`);
    return new Response(null, { status: STATUS.RANGE_NOT_SATISFIABLE, headers });
  }
  const length = range ? range.length : media.bytes;
  headers.set('Content-Length', String(length));
  if (range) headers.set('Content-Range', `bytes ${range.offset}-${range.offset + range.length - 1}/${media.bytes}`);
  const status = range ? STATUS.PARTIAL : STATUS.OK;
  if (request.method === 'HEAD') return new Response(null, { status, headers });

  const object = await env.PROFILE_MEDIA.get(media.key, range ? { range } : undefined);
  if (!object) throw notFound;
  return new Response(object.body, { status, headers });
}

/**
 * @param {Request} request @param {import('./store.js').ProfileEnv} env @param {ProfileRequestOptions} options
 * @returns {Promise<Response>}
 */
async function route(request, env, options) {
  const { userId, basePath = DEFAULT_BASE_PATH, canView = () => true, now: clock = Date.now } = options;
  const url = new URL(request.url);
  const notFound = new ProfileError(STATUS.NOT_FOUND, ERROR.NOT_FOUND, 'Not found.');
  if (url.pathname !== basePath && !url.pathname.startsWith(`${basePath}/`)) throw notFound;
  if (!isValidUserId(userId)) throw new ProfileError(STATUS.UNAUTHENTICATED, ERROR.UNAUTHENTICATED, 'Sign in to continue.');

  let segments;
  try {
    segments = url.pathname.slice(basePath.length + 1).split('/').map(decodeURIComponent);
  } catch {
    throw notFound;
  }
  const [section = '', first = '', second = '', ...extra] = segments;
  if (extra.length > 0) throw notFound;
  const now = clock();

  if (section === '') {
    if (request.method === 'GET') {
      await ensureProfile(env, userId, now);
      return json({ profile: await readProfile(env, userId, { isOwner: true, basePath }) });
    }
    if (request.method !== 'PUT') methodNotAllowed('GET, PUT');
    const raw = await readBodyCapped(request, MAX_TEXT_BODY_BYTES);
    let body;
    try {
      body = JSON.parse(new TextDecoder().decode(raw));
    } catch {
      throw new ProfileError(STATUS.BAD_REQUEST, ERROR.INVALID_INPUT, 'Send the profile as JSON.', { field: 'body' });
    }
    const text = normalizeProfileText(body);
    if (!Number.isInteger(body.version)) throw new ProfileError(STATUS.BAD_REQUEST, ERROR.INVALID_INPUT, 'Send the version you edited.', { field: 'version' });
    return json({ profile: await saveProfileText(env, userId, text, body.version, { now, basePath }) });
  }

  if (section === 'user' && first && !second) {
    if (request.method !== 'GET') methodNotAllowed('GET');
    const isOwner = first === userId;
    if (!isValidUserId(first) || (!isOwner && !(await canView({ viewerId: userId, ownerId: first, env })))) throw notFound;
    const profile = await readProfile(env, first, { isOwner, basePath });
    if (!profile) throw notFound;
    return json({ profile });
  }

  if (section === 'file' && first && !second) return serveFile(request, env, first, userId, canView);

  if (section === 'media' && first && second) {
    // There is no account id in this address: a slot is always the caller's own
    const { kind, slot } = parseSlot(first, second);
    if (request.method === 'DELETE') {
      await deleteMedia(env, userId, kind, slot, now);
      return json({ deleted: { kind, slot } });
    }
    if (request.method !== 'PUT') methodNotAllowed('PUT, DELETE');
    const promptId = kind === KIND_AUDIO ? parsePromptId(url.searchParams.get(PROMPT_PARAM)) : null;
    if (Number(request.headers.get('Content-Length') ?? 0) > MAX_BYTES[kind]) throw new ProfileError(STATUS.TOO_LARGE, ERROR.TOO_LARGE, 'This file is too large.');
    await reserveUpload(env, userId, now);
    const bytes = await readBodyCapped(request, MAX_BYTES[kind]);
    const { contentType, durationMs } = inspectMedia(kind, bytes);
    const media = await putMedia(env, { userId, kind, slot, bytes, contentType, durationMs, promptId }, { now, basePath });
    return json({ media }, STATUS.CREATED);
  }

  throw notFound;
}

/**
 * Answers every request under the profile base path.
 * @param {Request} request
 * @param {import('./store.js').ProfileEnv} env
 * @param {ProfileRequestOptions} options
 * @returns {Promise<Response>}
 */
export async function handleProfileRequest(request, env, options) {
  try {
    return await route(request, env, options);
  } catch (error) {
    if (error instanceof ProfileError) return errorResponse(error);
    console.error('profile: request failed', error);
    return json({ error: { code: 'internal', message: 'Something went wrong. Try again.' } }, STATUS.INTERNAL);
  }
}
