// The registry of every compatibility field: what it is, which section it belongs to and what a valid answer
// looks like. Everything else in src/compat/ (privacy, matching, the store, the UI) works from this list, so a
// field that is not registered here can never be stored, matched on or shown to anyone.
import INTIMACY from './intimacy.json';
import PERSONALITY from './personality.json';

export const SECTION_FAVORITES = 'favorites';
export const SECTION_PERSONALITY = 'personality';
/** Adults only and opt-in: roles, consent style, interests, hard limits and partner preferences. */
export const SECTION_INTIMACY = 'intimacy';
export const SECTIONS = [SECTION_FAVORITES, SECTION_PERSONALITY, SECTION_INTIMACY];

export const KIND_LIST = 'list';
export const KIND_SINGLE = 'single';
export const KIND_MULTI = 'multi';
export const KIND_RATING = 'rating';

export const RATING_NEED = 'need';
export const RATING_LIKE = 'like';
export const RATING_CURIOUS = 'curious';
export const RATING_NO = 'no';
export const RATING_LIMIT = 'limit';
export const RATINGS = INTIMACY.ratings.map((rating) => rating.value);

export const MAX_FAVORITES = 5;
export const MAX_FAVORITE_LENGTH = 60;

export const FAVORITE_FIELDS = ['fav.movies', 'fav.music', 'fav.books'];
export const SHARED_TASTE_FIELD = 'want.sharedTaste';
export const SHARED_TASTE_LEVELS = ['low', 'some', 'high'];
export const TYPE_FIELD = 'persona.type';
export const WANT_TEMPERAMENTS_FIELD = 'want.temperaments';
export const TYPE_CODES = Object.keys(PERSONALITY.types);
export const TEMPERAMENTS = Object.keys(PERSONALITY.temperaments);
export const ACTIVITY_PREFIX = 'int.act.';

/**
 * @typedef {{ id: string, section: string, kind: string, options: string[], group?: string }} FieldDef
 * @typedef {{ value: any, match: boolean, public: boolean }} Field one answer and its two independent switches:
 *   `match` lets the matcher read it, `public` lets other people see it. Both start off.
 * @typedef {{ id: string, adult: boolean, intimacyOptIn: boolean, fields: Record<string, Field> }} CompatProfile
 */

const INTIMACY_QUESTIONS = /** @type {{ id: string, group: string, kind: string, options?: { value: string }[], optionsFrom?: string }[]} */ (INTIMACY.questions);

/** @param {{ options?: { value: string }[], optionsFrom?: string }} question */
function optionValues(question) {
  const source = question.optionsFrom ? INTIMACY_QUESTIONS.find((other) => other.id === question.optionsFrom) : question;
  return (source?.options ?? []).map((option) => option.value);
}

/** @type {FieldDef[]} */
const DEFINITIONS = [
  ...FAVORITE_FIELDS.map((id) => ({ id, section: SECTION_FAVORITES, kind: KIND_LIST, options: [] })),
  { id: SHARED_TASTE_FIELD, section: SECTION_FAVORITES, kind: KIND_SINGLE, options: SHARED_TASTE_LEVELS },
  { id: TYPE_FIELD, section: SECTION_PERSONALITY, kind: KIND_SINGLE, options: TYPE_CODES },
  { id: WANT_TEMPERAMENTS_FIELD, section: SECTION_PERSONALITY, kind: KIND_MULTI, options: TEMPERAMENTS },
  ...INTIMACY_QUESTIONS.map((question) => ({
    id: question.id,
    section: SECTION_INTIMACY,
    kind: question.kind,
    group: question.group,
    options: question.kind === KIND_RATING ? RATINGS : optionValues(question),
  })),
];

/** Every field, by id. */
export const FIELDS = /** @type {Record<string, FieldDef>} */ (Object.fromEntries(DEFINITIONS.map((def) => [def.id, def])));
export const FIELD_IDS = DEFINITIONS.map((def) => def.id);
export const ACTIVITY_FIELDS = FIELD_IDS.filter((id) => id.startsWith(ACTIVITY_PREFIX));

/** @param {string} section */
export const fieldsIn = (section) => DEFINITIONS.filter((def) => def.section === section);

/**
 * A favorites list: trimmed, capped, no blanks and no repeats (ignoring case).
 * @param {unknown} value
 * @returns {string[]}
 */
function cleanList(value) {
  if (!Array.isArray(value)) return [];
  /** @type {string[]} */
  const kept = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const text = item.trim().replace(/\s+/g, ' ').slice(0, MAX_FAVORITE_LENGTH);
    if (!text || kept.some((other) => other.toLowerCase() === text.toLowerCase())) continue;
    kept.push(text);
    if (kept.length === MAX_FAVORITES) break;
  }
  return kept;
}

/**
 * The valid form of an answer, or undefined when there is nothing valid to keep. Always a fresh copy.
 * @param {FieldDef} def
 * @param {unknown} value
 * @returns {string | string[] | undefined}
 */
export function cleanValue(def, value) {
  if (def.kind === KIND_LIST) {
    const list = cleanList(value);
    return list.length ? list : undefined;
  }
  if (def.kind === KIND_MULTI) {
    if (!Array.isArray(value)) return undefined;
    const picked = def.options.filter((option) => value.includes(option));
    return picked.length ? picked : undefined;
  }
  return typeof value === 'string' && def.options.includes(value) ? value : undefined;
}

/**
 * Rebuilds a profile from untrusted data (storage, fixtures, a server): unknown fields are dropped, answers are
 * validated, and the two switches are on only when they are exactly `true`.
 * @param {any} raw
 * @returns {CompatProfile}
 */
export function sanitizeProfile(raw) {
  const adult = raw?.adult === true;
  /** @type {Record<string, Field>} */
  const fields = {};
  const source = raw?.fields && typeof raw.fields === 'object' ? raw.fields : {};
  for (const def of DEFINITIONS) {
    if (!Object.hasOwn(source, def.id)) continue;
    const value = cleanValue(def, source[def.id]?.value);
    if (value === undefined) continue;
    fields[def.id] = { value, match: source[def.id].match === true, public: source[def.id].public === true };
  }
  return { id: typeof raw?.id === 'string' ? raw.id : '', adult, intimacyOptIn: adult && raw?.intimacyOptIn === true, fields };
}
