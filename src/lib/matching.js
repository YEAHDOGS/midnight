// Who shows up in discovery, in what order, and who Connect picks in the demo. Pure functions over the simulated
// profiles (profiles.json); live matching happens on the server, behind connect() in src/live.js.

/** Free: how far to look. Sent to the live server as `scope`. */
export const SCOPES = ['city', 'country', 'global'];
/** Free: how to talk. Sent to the live server as `mode`. */
export const MODES = ['text', 'voice', 'video'];
/** Premium: who to meet. Simulated in the demo only, never sent to the live server. */
export const GENDERS = ['any', 'woman', 'man', 'nonbinary'];
export const ANY_GENDER = 'any';

const CITY_PLACE = 'city';
const COUNTRY_PLACE = 'country';

/**
 * @typedef {{ id: string, name: string, age: number, gender: string, place: string, city: string, country: string,
 *   online: boolean, modes: string[], bio: string, tags: string[], tint: number }} Profile
 * @typedef {{ name: string, city: string, country: string }} Me
 * @typedef {{ scope: string, mode: string, gender: string }} Filters
 */

const same = (/** @type {string} */ a, /** @type {string} */ b) => a.trim().toLowerCase() === b.trim().toLowerCase();

/**
 * Moves the simulated locals to wherever the visitor says they are, so City and Country scopes have someone in them.
 * Without a city or country the fixtures keep their own.
 * @param {Profile[]} fixtures
 * @param {Me} me
 * @param {{ somewhere: string, elsewhere: string }} labels city stand-ins, each with a {country} placeholder
 * @returns {Profile[]}
 */
export function localize(fixtures, me, labels) {
  return fixtures.map((profile) => {
    if (profile.place !== CITY_PLACE && profile.place !== COUNTRY_PLACE) return profile;
    const country = me.country || profile.country;
    if (profile.place === CITY_PLACE) {
      const fallback = me.country ? labels.somewhere.replace('{country}', me.country) : profile.city;
      return { ...profile, city: me.city || fallback, country };
    }
    const abroad = Boolean(me.country) && !same(me.country, profile.country);
    return { ...profile, city: abroad ? labels.elsewhere.replace('{country}', me.country) : profile.city, country };
  });
}

/**
 * @param {Profile} profile
 * @param {Filters} filters
 * @param {Me} me
 */
function fits(profile, filters, me) {
  if (!profile.modes.includes(filters.mode)) return false;
  if (filters.gender !== ANY_GENDER && profile.gender !== filters.gender) return false;
  if (filters.scope === 'global') return true;
  if (!same(profile.country, me.country)) return false;
  return filters.scope === 'country' || same(profile.city, me.city);
}

/**
 * The carousel's list: everyone who fits and hasn't been passed, online first, liked first within each group.
 * @param {Profile[]} profiles
 * @param {Filters} filters
 * @param {Me} me
 * @param {{ liked: string[], passed: string[] }} actions
 * @returns {Profile[]}
 */
export function discover(profiles, filters, me, actions) {
  const rank = (/** @type {Profile} */ profile) => (profile.online ? 0 : 2) + (actions.liked.includes(profile.id) ? 0 : 1);
  return profiles
    .filter((profile) => !actions.passed.includes(profile.id) && fits(profile, filters, me))
    .sort((a, b) => rank(a) - rank(b));
}

/**
 * Who Connect pairs you with in the demo: the selected profile when they are online, otherwise someone online,
 * liked profiles first. Null when nobody online fits.
 * @param {Profile[]} candidates the discover() list
 * @param {string | null} selectedId
 * @param {string[]} liked
 * @param {() => number} [random]
 * @returns {Profile | null}
 */
export function pickMatch(candidates, selectedId, liked, random = Math.random) {
  const online = candidates.filter((profile) => profile.online);
  if (!online.length) return null;
  const selected = online.find((profile) => profile.id === selectedId);
  if (selected) return selected;
  const favorites = online.filter((profile) => liked.includes(profile.id));
  const pool = favorites.length ? favorites : online;
  return pool[Math.floor(random() * pool.length)];
}
