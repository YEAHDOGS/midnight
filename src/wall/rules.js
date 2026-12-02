// Wall post rules shared by the composer (src/wall/wallState.svelte.js) and the server (api/wall/store.js).
// Pure functions with no platform APIs, so both sides apply exactly the same limits. The file lives under
// src/ because the dev server proxies every /api/* request to the Worker, modules included.

export const WALL_TEXT_MAX = 280;
export const WALL_TEXT_MIN = 2;
export const WALL_NAME_MAX = 24;
export const WALL_LINES_MAX = 6;
export const WALL_MOODS = ['awake', 'ask', 'confess', 'song', 'wish'];
export const WALL_DEFAULT_MOOD = 'awake';
export const WALL_DEFAULT_NAME = 'Night owl';

/** Machine-readable rejection reasons; the client maps them to copy in src/wall/wall.strings.json. */
export const WALL_ERROR = {
  TEXT_SHORT: 'text_short',
  TEXT_LONG: 'text_long',
  MOOD: 'bad_mood',
  LINK: 'no_links',
  CONTACT: 'no_contact',
  FLOOD: 'flood',
  BAD_REQUEST: 'bad_request',
  DUPLICATE: 'duplicate',
  ID_TAKEN: 'id_taken',
  COOLDOWN: 'cooldown',
  HOURLY: 'hourly_limit',
  BUSY: 'busy',
  FORBIDDEN: 'forbidden',
  NOT_FOUND: 'not_found',
  OFFLINE: 'offline',
};

const MAX_COMBINING_RUN = 2;
const MAX_REPEATED_CHARACTER = 12;
const MIN_PHONE_DIGITS = 9;
// Control characters, zero-width spaces and bidi overrides. Keeps \n, and U+200D so emoji sequences survive.
const INVISIBLE_PATTERN = /[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B\u200C\u200E\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;
const COMBINING_RUN_PATTERN = new RegExp(`(\\p{M}{${MAX_COMBINING_RUN}})\\p{M}+`, 'gu');
const REPEAT_PATTERN = new RegExp(`(\\S)\\1{${MAX_REPEATED_CHARACTER},}`, 'u');
const LINK_PATTERN = /(?:https?:\/\/|www\.)\S+|\b[a-z0-9-]+\.(?:com|net|org|io|app|xyz|ly|gg|tv|link|info|biz|ru|cn|tk)\b/i;
const EMAIL_PATTERN = /\S+@\S+\.\S+/;
const PHONE_PATTERN = new RegExp(`(?:\\d[\\s().+-]*){${MIN_PHONE_DIGITS},}`);

/** Unicode-aware length: one emoji or accented letter counts once. @param {string} text */
export const wallLength = (text) => Array.from(text).length;

/**
 * Normalises untrusted text: no invisible characters, no stacked accents, tidy whitespace.
 * @param {unknown} raw
 * @param {boolean} multiline keep line breaks (posts) or flatten them (names)
 */
export function cleanWallText(raw, multiline) {
  if (typeof raw !== 'string') return '';
  const visible = raw
    .normalize('NFC')
    .replace(/\r\n?/g, '\n')
    .replace(/\t/g, ' ')
    .replace(INVISIBLE_PATTERN, '')
    .replace(COMBINING_RUN_PATTERN, '$1')
    .replace(/[^\S\n]+/g, ' ');
  if (!multiline) return visible.replace(/\s+/g, ' ').trim();
  return visible
    .split('\n')
    .map((line) => line.trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Validates a post. Links and contact details are refused so the public wall cannot be used to
 * advertise or to leak someone's phone number.
 * @param {{name?: unknown, mood?: unknown, text?: unknown}} input
 * @returns {{ok: true, post: {name: string, mood: string, text: string}} | {ok: false, code: string}}
 */
export function checkWallPost(input) {
  const text = cleanWallText(input?.text, true);
  const name = Array.from(cleanWallText(input?.name, false)).slice(0, WALL_NAME_MAX).join('').trim();
  const mood = input?.mood ?? WALL_DEFAULT_MOOD;
  const length = wallLength(text);

  if (length < WALL_TEXT_MIN) return { ok: false, code: WALL_ERROR.TEXT_SHORT };
  if (length > WALL_TEXT_MAX || text.split('\n').length > WALL_LINES_MAX) return { ok: false, code: WALL_ERROR.TEXT_LONG };
  if (!WALL_MOODS.includes(mood)) return { ok: false, code: WALL_ERROR.MOOD };
  if (LINK_PATTERN.test(text) || LINK_PATTERN.test(name)) return { ok: false, code: WALL_ERROR.LINK };
  if (EMAIL_PATTERN.test(text) || PHONE_PATTERN.test(text) || PHONE_PATTERN.test(name)) return { ok: false, code: WALL_ERROR.CONTACT };
  if (REPEAT_PATTERN.test(text)) return { ok: false, code: WALL_ERROR.FLOOD };
  return { ok: true, post: { name: name || WALL_DEFAULT_NAME, mood, text } };
}
