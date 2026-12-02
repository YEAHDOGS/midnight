// The 18+ gate's rules: working out an age, and remembering the answer on this device (localStorage).
// The date of birth itself is never stored, only the outcome and when it happened.
export const MIN_AGE = 18;
/** Bump when the Terms, Privacy notice or Community rules change: everyone is asked to accept again. */
export const TERMS_VERSION = '2026-12-02';

const GATE_KEY = 'mn_gate';
const REPORTS_KEY = 'mn_reports';
const ACCEPTED = 'accepted';
const DENIED = 'denied';
// An under-18 answer closes the gate on this device for a day, so the date can't simply be retyped
const DENIAL_MS = 24 * 60 * 60 * 1000;
const OLDEST_AGE = 120;
const MAX_REPORTS = 20;
export const MAX_REPORT_LENGTH = 500;

/** @typedef {{ status: 'open' | 'accepted' | 'denied', at: number }} GateState */

/**
 * Turns the three typed fields into a real calendar date, or null (letters, 31 February, the future, too long ago).
 * @param {string} day @param {string} month @param {string} year
 * @param {Date} [today]
 * @returns {Date | null}
 */
export function parseBirth(day, month, year, today = new Date()) {
  const [d, m, y] = [day, month, year].map((part) => (/^\d+$/.test(part.trim()) ? Number(part) : NaN));
  if (![d, m, y].every(Number.isInteger)) return null;
  const birth = new Date(y, m - 1, d);
  // An impossible date rolls over (31 February becomes 3 March); a real one comes back unchanged
  if (birth.getFullYear() !== y || birth.getMonth() !== m - 1 || birth.getDate() !== d) return null;
  if (birth > today || y < today.getFullYear() - OLDEST_AGE) return null;
  return birth;
}

/**
 * Full years lived: the birthday itself counts, the day before does not.
 * @param {Date} birth
 * @param {Date} [today]
 */
export function ageOn(birth, today = new Date()) {
  const hadBirthday = today.getMonth() > birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() >= birth.getDate());
  return today.getFullYear() - birth.getFullYear() - (hadBirthday ? 0 : 1);
}

/**
 * What this device remembers. Acceptance of older terms, and a denial that has run out, count as never asked.
 * @param {number} [now]
 * @returns {GateState}
 */
export function readGate(now = Date.now()) {
  const open = /** @type {GateState} */ ({ status: 'open', at: 0 });
  try {
    const saved = JSON.parse(localStorage.getItem(GATE_KEY) ?? 'null');
    const at = Number(saved?.at) || 0;
    if (saved?.status === ACCEPTED && saved.version === TERMS_VERSION) return { status: ACCEPTED, at };
    if (saved?.status === DENIED && now - at < DENIAL_MS) return { status: DENIED, at };
    return open;
  } catch {
    return open;
  }
}

/**
 * Records the outcome. With storage blocked the answer still holds for this visit, and is asked again next time.
 * @param {'accepted' | 'denied'} status
 * @returns {GateState}
 */
export function saveGate(status) {
  const at = Date.now();
  try {
    localStorage.setItem(GATE_KEY, JSON.stringify({ status, at, version: TERMS_VERSION }));
  } catch {
    // Storage blocked or full
  }
  return { status, at };
}

/** Withdraws acceptance: the gate is shown again. */
export function clearGate() {
  try {
    localStorage.removeItem(GATE_KEY);
  } catch {
    // Storage blocked: nothing was saved to clear
  }
}

/**
 * Keeps a report on this device, newest last. Nothing is sent anywhere.
 * @param {string} reason @param {string} details
 * @returns {boolean} false when the device refused to store it
 */
export function saveReport(reason, details) {
  try {
    const saved = JSON.parse(localStorage.getItem(REPORTS_KEY) ?? '[]');
    const reports = Array.isArray(saved) ? saved : [];
    reports.push({ reason, details: details.trim().slice(0, MAX_REPORT_LENGTH), at: Date.now() });
    localStorage.setItem(REPORTS_KEY, JSON.stringify(reports.slice(-MAX_REPORTS)));
    return true;
  } catch {
    return false;
  }
}
