// Reciprocal matching: who fits you AND whom you fit. Pure functions, no storage and no network.
// The matcher reads only what each person switched on for matching (privacy.js matchingView), and what it hands
// back names only what the other person made public. A private answer can raise or lower a rank, but it is never
// returned, and a person hidden by a hard limit simply is not in the list.
import {
  ACTIVITY_FIELDS, FAVORITE_FIELDS, RATING_CURIOUS, RATING_LIKE, RATING_LIMIT, RATING_NEED, RATING_NO,
  SHARED_TASTE_FIELD, TYPE_FIELD, WANT_TEMPERAMENTS_FIELD, sanitizeProfile,
} from './fields.js';
import { temperamentOf, typeAffinity } from './personality.js';
import { matchingView, projectPublic } from './privacy.js';

/** @typedef {Record<string, any>} View a matchingView(): field id -> answer */
/** @typedef {{ code: string, field: string, values: string[] }} Reason */
/** @typedef {{ id: string, band: string, reasons: Reason[], score?: number }} Match */

export const BAND_HIGH = 'high';
export const BAND_GOOD = 'good';
export const BAND_SOME = 'some';
export const BAND_LOW = 'low';
// Lowest reciprocal score for each band, best first. Only the band is meant for display: a coarse label gives
// away far less about someone's private answers than an exact number would.
const BANDS = [[BAND_HIGH, 0.72], [BAND_GOOD, 0.6], [BAND_SOME, 0.48], [BAND_LOW, 0]];

export const REASON_SHARED = 'shared';
export const REASON_TYPE = 'type';
export const REASON_ROLE = 'role';
export const REASON_INTEREST = 'interest';
const MAX_REASONS = 6;

export const BLOCK_HARD_LIMIT = 'hard-limit';
export const BLOCK_ROLE = 'role';
export const BLOCK_EXPERIENCE = 'experience';

const ROLE_FIELD = 'int.role';
const EXPERIENCE_FIELD = 'int.experience';
const PACE_FIELD = 'int.pace';
const WANT_ROLES_FIELD = 'want.roles';
const WANT_EXPERIENCE_FIELD = 'want.experience';
const WANT_PACE_FIELD = 'want.pace';
const PACES = ['slow', 'steady', 'direct'];
const SAME_CHOICE_FIELDS = ['int.negotiation', 'int.safeword', 'int.checkins'];
const OVERLAP_FIELDS = ['int.dynamic', 'int.aftercare', 'int.boundaries'];
const SHAREABLE_FIELDS = [...FAVORITE_FIELDS, ...OVERLAP_FIELDS];

// How much each part of a profile counts toward a direction's score
const WEIGHT_FAVORITES = 1;
const WEIGHT_PERSONALITY = 1;
const WEIGHT_ROLE = 1.5;
const WEIGHT_INTERESTS = 2;
const WEIGHT_STYLE = 1;
const WEIGHT_WANTS = 1.5;
const TASTE_WEIGHTS = /** @type {Record<string, number>} */ ({ low: 0.4, some: 1, high: 2 });
// With less than this much weight of evidence, a score is pulled toward NEUTRAL: little in common to compare
// should read as "unknown", not as a strong match or a poor one.
const FULL_EVIDENCE = 3;
const NEUTRAL = 0.5;

const NO_SHARED_FAVORITES = 0.25;
const SHARED_FAVORITES_BASE = 0.5;
const DIFFERENT_CHOICE = 0.45;
const NO_OVERLAP = 0.3;
const WANT_MISSED = 0.2;
const PACE_BY_DISTANCE = [1, 0.6, 0.2];
const GOOD_TYPE_AFFINITY = 0.7;
const GOOD_ROLE_FIT = 0.85;
const DEFAULT_ROLE_FIT = 0.2;
const EXPLORING_ROLE = 'exploring';
const EXPLORING_ROLE_FIT = 0.6;
// How well two roles suit each other, keyed "a|b" in alphabetical order
const ROLE_FIT = /** @type {Record<string, number>} */ ({
  'dominant|submissive': 1, 'bottom|top': 1, 'vanilla|vanilla': 1,
  'dominant|switch': 0.85, 'submissive|switch': 0.85, 'switch|switch': 0.85,
  'top|versatile': 0.85, 'bottom|versatile': 0.85, 'versatile|versatile': 0.85,
  'bottom|dominant': 0.8, 'submissive|top': 0.8,
  'switch|versatile': 0.7, 'switch|top': 0.7, 'bottom|switch': 0.7, 'dominant|versatile': 0.7, 'submissive|versatile': 0.7,
});
const POSITIVE_RATINGS = [RATING_NEED, RATING_LIKE, RATING_CURIOUS];
// How two ratings of the same interest sit together, keyed "a|b" in RATING_ORDER. need|limit never scores: it blocks.
const RATING_ORDER = [RATING_NEED, RATING_LIKE, RATING_CURIOUS, RATING_NO, RATING_LIMIT];
const RATING_FIT = /** @type {Record<string, number>} */ ({
  'need|need': 1, 'need|like': 0.9, 'need|curious': 0.7, 'need|no': 0.1,
  'like|like': 0.9, 'like|curious': 0.7, 'like|no': 0.3, 'like|limit': 0.1,
  'curious|curious': 0.7, 'curious|no': 0.4, 'curious|limit': 0.3,
  'no|no': 0.6, 'no|limit': 0.7, 'limit|limit': 0.8,
});

/** A title as typed by two different people: case, punctuation and a leading article should not matter. */
const titleKey = (/** @type {string} */ title) => title.toLowerCase().replace(/^(the|a|an)\s+/, '').replace(/[^\p{L}\p{N}]+/gu, '');
const mean = (/** @type {number[]} */ numbers) => numbers.reduce((sum, number) => sum + number, 0) / numbers.length;

/**
 * The entries of `theirs` that also appear in `mine`, in their spelling.
 * @param {string[]} mine
 * @param {string[]} theirs
 */
function sharedItems(mine, theirs) {
  const keys = mine.map(titleKey);
  return theirs.filter((item) => keys.includes(titleKey(item)));
}

/**
 * @param {string} a
 * @param {string} b
 */
function roleFit(a, b) {
  if (a === EXPLORING_ROLE || b === EXPLORING_ROLE) return EXPLORING_ROLE_FIT;
  return ROLE_FIT[[a, b].sort().join('|')] ?? DEFAULT_ROLE_FIT;
}

/**
 * @param {string} a
 * @param {string} b
 */
function ratingFit(a, b) {
  const [first, second] = [a, b].sort((x, y) => RATING_ORDER.indexOf(x) - RATING_ORDER.indexOf(y));
  return RATING_FIT[`${first}|${second}`] ?? 0;
}

/**
 * Why these two must not be shown to each other, or '' when nothing stands in the way. Symmetric.
 * @param {View} a
 * @param {View} b
 */
function blockReason(a, b) {
  for (const id of ACTIVITY_FIELDS) {
    if ((a[id] === RATING_LIMIT && b[id] === RATING_NEED) || (a[id] === RATING_NEED && b[id] === RATING_LIMIT)) return BLOCK_HARD_LIMIT;
  }
  for (const [wanter, other] of [[a, b], [b, a]]) {
    if (wanter[WANT_ROLES_FIELD] && other[ROLE_FIELD] && !wanter[WANT_ROLES_FIELD].includes(other[ROLE_FIELD])) return BLOCK_ROLE;
    if (wanter[WANT_EXPERIENCE_FIELD] && other[EXPERIENCE_FIELD] && !wanter[WANT_EXPERIENCE_FIELD].includes(other[EXPERIENCE_FIELD])) return BLOCK_EXPERIENCE;
  }
  return '';
}

/**
 * The parts of a score that are the same from both sides. Each is 0 to 1, or null when the two have nothing to compare.
 * @param {View} a
 * @param {View} b
 */
function sharedGround(a, b) {
  const favorites = FAVORITE_FIELDS.filter((id) => a[id] && b[id]).map((id) => {
    const shared = sharedItems(a[id], b[id]).length;
    return shared ? SHARED_FAVORITES_BASE + (1 - SHARED_FAVORITES_BASE) * shared / Math.min(a[id].length, b[id].length) : NO_SHARED_FAVORITES;
  });
  const interests = ACTIVITY_FIELDS.filter((id) => a[id] && b[id]).map((id) => ratingFit(a[id], b[id]));
  const style = [
    ...SAME_CHOICE_FIELDS.filter((id) => a[id] && b[id]).map((id) => (a[id] === b[id] ? 1 : DIFFERENT_CHOICE)),
    ...OVERLAP_FIELDS.filter((id) => a[id] && b[id]).map((id) => {
      const shared = sharedItems(a[id], b[id]).length;
      return shared ? NO_OVERLAP + (1 - NO_OVERLAP) * shared / Math.min(a[id].length, b[id].length) : NO_OVERLAP;
    }),
  ];
  if (a[PACE_FIELD] && b[PACE_FIELD]) style.push(PACE_BY_DISTANCE[Math.abs(PACES.indexOf(a[PACE_FIELD]) - PACES.indexOf(b[PACE_FIELD]))]);
  return {
    favorites: favorites.length ? mean(favorites) : null,
    personality: typeAffinity(a[TYPE_FIELD], b[TYPE_FIELD]),
    role: a[ROLE_FIELD] && b[ROLE_FIELD] ? roleFit(a[ROLE_FIELD], b[ROLE_FIELD]) : null,
    interests: interests.length ? mean(interests) : null,
    style: style.length ? mean(style) : null,
  };
}

/**
 * How well `them` meets what `me` asked for in a partner, 0 to 1, or null when `me` asked for nothing comparable.
 * @param {View} me
 * @param {View} them
 */
function wantsMet(me, them) {
  const temperament = temperamentOf(them[TYPE_FIELD]);
  const checks = [
    [me[WANT_ROLES_FIELD], them[ROLE_FIELD]],
    [me[WANT_EXPERIENCE_FIELD], them[EXPERIENCE_FIELD]],
    [me[WANT_PACE_FIELD], them[PACE_FIELD]],
    [me[WANT_TEMPERAMENTS_FIELD], temperament],
  ].filter(([wanted, actual]) => wanted && actual);
  return checks.length ? mean(checks.map(([wanted, actual]) => (wanted.includes(actual) ? 1 : WANT_MISSED))) : null;
}

/**
 * One direction's score: how good `them` looks from where `me` stands.
 * @param {ReturnType<typeof sharedGround>} ground
 * @param {View} me
 * @param {View} them
 */
function directionScore(ground, me, them) {
  const parts = /** @type {[number | null, number][]} */ ([
    [ground.favorites, WEIGHT_FAVORITES * (TASTE_WEIGHTS[me[SHARED_TASTE_FIELD]] ?? TASTE_WEIGHTS.some)],
    [ground.personality, WEIGHT_PERSONALITY],
    [ground.role, WEIGHT_ROLE],
    [ground.interests, WEIGHT_INTERESTS],
    [ground.style, WEIGHT_STYLE],
    [wantsMet(me, them), WEIGHT_WANTS],
  ]).filter(([score]) => score !== null);
  const evidence = parts.reduce((sum, [, weight]) => sum + weight, 0);
  if (!evidence) return NEUTRAL;
  const average = parts.reduce((sum, [score, weight]) => sum + /** @type {number} */ (score) * weight, 0) / evidence;
  return NEUTRAL + (average - NEUTRAL) * Math.min(1, evidence / FULL_EVIDENCE);
}

/**
 * Compares two people in both directions. The result is the same whichever one is passed first.
 * For matching code and tests only: `blocked` and the exact scores reveal private answers, so never show them.
 * @param {any} a a CompatProfile
 * @param {any} b a CompatProfile
 * @returns {{ ok: boolean, blocked: string, score: number, forward: number, backward: number }} forward is how b
 *   looks to a, backward how a looks to b, score their harmonic mean, so a one-sided fit ranks low
 */
export function evaluatePair(a, b) {
  const viewA = matchingView(a);
  const viewB = matchingView(b);
  const blocked = blockReason(viewA, viewB);
  if (blocked) return { ok: false, blocked, score: 0, forward: 0, backward: 0 };
  const ground = sharedGround(viewA, viewB);
  const forward = directionScore(ground, viewA, viewB);
  const backward = directionScore(ground, viewB, viewA);
  const total = forward + backward;
  return { ok: true, blocked: '', score: total ? 2 * forward * backward / total : 0, forward, backward };
}

/**
 * What `me` may be told about why `them` ranked well: only answers `them` made public AND allowed in matching,
 * compared with what `me` allowed in matching.
 * @param {import('./fields.js').CompatProfile} me
 * @param {import('./fields.js').CompatProfile} them
 * @returns {Reason[]}
 */
function publicReasons(me, them) {
  const mine = matchingView(me);
  const used = matchingView(them);
  const shown = projectPublic(them, me).fields;
  const theirs = /** @type {View} */ (Object.fromEntries(Object.entries(shown).filter(([id]) => Object.hasOwn(used, id))));
  /** @type {Reason[]} */
  const reasons = [];
  for (const field of SHAREABLE_FIELDS) {
    const values = mine[field] && theirs[field] ? sharedItems(mine[field], theirs[field]) : [];
    if (values.length) reasons.push({ code: REASON_SHARED, field, values });
  }
  if ((typeAffinity(mine[TYPE_FIELD], theirs[TYPE_FIELD]) ?? 0) >= GOOD_TYPE_AFFINITY) reasons.push({ code: REASON_TYPE, field: TYPE_FIELD, values: [theirs[TYPE_FIELD]] });
  if (mine[ROLE_FIELD] && theirs[ROLE_FIELD] && roleFit(mine[ROLE_FIELD], theirs[ROLE_FIELD]) >= GOOD_ROLE_FIT) reasons.push({ code: REASON_ROLE, field: ROLE_FIELD, values: [theirs[ROLE_FIELD]] });
  for (const field of ACTIVITY_FIELDS) {
    if (POSITIVE_RATINGS.includes(mine[field]) && POSITIVE_RATINGS.includes(theirs[field])) reasons.push({ code: REASON_INTEREST, field, values: [theirs[field]] });
  }
  return reasons.slice(0, MAX_REASONS);
}

/**
 * Filters and ranks candidates for one person. Reciprocal: a candidate is dropped when either side's hard limits
 * or partner requirements rule the other out, and ranked by a score that needs both sides to fit.
 * @param {any} me a CompatProfile
 * @param {any[]} candidates CompatProfiles
 * @param {{ limit?: number, debug?: boolean }} [options] debug adds the exact score, for tests and tuning only
 * @returns {Match[]} best first; ties keep the order the candidates came in
 */
export function rankMatches(me, candidates, options = {}) {
  const self = sanitizeProfile(me);
  const scored = [];
  for (const candidate of candidates) {
    const other = sanitizeProfile(candidate);
    if (!other.id || other.id === self.id) continue;
    const result = evaluatePair(self, other);
    if (!result.ok) continue;
    scored.push({ other, score: result.score });
  }
  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, options.limit ?? scored.length).map(({ other, score }) => {
    const band = /** @type {[string, number]} */ (BANDS.find(([, floor]) => score >= /** @type {number} */ (floor)))[0];
    /** @type {Match} */
    const match = { id: other.id, band, reasons: publicReasons(self, other) };
    if (options.debug) match.score = score;
    return match;
  });
}
