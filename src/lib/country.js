// The live server only understands ISO 3166-1 alpha-2 country codes (api/src/match.js). People type "Portugal".
// The browser already knows every region's name, so this turns either a name or a code into a code, with no list to ship.

const CODE_PATTERN = /^[A-Za-z]{2}$/;
const FIRST_LETTER = 65;
const LETTER_COUNT = 26;
const FALLBACK_LOCALE = 'en';

/** @type {Map<string, string> | null} lowercased region name -> code, built on first use */
let codesByName = null;

/** @returns {Map<string, string>} */
function buildNames() {
  const names = new Map();
  try {
    // English last, so a visitor's own language wins where two languages share a name
    const displays = [FALLBACK_LOCALE, ...navigator.languages].map((locale) => new Intl.DisplayNames([locale], { type: 'region', fallback: 'none' }));
    for (let first = 0; first < LETTER_COUNT; first += 1) {
      for (let second = 0; second < LETTER_COUNT; second += 1) {
        const code = String.fromCharCode(FIRST_LETTER + first, FIRST_LETTER + second);
        for (const display of displays) {
          const name = display.of(code);
          if (name) names.set(name.toLowerCase(), code);
        }
      }
    }
  } catch {
    // No Intl.DisplayNames: only two-letter codes are understood, and the server falls back to its own location
  }
  return names;
}

/**
 * @param {string} text a country as typed: a name in the visitor's language or English, or a two-letter code
 * @returns {string} the alpha-2 code, or '' when it isn't recognized (the server then uses its approximate location)
 */
export function countryCode(text) {
  const value = text.trim();
  if (!value) return '';
  codesByName ??= buildNames();
  const named = codesByName.get(value.toLowerCase());
  if (named) return named;
  return CODE_PATTERN.test(value) ? value.toUpperCase() : '';
}
