// The 16-type quiz: scoring, the four temperaments and a light-hearted affinity between two types.
// The questions, type names and blurbs are original (personality.json). This is for fun, not a diagnosis.
import PERSONALITY from './personality.json';

/** @typedef {{ id: string, axis: string, pole: string, text: string }} Question */

export const QUESTIONS = /** @type {Question[]} */ (PERSONALITY.questions);
export const AXES = PERSONALITY.axes;
export const ANSWER_MIN = 1;
export const ANSWER_MAX = PERSONALITY.scale.length;

const ANSWER_NEUTRAL = (ANSWER_MIN + ANSWER_MAX) / 2;
// The middle two letters of a type decide its temperament
const TEMPERAMENT_BY_LETTERS = /** @type {Record<string, string>} */ ({ SJ: 'guardian', SP: 'artisan', NF: 'idealist', NT: 'rational' });
const SENSING = 'S';
// How much sharing each letter counts toward affinity, and what a differing letter still earns.
// Sharing how you take in the world (S/N) counts most; opposite energy (E/I) costs the least.
const AFFINITY_WEIGHTS = [0.2, 0.4, 0.2, 0.2];
const AFFINITY_WHEN_DIFFERENT = [0.6, 0.15, 0.3, 0.3];
const TYPE_PATTERN = /^[EI][SN][TF][JP]$/;

/**
 * @param {unknown} code
 * @returns {string} the temperament id (guardian, artisan, idealist, rational), or '' for anything that is not a type
 */
export function temperamentOf(code) {
  if (typeof code !== 'string' || !TYPE_PATTERN.test(code)) return '';
  return TEMPERAMENT_BY_LETTERS[code[1] === SENSING ? code[1] + code[3] : code[1] + code[2]];
}

/**
 * Scores the quiz. Each answer is 1 (strongly disagree) to 5 (strongly agree). A dead-even axis goes to its
 * second letter (I, N, F, P), with a clarity of 0 so the UI can say it was close.
 * @param {Record<string, number>} answers by question id
 * @returns {{ complete: boolean, answered: number, total: number, code: string, temperament: string,
 *   axes: { id: string, letter: string, clarity: number }[] }}
 */
export function scoreQuiz(answers) {
  const valid = QUESTIONS.filter((question) => Number.isInteger(answers?.[question.id]) && answers[question.id] >= ANSWER_MIN && answers[question.id] <= ANSWER_MAX);
  const complete = valid.length === QUESTIONS.length;
  const axes = AXES.map((axis) => {
    const asked = valid.filter((question) => question.axis === axis.id);
    const lean = asked.reduce((sum, question) => sum + (answers[question.id] - ANSWER_NEUTRAL) * (question.pole === axis.poles[0] ? 1 : -1), 0);
    const reach = asked.length * (ANSWER_MAX - ANSWER_NEUTRAL);
    return { id: axis.id, letter: axis.poles[lean > 0 ? 0 : 1], clarity: reach ? Math.abs(lean) / reach : 0 };
  });
  const code = complete ? axes.map((axis) => axis.letter).join('') : '';
  return { complete, answered: valid.length, total: QUESTIONS.length, code, temperament: temperamentOf(code), axes };
}

/**
 * How well two types tend to click, 0 to 1. Symmetric. Null unless both are real type codes.
 * @param {unknown} a
 * @param {unknown} b
 * @returns {number | null}
 */
export function typeAffinity(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || !TYPE_PATTERN.test(a) || !TYPE_PATTERN.test(b)) return null;
  return AFFINITY_WEIGHTS.reduce((sum, weight, index) => sum + weight * (a[index] === b[index] ? 1 : AFFINITY_WHEN_DIFFERENT[index]), 0);
}
