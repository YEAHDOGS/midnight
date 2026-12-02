// The only two ways an answer leaves its owner's profile. Both are allow-lists built from the field registry:
// an answer is private until its owner switches it on, and the two switches are independent.
//   projectPublic() -> what another person may be shown   (needs `public`)
//   matchingView()  -> what the matcher may read          (needs `match`)
// The intimacy section has two extra locks: its owner must be an adult who opted in, and it is only ever shown
// to a viewer who is also an adult who opted in.
import { SECTION_INTIMACY, FIELDS, sanitizeProfile } from './fields.js';

/** @typedef {import('./fields.js').CompatProfile} CompatProfile */
/** @typedef {{ id: string, fields: Record<string, string | string[]> }} PublicProfile */

const SWITCH_PUBLIC = 'public';
const SWITCH_MATCH = 'match';

const copy = (/** @type {string | string[]} */ value) => (Array.isArray(value) ? [...value] : value);
const intimate = (/** @type {any} */ person) => person?.adult === true && person?.intimacyOptIn === true;

/**
 * @param {CompatProfile} profile already sanitized
 * @param {'public' | 'match'} flag
 * @param {boolean} intimacy whether the intimacy section may be included at all
 */
function pick(profile, flag, intimacy) {
  /** @type {Record<string, string | string[]>} */
  const fields = {};
  for (const [id, field] of Object.entries(profile.fields)) {
    if (field[flag] !== true) continue;
    if (FIELDS[id].section === SECTION_INTIMACY && !intimacy) continue;
    fields[id] = copy(field.value);
  }
  return fields;
}

/**
 * What `viewer` may see of `profile`: only the answers its owner made public, as fresh copies. Never includes the
 * switches themselves, private answers, or any hint that a private answer exists.
 * @param {any} profile
 * @param {{ adult?: boolean, intimacyOptIn?: boolean } | null} [viewer] without one, the intimacy section is withheld
 * @returns {PublicProfile}
 */
export function projectPublic(profile, viewer = null) {
  const owner = sanitizeProfile(profile);
  return { id: owner.id, fields: pick(owner, SWITCH_PUBLIC, intimate(owner) && intimate(viewer)) };
}

/**
 * What the matcher may read: only the answers switched on for matching. This is not a public view; it holds
 * answers their owner keeps private, so it must never be rendered, logged or returned to another person.
 * @param {any} profile
 * @returns {Record<string, string | string[]>}
 */
export function matchingView(profile) {
  const owner = sanitizeProfile(profile);
  return pick(owner, SWITCH_MATCH, intimate(owner));
}
