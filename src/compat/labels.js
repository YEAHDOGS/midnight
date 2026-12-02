// Display names for fields and their answers, from the string files beside this module.
import INTIMACY from './intimacy.json';
import PERSONALITY from './personality.json';
import TEXT from './text.json';
import { FIELDS, KIND_RATING, SHARED_TASTE_FIELD, TYPE_FIELD, WANT_TEMPERAMENTS_FIELD } from './fields.js';

/** @typedef {{ value: string, label: string }} Option */
/** @typedef {{ id: string, group: string, kind: string, label: string, hint?: string, options?: Option[], optionsFrom?: string }} IntimacyQuestion */

export const INTIMACY_QUESTIONS = /** @type {IntimacyQuestion[]} */ (INTIMACY.questions);
export const INTIMACY_GROUPS = INTIMACY.groups;
export const RATING_OPTIONS = INTIMACY.ratings;

const TYPES = /** @type {Record<string, { name: string, blurb: string }>} */ (PERSONALITY.types);
const TEMPERAMENT_INFO = /** @type {Record<string, { name: string, blurb: string }>} */ (PERSONALITY.temperaments);
const FIELD_LABELS = /** @type {Record<string, string>} */ (TEXT.fields);
const TASTE_LABELS = /** @type {Record<string, string>} */ (TEXT.sharedTaste);

/** @param {string} id a field id */
export function fieldLabel(id) {
  return FIELD_LABELS[id] ?? INTIMACY_QUESTIONS.find((question) => question.id === id)?.label ?? id;
}

/**
 * The choices for a field, with labels. Empty for free-text lists.
 * @param {string} id
 * @returns {Option[]}
 */
export function fieldOptions(id) {
  if (id === TYPE_FIELD) return FIELDS[id].options.map((value) => ({ value, label: `${value} · ${TYPES[value].name}` }));
  if (id === WANT_TEMPERAMENTS_FIELD) return FIELDS[id].options.map((value) => ({ value, label: TEMPERAMENT_INFO[value].name }));
  if (id === SHARED_TASTE_FIELD) return FIELDS[id].options.map((value) => ({ value, label: TASTE_LABELS[value] }));
  if (FIELDS[id]?.kind === KIND_RATING) return RATING_OPTIONS;
  const question = INTIMACY_QUESTIONS.find((other) => other.id === id);
  const source = question?.optionsFrom ? INTIMACY_QUESTIONS.find((other) => other.id === question.optionsFrom) : question;
  return source?.options ?? [];
}

/**
 * An answer as display text, one entry per chosen item.
 * @param {string} id
 * @param {string | string[]} value
 * @returns {string[]}
 */
export function valueLabels(id, value) {
  const options = fieldOptions(id);
  return [value].flat().map((item) => options.find((option) => option.value === item)?.label ?? item);
}

/** @param {string} code a type code, e.g. INFP */
export const typeInfo = (code) => TYPES[code] ?? null;
/** @param {string} id a temperament id, e.g. guardian */
export const temperamentInfo = (id) => TEMPERAMENT_INFO[id] ?? null;
