import { describe, expect, it } from 'vitest';
import { Compat } from './compat.svelte.js';
import { demoCompatProfile } from './demoProfiles.js';
import { ACTIVITY_FIELDS, FIELD_IDS, FIELDS, MAX_FAVORITES, SECTION_INTIMACY, TYPE_CODES, sanitizeProfile } from './fields.js';
import { BLOCK_EXPERIENCE, BLOCK_HARD_LIMIT, BLOCK_ROLE, REASON_SHARED, evaluatePair, rankMatches } from './match.js';
import { QUESTIONS, scoreQuiz, temperamentOf, typeAffinity } from './personality.js';
import { matchingView, projectPublic } from './privacy.js';

const SECRET = 'ZZ-PRIVATE-SENTINEL';
const ADULT_VIEWER = { adult: true, intimacyOptIn: true };
const BOTH = { match: true, public: true };
const MATCH_ONLY = { match: true, public: false };
const PUBLIC_ONLY = { match: false, public: true };
const PRIVATE = { match: false, public: false };

/** Builds a profile from `{ fieldId: [value, switches] }`. */
function person(id, answers, extra = {}) {
  const fields = Object.fromEntries(Object.entries(answers).map(([field, [value, switches]]) => [field, { value, ...switches }]));
  return { id, adult: true, intimacyOptIn: true, ...extra, fields };
}

/** A storage stand-in that keeps everything in a Map. */
function memoryStorage() {
  const map = new Map();
  return { map, getItem: (key) => map.get(key) ?? null, setItem: (key, value) => map.set(key, value), removeItem: (key) => map.delete(key) };
}

describe('sanitizeProfile', () => {
  it('drops unknown fields and invalid answers', () => {
    const clean = sanitizeProfile(person('a', { 'made.up': ['x', BOTH], 'int.role': ['emperor', BOTH], 'persona.type': ['INFP', BOTH] }));
    expect(Object.keys(clean.fields)).toEqual(['persona.type']);
  });

  it('turns a switch on only for exactly true', () => {
    const clean = sanitizeProfile(person('a', { 'fav.books': [['Dune'], { match: 'yes', public: 1 }] }));
    expect(clean.fields['fav.books']).toEqual({ value: ['Dune'], match: false, public: false });
  });

  it('trims, dedupes and caps favorites', () => {
    const many = ['  Alien ', 'alien', '', 7, 'B', 'C', 'D', 'E', 'F'];
    const clean = sanitizeProfile(person('a', { 'fav.movies': [many, BOTH] }));
    expect(clean.fields['fav.movies'].value).toEqual(['Alien', 'B', 'C', 'D', 'E']);
    expect(clean.fields['fav.movies'].value).toHaveLength(MAX_FAVORITES);
  });

  it('never opts a non-adult into the intimacy section', () => {
    expect(sanitizeProfile({ id: 'a', adult: false, intimacyOptIn: true }).intimacyOptIn).toBe(false);
    expect(sanitizeProfile({ id: 'a', intimacyOptIn: true }).intimacyOptIn).toBe(false);
  });
});

describe('projectPublic', () => {
  const owner = person('owner', {
    'fav.movies': [['Open Film'], BOTH],
    'fav.music': [[SECRET], MATCH_ONLY],
    'fav.books': [[`${SECRET} book`], PRIVATE],
    'persona.type': ['INFP', PUBLIC_ONLY],
    'int.role': ['switch', BOTH],
    'int.act.rope': ['limit', MATCH_ONLY],
    'int.boundaries': [['sober'], PRIVATE],
  });

  it('shows only answers switched to public', () => {
    expect(projectPublic(owner, ADULT_VIEWER)).toEqual({ id: 'owner', fields: { 'fav.movies': ['Open Film'], 'persona.type': 'INFP', 'int.role': 'switch' } });
  });

  it('carries no trace of private answers, their field ids or the switches', () => {
    const text = JSON.stringify(projectPublic(owner, ADULT_VIEWER));
    for (const hidden of [SECRET, 'fav.music', 'fav.books', 'int.act.rope', 'int.boundaries', 'limit', 'match', 'public', 'adult', 'intimacyOptIn']) {
      expect(text).not.toContain(hidden);
    }
  });

  it('withholds the intimacy section from anyone who is not an opted-in adult', () => {
    for (const viewer of [undefined, null, {}, { adult: true }, { adult: false, intimacyOptIn: true }, { adult: 'yes', intimacyOptIn: 'yes' }]) {
      expect(Object.keys(projectPublic(owner, viewer).fields)).toEqual(['fav.movies', 'persona.type']);
    }
  });

  it('withholds the intimacy section once its owner opts out, even with public switches left on', () => {
    expect(Object.keys(projectPublic({ ...owner, intimacyOptIn: false }, ADULT_VIEWER).fields)).toEqual(['fav.movies', 'persona.type']);
    expect(Object.keys(projectPublic({ ...owner, adult: false }, ADULT_VIEWER).fields)).toEqual(['fav.movies', 'persona.type']);
  });

  it('returns copies, so a viewer cannot edit the owner through them', () => {
    const view = projectPublic(owner, ADULT_VIEWER);
    view.fields['fav.movies'].push('Injected');
    expect(owner.fields['fav.movies'].value).toEqual(['Open Film']);
  });

  it('shows nothing of a profile with every field private, whatever is in it', () => {
    const answers = Object.fromEntries(FIELD_IDS.map((id) => [id, [FIELDS[id].kind === 'list' ? [SECRET] : FIELDS[id].kind === 'multi' ? [FIELDS[id].options[0]] : FIELDS[id].options[0], PRIVATE]]));
    expect(projectPublic(person('quiet', answers), ADULT_VIEWER)).toEqual({ id: 'quiet', fields: {} });
    expect(matchingView(person('quiet', answers))).toEqual({});
  });
});

describe('matchingView', () => {
  it('reads only answers switched on for matching, independent of public', () => {
    const view = matchingView(person('a', { 'fav.movies': [['A'], MATCH_ONLY], 'fav.music': [['B'], PUBLIC_ONLY], 'int.role': ['top', BOTH], 'int.pace': ['slow', PRIVATE] }));
    expect(view).toEqual({ 'fav.movies': ['A'], 'int.role': 'top' });
  });

  it('leaves the intimacy section out unless its owner is an opted-in adult', () => {
    const answers = { 'int.role': ['top', BOTH], 'want.roles': [['bottom'], BOTH], 'persona.type': ['ENTP', BOTH] };
    expect(matchingView(person('a', answers, { intimacyOptIn: false }))).toEqual({ 'persona.type': 'ENTP' });
    expect(matchingView(person('a', answers, { adult: false }))).toEqual({ 'persona.type': 'ENTP' });
  });
});

describe('personality quiz', () => {
  const answering = (pick) => Object.fromEntries(QUESTIONS.map((question) => [question.id, pick(question)]));

  it('asks every axis the same number of questions, half toward each pole', () => {
    for (const axis of ['EI', 'SN', 'TF', 'JP']) {
      const asked = QUESTIONS.filter((question) => question.axis === axis);
      expect(asked).toHaveLength(QUESTIONS.length / 4);
      expect(asked.filter((question) => question.pole === axis[0])).toHaveLength(asked.length / 2);
    }
  });

  it('can reach every one of the 16 types', () => {
    for (const code of TYPE_CODES) {
      const result = scoreQuiz(answering((question) => (code.includes(question.pole) ? 5 : 1)));
      expect(result).toMatchObject({ complete: true, code, temperament: temperamentOf(code) });
      expect(result.axes.every((axis) => axis.clarity === 1)).toBe(true);
    }
  });

  it('gives no type until every question is answered', () => {
    const answers = answering(() => 4);
    delete answers.q32;
    expect(scoreQuiz(answers)).toMatchObject({ complete: false, code: '', temperament: '', answered: QUESTIONS.length - 1 });
    expect(scoreQuiz({ q01: 9, q02: 'x' })).toMatchObject({ complete: false, answered: 0 });
  });

  it('settles a dead-even quiz as INFP with zero clarity', () => {
    const result = scoreQuiz(answering(() => 3));
    expect(result.code).toBe('INFP');
    expect(result.axes.every((axis) => axis.clarity === 0)).toBe(true);
  });

  it('maps types to the four temperaments', () => {
    expect(['ISTJ', 'ESFJ', 'ISTP', 'ESFP', 'INFP', 'ENFJ', 'INTJ', 'ENTP', 'XXXX', null].map(temperamentOf))
      .toEqual(['guardian', 'guardian', 'artisan', 'artisan', 'idealist', 'idealist', 'rational', 'rational', '', '']);
    expect(TYPE_CODES).toHaveLength(16);
  });

  it('scores affinity symmetrically, highest for the same type', () => {
    expect(typeAffinity('INFP', 'INFP')).toBeCloseTo(1);
    expect(typeAffinity('INFP', 'ENFJ')).toBeCloseTo(typeAffinity('ENFJ', 'INFP'));
    expect(typeAffinity('INFP', 'ENFP')).toBeGreaterThan(typeAffinity('INFP', 'ESTJ'));
    expect(typeAffinity('INFP', 'nope')).toBeNull();
  });
});

describe('evaluatePair', () => {
  it('blocks a hard limit against an essential, whichever side holds which', () => {
    const limit = person('a', { 'int.act.rope': ['limit', MATCH_ONLY] });
    const need = person('b', { 'int.act.rope': ['need', MATCH_ONLY] });
    expect(evaluatePair(limit, need)).toMatchObject({ ok: false, blocked: BLOCK_HARD_LIMIT });
    expect(evaluatePair(need, limit)).toMatchObject({ ok: false, blocked: BLOCK_HARD_LIMIT });
  });

  it('does not block a hard limit against a milder rating, but scores it low', () => {
    const limit = person('a', { 'int.act.rope': ['limit', MATCH_ONLY] });
    const like = person('b', { 'int.act.rope': ['like', MATCH_ONLY] });
    const agree = person('c', { 'int.act.rope': ['limit', MATCH_ONLY] });
    expect(evaluatePair(limit, like).ok).toBe(true);
    expect(evaluatePair(limit, like).score).toBeLessThan(evaluatePair(limit, agree).score);
  });

  it('applies partner requirements in both directions', () => {
    const picky = person('a', { 'int.role': ['dominant', MATCH_ONLY], 'want.roles': [['submissive'], MATCH_ONLY] });
    const top = person('b', { 'int.role': ['top', MATCH_ONLY] });
    const sub = person('c', { 'int.role': ['submissive', MATCH_ONLY] });
    expect(evaluatePair(picky, top)).toMatchObject({ ok: false, blocked: BLOCK_ROLE });
    expect(evaluatePair(top, picky)).toMatchObject({ ok: false, blocked: BLOCK_ROLE });
    expect(evaluatePair(picky, sub).ok).toBe(true);

    const wantsVeteran = person('d', { 'want.experience': [['veteran'], MATCH_ONLY] });
    const newcomer = person('e', { 'int.experience': ['new', MATCH_ONLY] });
    expect(evaluatePair(newcomer, wantsVeteran)).toMatchObject({ ok: false, blocked: BLOCK_EXPERIENCE });
  });

  it('lets an unknown through: a requirement cannot be failed by an answer that was never shared', () => {
    const picky = person('a', { 'want.roles': [['submissive'], MATCH_ONLY] });
    expect(evaluatePair(picky, person('b', { 'int.role': ['top', PRIVATE] })).ok).toBe(true);
    expect(evaluatePair(picky, person('c', {})).ok).toBe(true);
  });

  it('ignores answers not switched on for matching, even public ones', () => {
    const base = person('a', { 'fav.movies': [['Alien', 'Heat'], MATCH_ONLY] });
    const hidden = person('b', { 'fav.movies': [['Alien', 'Heat'], PUBLIC_ONLY] });
    const empty = person('c', {});
    expect(evaluatePair(base, hidden).score).toBe(evaluatePair(base, empty).score);
    expect(evaluatePair(person('x', { 'int.act.rope': ['limit', PUBLIC_ONLY] }), person('y', { 'int.act.rope': ['need', MATCH_ONLY] })).ok).toBe(true);
  });

  it('ignores the intimacy section of anyone who has not opted in', () => {
    const limit = person('a', { 'int.act.rope': ['limit', BOTH] }, { intimacyOptIn: false });
    const need = person('b', { 'int.act.rope': ['need', BOTH] });
    expect(evaluatePair(limit, need).ok).toBe(true);
  });

  it('is symmetric, and a one-sided fit scores below a mutual one', () => {
    const idealistFan = person('a', { 'persona.type': ['INTJ', MATCH_ONLY], 'want.temperaments': [['idealist'], MATCH_ONLY] });
    const mutual = person('b', { 'persona.type': ['INFJ', MATCH_ONLY], 'want.temperaments': [['rational'], MATCH_ONLY] });
    const oneSided = person('c', { 'persona.type': ['INFJ', MATCH_ONLY], 'want.temperaments': [['artisan'], MATCH_ONLY] });
    const forward = evaluatePair(idealistFan, oneSided);
    const reverse = evaluatePair(oneSided, idealistFan);
    expect(forward.score).toBeCloseTo(reverse.score);
    expect(forward.forward).toBeCloseTo(reverse.backward);
    expect(forward.forward).toBeGreaterThan(forward.backward);
    expect(evaluatePair(idealistFan, mutual).score).toBeGreaterThan(forward.score);
  });

  it('stays neutral when there is nothing to compare', () => {
    expect(evaluatePair(person('a', {}), person('b', {}))).toMatchObject({ ok: true, score: 0.5 });
  });

  it('counts shared favorites more for someone who says taste matters', () => {
    const favorites = { 'fav.books': [['Emma', 'Ulysses'], MATCH_ONLY], 'persona.type': ['INFP', MATCH_ONLY] };
    const other = person('b', { 'fav.books': [['emma', 'the  Ulysses!'], MATCH_ONLY], 'persona.type': ['ESTJ', MATCH_ONLY] });
    const casual = evaluatePair(person('a', { ...favorites, 'want.sharedTaste': ['low', MATCH_ONLY] }), other);
    const devoted = evaluatePair(person('a', { ...favorites, 'want.sharedTaste': ['high', MATCH_ONLY] }), other);
    expect(devoted.forward).toBeGreaterThan(casual.forward);
  });
});

describe('rankMatches', () => {
  const me = person('me', {
    'fav.movies': [['Alien', 'Heat', 'Ran'], MATCH_ONLY],
    'persona.type': ['INFP', MATCH_ONLY],
    'int.role': ['submissive', MATCH_ONLY],
    'int.act.rope': ['like', MATCH_ONLY],
    'int.act.group': ['limit', MATCH_ONLY],
    'int.aftercare': [['cuddling', 'talking'], MATCH_ONLY],
  });
  const great = person('great', {
    'fav.movies': [['alien', 'RAN'], BOTH],
    'persona.type': ['ENFP', BOTH],
    'int.role': ['dominant', BOTH],
    'int.act.rope': ['need', MATCH_ONLY],
    'int.aftercare': [['cuddling'], BOTH],
  });
  const fine = person('fine', { 'fav.movies': [['Heat', 'Clue'], BOTH], 'persona.type': ['ISTJ', BOTH] });
  const poor = person('poor', { 'fav.movies': [['Clue'], BOTH], 'persona.type': ['ESTJ', BOTH], 'int.role': ['submissive', BOTH], 'int.act.rope': ['no', BOTH] });
  const blocked = person('blocked', { 'fav.movies': [['Alien', 'Heat', 'Ran'], BOTH], 'persona.type': ['INFP', BOTH], 'int.role': ['dominant', BOTH], 'int.act.group': ['need', BOTH] });

  it('drops blocked candidates and ranks the rest best first', () => {
    const ranked = rankMatches(me, [poor, blocked, fine, great], { debug: true });
    expect(ranked.map((match) => match.id)).toEqual(['great', 'fine', 'poor']);
    expect(ranked[0].score).toBeGreaterThan(ranked[1].score);
    expect(ranked[0].band).toBe('high');
    expect(ranked[2].band).toBe('low');
  });

  it('returns no exact score unless asked, skips the viewer and honors the limit', () => {
    const ranked = rankMatches(me, [me, great, fine, poor], { limit: 2 });
    expect(ranked.map((match) => match.id)).toEqual(['great', 'fine']);
    expect(ranked.every((match) => Object.keys(match).join() === 'id,band,reasons')).toBe(true);
  });

  it('explains a match only with what the candidate made public', () => {
    const [top] = rankMatches(me, [great]);
    expect(top.reasons).toContainEqual({ code: REASON_SHARED, field: 'fav.movies', values: ['alien', 'RAN'] });
    expect(top.reasons.map((reason) => reason.field)).toEqual(['fav.movies', 'int.aftercare', 'persona.type', 'int.role']);
    expect(JSON.stringify(top)).not.toContain('rope');
  });

  it('lets a private answer move the rank without ever returning it', () => {
    const withSecret = person('secret', { 'fav.music': [[SECRET], MATCH_ONLY], 'fav.books': [[`${SECRET} unused`], PRIVATE], 'int.act.rope': ['need', MATCH_ONLY] });
    const viewer = person('me', { 'fav.music': [[SECRET], MATCH_ONLY], 'int.act.rope': ['like', MATCH_ONLY] });
    const [match] = rankMatches(viewer, [withSecret], { debug: true });
    expect(match.score).toBeGreaterThan(0.5);
    expect(match.reasons).toEqual([]);
    expect(JSON.stringify(rankMatches(viewer, [withSecret]))).not.toContain(SECRET);
  });

  it('gives nothing away about a blocked candidate', () => {
    expect(rankMatches(me, [blocked])).toEqual([]);
  });

  it('never returns anything outside the public projection, across the synthetic profiles', () => {
    const ids = Array.from({ length: 40 }, (_, index) => `sim-${index}`);
    const profiles = ids.map(demoCompatProfile);
    for (const viewer of profiles) {
      for (const match of rankMatches(viewer, profiles)) {
        const shown = projectPublic(profiles.find((profile) => profile.id === match.id), viewer).fields;
        for (const reason of match.reasons) {
          expect(Object.hasOwn(shown, reason.field)).toBe(true);
          expect([shown[reason.field]].flat()).toEqual(expect.arrayContaining(reason.values));
        }
      }
    }
  });
});

describe('demoCompatProfile', () => {
  it('is deterministic, valid and always an adult', () => {
    const first = demoCompatProfile('sim-mara');
    expect(demoCompatProfile('sim-mara')).toEqual(first);
    expect(sanitizeProfile(first)).toEqual(first);
    expect(first.adult).toBe(true);
    expect(demoCompatProfile('sim-jonas')).not.toEqual(first);
  });

  it('answers the intimacy section only when opted in', () => {
    const profiles = Array.from({ length: 30 }, (_, index) => demoCompatProfile(`p${index}`));
    expect(profiles.some((profile) => profile.intimacyOptIn)).toBe(true);
    for (const profile of profiles.filter((other) => !other.intimacyOptIn)) {
      expect(Object.keys(profile.fields).some((id) => FIELDS[id].section === SECTION_INTIMACY)).toBe(false);
    }
  });
});

describe('Compat store', () => {
  it('starts every answer private and unused, and flips the switches independently', () => {
    const compat = new Compat({ storage: null });
    compat.setValue('fav.movies', ['Alien']);
    expect(compat.profile.fields['fav.movies']).toEqual({ value: ['Alien'], match: false, public: false });
    expect(compat.publicView.fields).toEqual({});
    compat.setPrivacy('fav.movies', { match: true });
    expect(compat.profile.fields['fav.movies']).toMatchObject({ match: true, public: false });
    expect(compat.publicView.fields).toEqual({});
    compat.setPrivacy('fav.movies', { public: true, match: false });
    expect(compat.publicView.fields).toEqual({ 'fav.movies': ['Alien'] });
    compat.setValue('fav.movies', ['Alien', 'Heat']);
    expect(compat.profile.fields['fav.movies']).toMatchObject({ match: false, public: true });
    compat.setValue('fav.movies', []);
    expect(compat.profile.fields['fav.movies']).toBeUndefined();
  });

  it('keeps the intimacy section shut until an adult opts in, and hides it again on opting out', () => {
    const compat = new Compat({ storage: null });
    compat.setValue('int.role', 'switch');
    expect(compat.profile.fields['int.role']).toBeUndefined();
    compat.setIntimacy(true, false);
    expect(compat.intimacyOpen).toBe(false);
    compat.setIntimacy(true, true);
    compat.setValue('int.role', 'switch');
    compat.setValue(ACTIVITY_FIELDS[0], 'limit');
    compat.setSectionPrivacy(SECTION_INTIMACY, { public: true, match: true });
    expect(Object.keys(compat.publicView.fields)).toEqual(['int.role', ACTIVITY_FIELDS[0]]);
    compat.setIntimacy(false);
    expect(compat.publicView.fields).toEqual({});
    expect(compat.profile.fields['int.role'].value).toBe('switch');
    compat.clearSection(SECTION_INTIMACY);
    expect(compat.profile.fields).toEqual({});
  });

  it('fills in the type when the quiz is finished, as a private answer', () => {
    const compat = new Compat({ storage: null });
    for (const question of QUESTIONS) compat.answerQuiz(question.id, 'ENTJ'.includes(question.pole) ? 5 : 1);
    compat.answerQuiz('nope', 3);
    compat.answerQuiz('q01', 9);
    expect(compat.quizResult.code).toBe('ENTJ');
    expect(compat.profile.fields['persona.type']).toEqual({ value: 'ENTJ', match: false, public: false });
  });

  it('saves to and restores from storage, sanitizing what it reads, and erases on reset', () => {
    const storage = memoryStorage();
    const first = new Compat({ storage });
    first.setValue('fav.books', ['Emma']);
    first.setPrivacy('fav.books', { public: true });
    first.answerQuiz('q01', 4);
    const second = new Compat({ storage });
    expect(second.profile).toEqual(first.profile);
    expect(second.quiz).toEqual({ q01: 4 });

    storage.setItem('mn_compat', JSON.stringify({ profile: { adult: 'yes', intimacyOptIn: true, fields: { 'int.role': { value: 'top', public: true }, bogus: { value: 1 } } }, quiz: { q01: 99 } }));
    const tampered = new Compat({ storage });
    expect(tampered.profile).toEqual({ id: 'me', adult: false, intimacyOptIn: false, fields: { 'int.role': { value: 'top', match: false, public: true } } });
    expect(tampered.publicView.fields).toEqual({});
    expect(tampered.quiz).toEqual({});

    storage.setItem('mn_compat', '{broken');
    expect(new Compat({ storage }).profile.fields).toEqual({});
    second.reset();
    expect(storage.map.size).toBe(0);
  });

  it('ranks synthetic people without leaking anything they kept private', () => {
    const compat = new Compat({ storage: null });
    compat.setIntimacy(true, true);
    compat.setValue('persona.type', 'INFP');
    compat.setValue('fav.movies', ['Spirited Away', 'Casablanca']);
    compat.setSectionPrivacy('favorites', { match: true });
    compat.setSectionPrivacy('personality', { match: true });
    const ids = ['sim-mara', 'sim-jonas', 'sim-ines', 'sim-rowan', 'sim-teo'];
    const ranked = compat.rankDemo(ids);
    expect(ranked.length).toBeGreaterThan(0);
    for (const match of ranked) {
      const shown = compat.demoPublic(match.id).fields;
      expect(match.reasons.every((reason) => Object.hasOwn(shown, reason.field))).toBe(true);
    }
  });
});
