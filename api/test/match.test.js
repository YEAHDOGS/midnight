import { describe, expect, it } from 'vitest';
import { isCompatible, normalizeSeeker } from '../src/match.js';

const PARIS = { city: 'Paris', country: 'FR' };
const MAX_NAME_LENGTH = 32;

describe('normalizeSeeker', () => {
  it('falls back to the approximate Cloudflare location', () => {
    expect(normalizeSeeker({}, PARIS)).toEqual({ name: 'Stranger', city: 'Paris', country: 'FR', scope: 'city', mode: 'text' });
  });

  it('prefers an explicit city and country, and drops the Cloudflare city of another country', () => {
    expect(normalizeSeeker({ city: 'Lyon' }, PARIS)).toMatchObject({ city: 'Lyon', country: 'FR' });
    expect(normalizeSeeker({ country: 'de' }, PARIS)).toMatchObject({ city: '', country: 'DE', scope: 'country' });
  });

  it('widens a scope the known location cannot satisfy', () => {
    expect(normalizeSeeker({ scope: 'city' }, { country: 'FR' }).scope).toBe('country');
    expect(normalizeSeeker({ scope: 'city' }, {}).scope).toBe('global');
    expect(normalizeSeeker({ scope: 'country' }, {}).scope).toBe('global');
  });

  it('bounds and cleans untrusted input', () => {
    const seeker = normalizeSeeker({ name: '  a\n\tb' + 'x'.repeat(100), scope: 'galaxy', mode: 'Vid eo!', country: 'FRA' }, PARIS);
    expect(seeker.name).toHaveLength(MAX_NAME_LENGTH);
    expect(seeker.name.startsWith('a b')).toBe(true);
    expect(seeker).toMatchObject({ scope: 'city', mode: 'text', country: 'FR' });
    // A country name is not truncated into some other country's code
    expect(normalizeSeeker({ country: 'Germany' }, PARIS).country).toBe('FR');
  });
});

describe('isCompatible', () => {
  const seeker = (input) => normalizeSeeker(input, {});

  it('requires an equal mode', () => {
    expect(isCompatible(seeker({ scope: 'global', mode: 'text' }), seeker({ scope: 'global', mode: 'video' }))).toBe(false);
  });

  it('requires each seeker to be inside the other scope', () => {
    const paris = seeker({ city: 'Paris', country: 'FR', scope: 'city' });
    const parisLower = seeker({ city: 'paris', country: 'FR', scope: 'city' });
    const lyon = seeker({ city: 'Lyon', country: 'FR', scope: 'city' });
    const lyonCountry = seeker({ city: 'Lyon', country: 'FR', scope: 'country' });
    const berlinGlobal = seeker({ city: 'Berlin', country: 'DE', scope: 'global' });
    const parisGlobal = seeker({ city: 'Paris', country: 'FR', scope: 'global' });
    const parisTexas = seeker({ city: 'Paris', country: 'US', scope: 'city' });
    expect(isCompatible(paris, parisLower)).toBe(true);
    expect(isCompatible(paris, lyon)).toBe(false);
    expect(isCompatible(paris, lyonCountry)).toBe(false);
    expect(isCompatible(lyon, lyonCountry)).toBe(true);
    expect(isCompatible(paris, berlinGlobal)).toBe(false);
    expect(isCompatible(paris, parisGlobal)).toBe(true);
    expect(isCompatible(paris, parisTexas)).toBe(false);
    expect(isCompatible(lyonCountry, berlinGlobal)).toBe(false);
    expect(isCompatible(parisGlobal, berlinGlobal)).toBe(true);
  });
});
