// The app's state machine: who you are, what you are looking for, demo or live, and the one Connect flow.
// Everything here is kept on this device (localStorage). Live matching goes through the connect() function the
// shell passes in (src/live.js); the demo never calls it and never touches the network.
import FIXTURES from './profiles.json';
import { DEMO_ONLY } from '../gate/demoOnly.js';
import { countryCode } from './country.js';
import { ANY_GENDER, GENDERS, MODES, SCOPES, discover, localize, pickMatch } from './matching.js';

// Storage keys. Demo mode mirrors Wordsmith: one flag, resumed on the next plain start.
const DEMO_KEY = 'mn_demo';
const DEMO_ON = '1';
const PROFILE_KEY = 'mn_profile';
const PREFS_KEY = 'mn_prefs';
const DEMO_STATE_KEY = 'mn_demo_state';

// The live server's own limits (api/src/match.js)
export const MAX_NAME_LENGTH = 32;
export const MAX_PLACE_LENGTH = 64;
// How long the demo pretends to look for someone, so Cancel can be tried there too
const DEMO_MATCH_MS = 1600;
// Live waits for as long as it takes; after this long the screen says nobody is around yet, and keeps waiting
const QUIET_AFTER_MS = 12000;
const ABORT_ERROR = 'AbortError';
const CHAT_PHASE = 'chat';
// pickMatch's random source while compatibility is in play: always the first, which is the best fit
const BEST_FIT_FIRST = () => 0;

const EMPTY_PROFILE = { name: '', city: '', country: '' };
// City first, like the live server's own default: local-first
const DEFAULT_PREFS = { scope: 'city', mode: 'text' };
const EMPTY_DEMO_STATE = { liked: [], passed: [], premium: false, gender: ANY_GENDER };

/** @typedef {import('./matching.js').Profile} Profile */
/** @typedef {import('./matching.js').Me} Me */
/** @typedef {'idle' | 'connecting' | 'empty' | 'error' | 'chat'} Phase 'empty' is the demo finding nobody online; live keeps waiting instead (see quiet) */
/** @typedef {{ city: string, country: string, scope: string, mode: string, name: string }} LiveRequest */
/** @typedef {(request: LiveRequest, signal: AbortSignal) => Promise<{ person: any, session: any } | null>} LiveConnect */
/** @typedef {{ profile: { fields: Record<string, { match: boolean }> }, rankDemo: (ids: string[]) => { id: string, band: string, reasons: any[] }[] }} CompatSource the visitor's compatibility profile (src/compat/compat.svelte.js) */

/**
 * @template {object} T
 * @param {string} key
 * @param {T} fallback
 * @returns {T}
 */
function load(key, fallback) {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? 'null');
    return saved && typeof saved === 'object' ? { ...fallback, ...saved } : { ...fallback };
  } catch {
    return { ...fallback };
  }
}

/**
 * @param {string} key
 * @param {object} value
 */
function save(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Storage blocked or full: the app still works for this visit, it just won't remember
  }
}

/** @param {AbortSignal} signal */
function demoWait(signal) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, DEMO_MATCH_MS);
    signal.addEventListener('abort', () => {
      clearTimeout(timer);
      reject(new DOMException('Canceled', ABORT_ERROR));
    }, { once: true });
  });
}

const clean = (/** @type {unknown} */ value, /** @type {number} */ max) => String(value ?? '').trim().slice(0, max);
/** @param {{ name?: unknown, city?: unknown, country?: unknown }} profile */
const cleanProfile = (profile) => ({ name: clean(profile.name, MAX_NAME_LENGTH), city: clean(profile.city, MAX_PLACE_LENGTH), country: clean(profile.country, MAX_PLACE_LENGTH) });
const strings = (/** @type {unknown} */ list) => (Array.isArray(list) ? list.filter((item) => typeof item === 'string') : []);

export class Midnight {
  /** @type {Me} */
  me = $state({ ...EMPTY_PROFILE });
  /** Free preferences, used by both the demo and live. */
  prefs = $state({ ...DEFAULT_PREFS });
  /** Demo mode: simulated profiles, actions kept on this device, nothing sent anywhere. */
  demo = $state(false);
  /** Past the entry screen. */
  entered = $state(false);
  /** What the visitor did in the demo. Persisted locally. */
  demoState = $state({ ...EMPTY_DEMO_STATE });
  /** @type {string | null} the card at the centre of the carousel: first in line for Connect */
  selectedId = $state(null);
  /** @type {Phase} */
  phase = $state('idle');
  /** Live only: Connect has waited a while and nobody has shown up yet. It is still waiting. */
  quiet = $state(false);
  /** @type {any} the matched person, handed to Chat */
  person = $state(null);
  /** @type {any} the live session, handed to Chat untouched; null in the demo */
  session = $state(null);

  /** @type {AbortController | null} */
  #abort = null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  #quietTimer;
  /** @type {LiveConnect} */
  #connect;
  /** @type {{ somewhere: string, elsewhere: string }} */
  #places;
  /** @type {CompatSource | null} */
  #compat;

  /** The gender filter only exists as a simulated premium feature inside the demo. */
  filters = $derived({
    ...this.prefs,
    gender: this.demo && this.demoState.premium ? this.demoState.gender : ANY_GENDER,
  });

  /**
   * Demo only: how each simulated person fits the visitor's compatibility answers, best first. It reads only the
   * answers the visitor switched on for matching, and anyone ruled out by either side's limits is simply absent.
   * Null while the visitor uses nothing in matching, so discovery is left as it is.
   * @type {{ id: string, band: string, reasons: any[] }[] | null}
   */
  fits = $derived.by(() => {
    if (!this.demo || !this.#compat) return null;
    if (!Object.values(this.#compat.profile.fields).some((field) => field.match)) return null;
    return this.#compat.rankDemo(/** @type {Profile[]} */ (FIXTURES).map((profile) => profile.id));
  });

  /** @type {Profile[]} the carousel: simulated people in the demo, nobody in live */
  profiles = $derived.by(() => {
    if (!this.demo) return [];
    const found = discover(localize(/** @type {Profile[]} */ (FIXTURES), this.me, this.#places), this.filters, this.me, this.demoState);
    const fits = this.fits;
    if (!fits) return found;
    // Compatibility decides within discover()'s groups (online first, liked first): incompatible people drop out
    const order = new Map(fits.map((fit, index) => [fit.id, index]));
    const group = (/** @type {Profile} */ profile) => (profile.online ? 0 : 2) + (this.demoState.liked.includes(profile.id) ? 0 : 1);
    return found.filter((profile) => order.has(profile.id))
      .sort((a, b) => group(a) - group(b) || /** @type {number} */ (order.get(a.id)) - /** @type {number} */ (order.get(b.id)));
  });

  /**
   * Demo only: the simulated people the visitor liked, who count as matches (the locked album's list). Someone
   * compatibility rules out is no match, liked or not.
   * @type {Profile[]}
   */
  matches = $derived.by(() => {
    if (!this.demo) return [];
    const fits = this.fits;
    return /** @type {Profile[]} */ (FIXTURES).filter((profile) => this.demoState.liked.includes(profile.id) && (!fits || fits.some((fit) => fit.id === profile.id)));
  });

  /**
   * @param {LiveConnect} connect the live client's connect() from src/live.js
   * @param {{ somewhere: string, elsewhere: string }} places city stand-ins for localized demo profiles
   * @param {CompatSource | null} [compat] the visitor's compatibility profile; demo matching filters and ranks by it
   */
  constructor(connect, places, compat = null) {
    this.#connect = connect;
    this.#places = places;
    this.#compat = compat;
    const profile = load(PROFILE_KEY, EMPTY_PROFILE);
    this.me = cleanProfile(profile);
    const prefs = load(PREFS_KEY, DEFAULT_PREFS);
    this.prefs = {
      scope: SCOPES.includes(prefs.scope) ? prefs.scope : DEFAULT_PREFS.scope,
      mode: MODES.includes(prefs.mode) ? prefs.mode : DEFAULT_PREFS.mode,
    };
    const demoState = load(DEMO_STATE_KEY, EMPTY_DEMO_STATE);
    this.demoState = {
      liked: strings(demoState.liked),
      passed: strings(demoState.passed),
      premium: demoState.premium === true,
      gender: GENDERS.includes(demoState.gender) ? demoState.gender : ANY_GENDER,
    };
    // Only the demo resumes by itself; live always starts from the entry screen, where one press goes live
    let resume = false;
    try {
      resume = localStorage.getItem(DEMO_KEY) === DEMO_ON;
    } catch {
      // Storage blocked: start from the entry screen
    }
    // A demo-only build has no live side at all
    this.demo = resume || DEMO_ONLY;
    this.entered = resume;
    this.#fitScope();
  }

  /** In the demo a scope needs its place: City falls back to Country, Country to Global. Live asks the server, which knows roughly where you are. */
  #fitScope() {
    if (!this.demo) return;
    let scope = this.prefs.scope;
    if (scope === 'city' && !this.me.city) scope = 'country';
    if (scope === 'country' && !this.me.country) scope = 'global';
    if (scope !== this.prefs.scope) this.prefs = { ...this.prefs, scope };
  }

  /**
   * Leaves the entry screen, into the demo or live.
   * @param {Me} profile
   * @param {boolean} demo
   */
  enter(profile, demo) {
    this.cancel();
    this.me = cleanProfile(profile);
    this.demo = demo || DEMO_ONLY;
    save(PROFILE_KEY, this.me);
    this.#fitScope();
    save(PREFS_KEY, this.prefs);
    try {
      if (this.demo) localStorage.setItem(DEMO_KEY, DEMO_ON);
      else localStorage.removeItem(DEMO_KEY);
    } catch {
      // Storage blocked: the demo just won't resume on the next start
    }
    this.selectedId = null;
    this.entered = true;
  }

  /** Back to the entry screen. Demo likes and passes stay saved for the next demo. */
  exit() {
    this.cancel();
    try {
      localStorage.removeItem(DEMO_KEY);
    } catch {
      // Storage blocked: nothing was saved to clear
    }
    this.person = null;
    this.session = null;
    this.demo = DEMO_ONLY;
    this.entered = false;
  }

  /** @param {{ scope?: string, mode?: string }} change */
  setPrefs(change) {
    this.prefs = { ...this.prefs, ...change };
    this.#fitScope();
    save(PREFS_KEY, this.prefs);
  }

  /** @param {Partial<typeof EMPTY_DEMO_STATE>} change demo only: likes, passes and the simulated premium filter */
  setDemoState(change) {
    if (!this.demo) return;
    this.demoState = { ...this.demoState, ...change };
    save(DEMO_STATE_KEY, this.demoState);
  }

  /** @param {string} id */
  toggleLike(id) {
    const liked = this.demoState.liked;
    this.setDemoState({ liked: liked.includes(id) ? liked.filter((other) => other !== id) : [...liked, id] });
  }

  /** @param {string} id */
  pass(id) {
    if (this.demoState.passed.includes(id)) return;
    this.setDemoState({ passed: [...this.demoState.passed, id], liked: this.demoState.liked.filter((other) => other !== id) });
  }

  /** @param {string} name the profile screen saved a new name: the rest of the app uses it from now on */
  rename(name) {
    const me = cleanProfile({ ...this.me, name });
    if (!me.name || me.name === this.me.name) return;
    this.me = me;
    save(PROFILE_KEY, this.me);
  }

  /** @param {string} id demo only: ends a match by taking the like back */
  unmatch(id) {
    this.setDemoState({ liked: this.demoState.liked.filter((other) => other !== id) });
  }

  /** The one Connect: a simulated match in the demo, the live client otherwise. */
  async connect() {
    if (this.phase === 'connecting' || this.phase === 'chat') return;
    const controller = new AbortController();
    this.#abort = controller;
    this.phase = 'connecting';
    if (!this.demo) this.#quietTimer = setTimeout(() => (this.quiet = true), QUIET_AFTER_MS);
    try {
      const result = this.demo ? await this.#demoConnect(controller.signal) : await this.#connect({
        city: this.me.city,
        country: countryCode(this.me.country),
        scope: this.prefs.scope,
        mode: this.prefs.mode,
        name: this.me.name,
      }, controller.signal);
      // Canceled just as a match arrived: cancel() already put the screen back, so let the stranger go
      if (controller.signal.aborted) return void result?.session?.close?.();
      this.#settle();
      if (!result?.person) {
        this.phase = 'empty';
        return;
      }
      this.person = result.person;
      this.session = result.session ?? null;
      this.phase = 'chat';
    } catch (error) {
      if (controller.signal.aborted) return;
      this.#settle();
      this.phase = /** @type {any} */ (error)?.name === ABORT_ERROR ? 'idle' : 'error';
    }
  }

  /** @param {AbortSignal} signal */
  async #demoConnect(signal) {
    await demoWait(signal);
    const match = pickMatch(this.profiles, this.selectedId, this.demoState.liked, this.fits ? BEST_FIT_FIRST : Math.random);
    return match ? { person: { ...match, simulated: true }, session: null } : null;
  }

  /** A Connect is over, one way or another. */
  #settle() {
    clearTimeout(this.#quietTimer);
    this.#abort = null;
    this.quiet = false;
  }

  /** Stops a Connect in flight (the live client gets the abort signal) and returns to discovery. */
  cancel() {
    this.#abort?.abort();
    this.#settle();
    if (this.phase !== 'chat') this.phase = 'idle';
  }

  /**
   * Opens the chat with someone found outside Connect: a Live Callers call both sides agreed to.
   * @param {{ person: any, session?: any }} match
   */
  join(match) {
    if (this.phase === CHAT_PHASE || !match?.person) return void match?.session?.close?.();
    this.cancel();
    this.person = match.person;
    this.session = match.session ?? null;
    this.phase = CHAT_PHASE;
  }

  /** Chat's onLeave: back to discovery. */
  leave() {
    this.person = null;
    this.session = null;
    this.phase = 'idle';
  }
}
