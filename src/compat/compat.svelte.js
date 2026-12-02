// The visitor's own compatibility profile: favorites, the personality quiz and the optional intimacy section,
// each answer with its two switches. Kept on this device only (localStorage); nothing here uses the network.
import { demoCompatProfile } from './demoProfiles.js';
import { FIELDS, SECTION_INTIMACY, TYPE_FIELD, cleanValue, fieldsIn, sanitizeProfile } from './fields.js';
import { rankMatches } from './match.js';
import { ANSWER_MAX, ANSWER_MIN, QUESTIONS, scoreQuiz } from './personality.js';
import { projectPublic } from './privacy.js';

const STORAGE_KEY = 'mn_compat';
const OWN_ID = 'me';
/** Every new answer starts private and unused: its owner turns each switch on separately. */
const PRIVATE_SWITCHES = { match: false, public: false };

/** @typedef {import('./fields.js').CompatProfile} CompatProfile */
/** @typedef {Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>} Store */

export class Compat {
  /** @type {CompatProfile} */
  profile = $state(sanitizeProfile({ id: OWN_ID }));
  /** @type {Record<string, number>} quiz answers by question id. Always private: only the resulting type is a field. */
  quiz = $state({});

  /** @type {Store | null} */
  #storage;

  quizResult = $derived(scoreQuiz(this.quiz));
  /** Exactly what another opted-in adult would be shown. */
  publicView = $derived(projectPublic(this.profile, { adult: true, intimacyOptIn: true }));
  /** The intimacy section is filled in, matched on and shown only while this is true. */
  intimacyOpen = $derived(this.profile.adult && this.profile.intimacyOptIn);

  /** @param {{ storage?: Store | null }} [options] pass `storage: null` to keep everything in memory */
  constructor(options = {}) {
    this.#storage = options.storage === undefined ? globalThis.localStorage ?? null : options.storage;
    try {
      const saved = JSON.parse(this.#storage?.getItem(STORAGE_KEY) ?? 'null');
      if (!saved || typeof saved !== 'object') return;
      this.profile = sanitizeProfile({ ...saved.profile, id: OWN_ID });
      const answers = saved.quiz && typeof saved.quiz === 'object' ? saved.quiz : {};
      this.quiz = Object.fromEntries(QUESTIONS.filter((question) => Number.isInteger(answers[question.id]) && answers[question.id] >= ANSWER_MIN && answers[question.id] <= ANSWER_MAX)
        .map((question) => [question.id, answers[question.id]]));
    } catch {
      // Storage blocked or damaged: start empty
    }
  }

  #save() {
    try {
      this.#storage?.setItem(STORAGE_KEY, JSON.stringify({ profile: this.profile, quiz: this.quiz }));
    } catch {
      // Storage blocked or full: answers still work for this visit
    }
  }

  /**
   * Sets or clears one answer. A new answer starts private; an existing one keeps its switches.
   * @param {string} id a field id from fields.js
   * @param {unknown} value an invalid or empty value clears the answer and its switches
   */
  setValue(id, value) {
    const def = FIELDS[id];
    if (!def || (def.section === SECTION_INTIMACY && !this.intimacyOpen)) return;
    const cleaned = cleanValue(def, value);
    const fields = { ...this.profile.fields };
    if (cleaned === undefined) delete fields[id];
    else fields[id] = { ...PRIVATE_SWITCHES, ...fields[id], value: cleaned };
    this.profile = { ...this.profile, fields };
    this.#save();
  }

  /**
   * @param {string} id
   * @param {{ match?: boolean, public?: boolean }} change either switch, independently
   */
  setPrivacy(id, change) {
    const field = this.profile.fields[id];
    if (!field) return;
    const next = { value: field.value, match: (change.match ?? field.match) === true, public: (change.public ?? field.public) === true };
    this.profile = { ...this.profile, fields: { ...this.profile.fields, [id]: next } };
    this.#save();
  }

  /**
   * Flips one switch for every answered field in a section.
   * @param {string} section
   * @param {{ match?: boolean, public?: boolean }} change
   */
  setSectionPrivacy(section, change) {
    const fields = { ...this.profile.fields };
    for (const def of fieldsIn(section)) {
      if (!fields[def.id]) continue;
      fields[def.id] = { value: fields[def.id].value, match: (change.match ?? fields[def.id].match) === true, public: (change.public ?? fields[def.id].public) === true };
    }
    this.profile = { ...this.profile, fields };
    this.#save();
  }

  /**
   * Opens or closes the intimacy section. Opening needs the visitor to confirm they are an adult. Closing takes
   * the whole section out of matching and out of public view at once, but keeps the answers for next time.
   * @param {boolean} open
   * @param {boolean} [adult] the visitor's own confirmation that they are 18 or older
   */
  setIntimacy(open, adult = this.profile.adult) {
    this.profile = sanitizeProfile({ ...this.profile, adult: adult === true, intimacyOptIn: open === true });
    this.#save();
  }

  /** Erases every answer in one section. */
  clearSection(/** @type {string} */ section) {
    const fields = { ...this.profile.fields };
    for (const def of fieldsIn(section)) delete fields[def.id];
    this.profile = { ...this.profile, fields };
    this.#save();
  }

  /**
   * Records one quiz answer. Finishing the quiz fills in the type field (private, like any new answer).
   * @param {string} questionId
   * @param {number} answer 1 (strongly disagree) to 5 (strongly agree)
   */
  answerQuiz(questionId, answer) {
    if (!QUESTIONS.some((question) => question.id === questionId) || !Number.isInteger(answer) || answer < ANSWER_MIN || answer > ANSWER_MAX) return;
    this.quiz = { ...this.quiz, [questionId]: answer };
    if (this.quizResult.complete) this.setValue(TYPE_FIELD, this.quizResult.code);
    else this.#save();
  }

  /** Forgets the quiz answers. The type field stays until it is cleared or the quiz is finished again. */
  resetQuiz() {
    this.quiz = {};
    this.#save();
  }

  /** Erases the whole compatibility profile from this device. */
  reset() {
    this.profile = sanitizeProfile({ id: OWN_ID });
    this.quiz = {};
    try {
      this.#storage?.removeItem(STORAGE_KEY);
    } catch {
      // Storage blocked: nothing was saved to clear
    }
  }

  /**
   * Demo matching against synthetic people: filters and ranks the given ids, best first.
   * @param {string[]} ids e.g. the ids of the simulated profiles in discovery
   * @returns {import('./match.js').Match[]}
   */
  rankDemo(ids) {
    return rankMatches(this.profile, ids.map(demoCompatProfile));
  }

  /**
   * What this visitor may see of one synthetic person.
   * @param {string} id
   */
  demoPublic(id) {
    return projectPublic(demoCompatProfile(id), this.profile);
  }
}
