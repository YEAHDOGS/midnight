// Synthetic compatibility profiles for the demo. Nobody here is real: every answer is drawn from the option lists
// by a random generator seeded with the profile's id, so the same id always gets the same answers and nothing is
// stored or fetched. Works for any id, including the simulated people in src/lib/profiles.json.
import POOLS from './demo-pools.json';
import {
  FAVORITE_FIELDS, FIELDS, KIND_LIST, KIND_MULTI, KIND_RATING, MAX_FAVORITES, SECTION_INTIMACY, sanitizeProfile,
} from './fields.js';

// Chances, per profile or per field
const INTIMACY_OPT_IN_CHANCE = 0.7;
const ANSWER_CHANCE = 0.75;
const MATCH_CHANCE = 0.85;
const PUBLIC_CHANCE = 0.5;
// The intimacy section is shared less freely than favorite films, as it would be among real people
const INTIMATE_PUBLIC_CHANCE = 0.3;
const MIN_FAVORITES = 2;
const MAX_PICKS = 3;
// Synthetic people lean toward milder ratings: the option list is sampled with these weights (need .. limit)
const RATING_WEIGHTS = [1, 4, 4, 2, 1];
const HASH_SEED = 2166136261;
const HASH_PRIME = 16777619;
// mulberry32's step and the size of its 32-bit output
const GENERATOR_STEP = 0x6d2b79f5;
const GENERATOR_RANGE = 4294967296;

/** A small seeded generator (mulberry32 over an FNV-1a hash of the id): returns numbers in [0, 1). */
function seeded(/** @type {string} */ id) {
  let state = HASH_SEED;
  for (const char of id) state = Math.imul(state ^ char.charCodeAt(0), HASH_PRIME);
  return () => {
    state = (state + GENERATOR_STEP) | 0;
    let mixed = Math.imul(state ^ (state >>> 15), 1 | state);
    mixed = (mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed)) ^ mixed;
    return ((mixed ^ (mixed >>> 14)) >>> 0) / GENERATOR_RANGE;
  };
}

/**
 * @param {() => number} random
 * @param {string[]} options
 * @param {number} count
 */
function sample(random, options, count) {
  const left = [...options];
  const picked = [];
  while (picked.length < count && left.length) picked.push(left.splice(Math.floor(random() * left.length), 1)[0]);
  return picked;
}

/**
 * @param {() => number} random
 * @param {string[]} options
 * @param {number[]} weights
 */
function weighted(random, options, weights) {
  let roll = random() * weights.reduce((sum, weight) => sum + weight, 0);
  return options[Math.max(0, weights.findIndex((weight) => (roll -= weight) < 0))];
}

/**
 * @param {string} id any profile id
 * @returns {import('./fields.js').CompatProfile} a synthetic adult with a plausible mix of answers and privacy switches
 */
export function demoCompatProfile(id) {
  const random = seeded(id);
  const intimacyOptIn = random() < INTIMACY_OPT_IN_CHANCE;
  /** @type {Record<string, import('./fields.js').Field>} */
  const fields = {};
  for (const def of Object.values(FIELDS)) {
    const intimate = def.section === SECTION_INTIMACY;
    if (intimate && !intimacyOptIn) continue;
    const favorite = FAVORITE_FIELDS.includes(def.id);
    if (!favorite && random() > ANSWER_CHANCE) continue;
    let value;
    if (def.kind === KIND_LIST) value = sample(random, /** @type {Record<string, string[]>} */ (POOLS)[def.id], MIN_FAVORITES + Math.floor(random() * (MAX_FAVORITES - MIN_FAVORITES + 1)));
    else if (def.kind === KIND_MULTI) value = sample(random, def.options, 1 + Math.floor(random() * MAX_PICKS));
    else if (def.kind === KIND_RATING) value = weighted(random, def.options, RATING_WEIGHTS);
    else value = def.options[Math.floor(random() * def.options.length)];
    fields[def.id] = { value, match: random() < MATCH_CHANCE, public: random() < (intimate ? INTIMATE_PUBLIC_CHANCE : PUBLIC_CHANCE) };
  }
  return sanitizeProfile({ id, adult: true, intimacyOptIn, fields });
}
