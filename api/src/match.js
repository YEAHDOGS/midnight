// Pure matchmaking rules shared by the Worker entry and the Lobby Durable Object.

export const SCOPE_CITY = 'city';
export const SCOPE_COUNTRY = 'country';
export const SCOPE_GLOBAL = 'global';
export const DEFAULT_MODE = 'text';
export const DEFAULT_NAME = 'Stranger';
const SCOPES = [SCOPE_CITY, SCOPE_COUNTRY, SCOPE_GLOBAL];
const MAX_NAME_LENGTH = 32;
const MAX_CITY_LENGTH = 64;
const MAX_MODE_LENGTH = 16;
const COUNTRY_PATTERN = /^[A-Z]{2}$/;
const MODE_PATTERN = /^[a-z0-9-]+$/;
// Control characters and whitespace runs collapse to one space so names and cities stay single-line
const UNSAFE_WHITESPACE = /[\u0000-\u001f\u007f\s]+/g;

/**
 * @typedef {object} Seeker
 * @property {string} name display name shown to the peer
 * @property {string} city display city shown to the peer, '' when unknown
 * @property {string} country ISO 3166-1 alpha-2 code, '' when unknown; never sent to the peer
 * @property {'city'|'country'|'global'} scope how far away a peer may be
 * @property {string} mode modality token; only equal modes are paired
 */

/** @param {unknown} value @param {number} maxLength */
function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  return value.replace(UNSAFE_WHITESPACE, ' ').trim().slice(0, maxLength).trim();
}

/**
 * Builds a validated seeker from untrusted client input, falling back to Cloudflare's approximate location.
 * A country that is not a two-letter code is ignored. A scope the known location cannot satisfy widens: city -> country -> global.
 * @param {{name?: unknown, city?: unknown, country?: unknown, scope?: unknown, mode?: unknown}} input
 * @param {{city?: string, country?: string}} [geo] approximate location from `request.cf`
 * @returns {Seeker}
 */
export function normalizeSeeker(input, geo = {}) {
  const explicitCity = cleanText(input.city, MAX_CITY_LENGTH);
  const explicitCountry = cleanText(input.country, MAX_CITY_LENGTH).toUpperCase();
  const geoCountry = cleanText(geo.country, MAX_CITY_LENGTH).toUpperCase();
  const country = [explicitCountry, geoCountry].find((code) => COUNTRY_PATTERN.test(code)) ?? '';
  // Cloudflare's city belongs to Cloudflare's country, so it is dropped when the client names another country
  const geoCity = country === geoCountry ? cleanText(geo.city, MAX_CITY_LENGTH) : '';
  const city = explicitCity || geoCity;
  const mode = cleanText(input.mode, MAX_MODE_LENGTH).toLowerCase();
  let scope = SCOPES.includes(/** @type {string} */ (input.scope)) ? /** @type {Seeker['scope']} */ (input.scope) : SCOPE_CITY;
  if (scope === SCOPE_CITY && !city) scope = SCOPE_COUNTRY;
  if (scope !== SCOPE_GLOBAL && !country) scope = SCOPE_GLOBAL;
  return {
    name: cleanText(input.name, MAX_NAME_LENGTH) || DEFAULT_NAME,
    city,
    country,
    scope,
    mode: MODE_PATTERN.test(mode) ? mode : DEFAULT_MODE,
  };
}

/** True when `other` is inside `seeker`'s scope. @param {Seeker} seeker @param {Seeker} other */
function accepts(seeker, other) {
  if (seeker.scope === SCOPE_GLOBAL) return true;
  if (seeker.country !== other.country) return false;
  return seeker.scope === SCOPE_COUNTRY || seeker.city.toLowerCase() === other.city.toLowerCase();
}

/** Two seekers pair only when the modality is equal and each is inside the other's scope. @param {Seeker} a @param {Seeker} b */
export function isCompatible(a, b) {
  return a.mode === b.mode && accepts(a, b) && accepts(b, a);
}
