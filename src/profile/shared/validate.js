// Validation of the text half of a profile and of slot addresses. Shared by the Worker and the demo store.
import { BIO_MAX_LENGTH, INTEREST_MAX_LENGTH, MAX_INTERESTS, MEDIA_KINDS, NAME_MAX_LENGTH, SLOT_COUNTS } from './limits.js';
import { ERROR, ProfileError } from './errors.js';
import PROMPTS from './prompts.json';

const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
// Control characters and whitespace runs collapse to one space, so names and interests stay single-line
const UNSAFE_WHITESPACE = /[\u0000-\u001f\u007f\s]+/g;
// A bio keeps its line breaks; every other control character goes
const BIO_CONTROL_CHARACTERS = /[\u0000-\u0009\u000b-\u001f\u007f]/g;
const EXTRA_BLANK_LINES = /\n{3,}/g;
const SLOT_PATTERN = /^\d$/;
const PROMPT_IDS = new Set(PROMPTS.map((prompt) => prompt.id));

/** @param {string} message @param {string} field @returns {never} */
function invalid(message, field) {
  throw new ProfileError(STATUS_BAD_REQUEST, ERROR.INVALID_INPUT, message, { field });
}

/**
 * Cleans and bounds the editable text fields. Throws a ProfileError naming the first bad field.
 * @param {unknown} input untrusted JSON body
 * @returns {{name: string, bio: string, interests: string[]}}
 */
export function normalizeProfileText(input) {
  if (!input || typeof input !== 'object') invalid('Send the profile as a JSON object.', 'body');
  const { name, bio = '', interests = [] } = /** @type {Record<string, unknown>} */ (input);
  if (typeof name !== 'string') invalid('Add a name.', 'name');
  const cleanName = name.normalize('NFC').replace(UNSAFE_WHITESPACE, ' ').trim();
  if (!cleanName) invalid('Add a name.', 'name');
  if (cleanName.length > NAME_MAX_LENGTH) invalid(`Names can be up to ${NAME_MAX_LENGTH} characters.`, 'name');

  if (typeof bio !== 'string') invalid('The bio must be text.', 'bio');
  const cleanBio = bio.normalize('NFC').replace(/\r\n?/g, '\n').replace(BIO_CONTROL_CHARACTERS, '').replace(EXTRA_BLANK_LINES, '\n\n').trim();
  if (cleanBio.length > BIO_MAX_LENGTH) invalid(`Bios can be up to ${BIO_MAX_LENGTH} characters.`, 'bio');

  if (!Array.isArray(interests)) invalid('Interests must be a list.', 'interests');
  /** @type {Map<string, string>} */
  const unique = new Map();
  for (const interest of interests) {
    if (typeof interest !== 'string') invalid('Each interest must be text.', 'interests');
    const clean = interest.normalize('NFC').replace(UNSAFE_WHITESPACE, ' ').trim();
    if (!clean) continue;
    if (clean.length > INTEREST_MAX_LENGTH) invalid(`Each interest can be up to ${INTEREST_MAX_LENGTH} characters.`, 'interests');
    if (!unique.has(clean.toLowerCase())) unique.set(clean.toLowerCase(), clean);
  }
  if (unique.size > MAX_INTERESTS) invalid(`Add up to ${MAX_INTERESTS} interests.`, 'interests');
  return { name: cleanName, bio: cleanBio, interests: [...unique.values()] };
}

/**
 * Checks a media address from a URL or a method call.
 * @param {unknown} kind @param {unknown} slot
 * @returns {{kind: 'photo'|'video'|'audio', slot: number}}
 */
export function parseSlot(kind, slot) {
  if (!MEDIA_KINDS.includes(/** @type {string} */ (kind))) throw new ProfileError(STATUS_NOT_FOUND, ERROR.NOT_FOUND, 'Unknown media kind.');
  const index = SLOT_PATTERN.test(String(slot)) ? Number(slot) : -1;
  const count = SLOT_COUNTS[/** @type {'photo'|'video'|'audio'} */ (kind)];
  if (index < 0 || index >= count) throw new ProfileError(STATUS_BAD_REQUEST, ERROR.INVALID_SLOT, `A profile holds ${count} of these. Replace or delete one first.`);
  return { kind: /** @type {'photo'|'video'|'audio'} */ (kind), slot: index };
}

/** A voice answer always belongs to one listed question. @param {unknown} promptId @returns {string} */
export function parsePromptId(promptId) {
  if (typeof promptId !== 'string' || !PROMPT_IDS.has(promptId)) throw new ProfileError(STATUS_BAD_REQUEST, ERROR.INVALID_PROMPT, 'Pick a question for this answer.');
  return promptId;
}
