// Small text helpers shared by the profile components.

const MS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const PLACEHOLDER = /\{(\w+)\}/g;

/**
 * Fills `{name}` placeholders in a string from strings.json.
 * @param {string} text @param {Record<string, string|number>} values
 */
export function fill(text, values) {
  return text.replace(PLACEHOLDER, (match, key) => (key in values ? String(values[key]) : match));
}

/** Milliseconds as m:ss. @param {number|null|undefined} ms */
export function formatDuration(ms) {
  const seconds = Math.round((ms ?? 0) / MS_PER_SECOND);
  return `${Math.floor(seconds / SECONDS_PER_MINUTE)}:${String(seconds % SECONDS_PER_MINUTE).padStart(2, '0')}`;
}
