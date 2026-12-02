// State and rules of the wall screen (src/Wall.svelte): the merged feed, the composer and its drafts.
// Transport-agnostic: the live wall and the demo wall plug in through the contract in liveFeed.js.
import { WALL_DEFAULT_MOOD, WALL_ERROR, WALL_MOODS, WALL_TEXT_MAX, checkWallPost, cleanWallText, wallLength } from './rules.js';
import { DemoWallFeed, randomAlias } from './demoFeed.js';
import { LiveWallFeed, WALL_STATUS } from './liveFeed.js';
import { makeId, readStored, writeStored } from './local.js';

/** Live and demo keep separate drafts, aliases and post lists. */
const LIVE_STORAGE_PREFIX = 'midnight.wall.live.';
const DEMO_STORAGE_PREFIX = 'midnight.wall.demo.';
const DRAFT_KEY = 'draft';
const MINE_KEY = 'mine';
const MAX_POSTS_IN_MEMORY = 200;
const MAX_REMEMBERED_OWN_POSTS = 100;
const DRAFT_SAVE_DELAY_MS = 300;
const TICK_MS = 1000;
const SECOND_MS = 1000;
/** Mirrors the server cooldown (api/wall/store.js) so the button counts down instead of failing. */
const POST_COOLDOWN_MS = 15_000;
const NOTICE_MS = 4000;
const NOTICE_POSTED = 'posted';
const NOTICE_REPORTED = 'reported';
const MINUTE_S = 60;
const HOUR_S = 3600;
const DAY_S = 86_400;

/**
 * @typedef {{id: string, seq?: number, name: string, mood: string, text: string, at: number, mine?: boolean, pending?: boolean}} WallItem
 */

/** Newest first; server order (seq) breaks ties between posts of the same millisecond. */
const byNewest = (a, b) => b.at - a.at || (b.seq ?? 0) - (a.seq ?? 0);

/**
 * Compact age such as "now", "4m", "2h".
 * @param {number} at
 * @param {number} now
 * @param {{now: string, minutes: string, hours: string, days: string}} labels
 */
export function wallAge(at, now, labels) {
  const seconds = Math.max(0, Math.floor((now - at) / SECOND_MS));
  if (seconds < MINUTE_S) return labels.now;
  if (seconds < HOUR_S) return labels.minutes.replace('{n}', String(Math.floor(seconds / MINUTE_S)));
  if (seconds < DAY_S) return labels.hours.replace('{n}', String(Math.floor(seconds / HOUR_S)));
  return labels.days.replace('{n}', String(Math.floor(seconds / DAY_S)));
}

export class WallState {
  /** Posts on screen, newest first. @type {WallItem[]} */
  posts = $state([]);
  /** Posts that arrived while the reader was scrolled away; shown on request so the list never jumps. @type {WallItem[]} */
  queued = $state([]);
  status = $state(WALL_STATUS.CONNECTING);
  readers = $state(0);
  loaded = $state(false);
  hasMore = $state(false);
  loadingOlder = $state(false);
  text = $state('');
  name = $state('');
  mood = $state(WALL_DEFAULT_MOOD);
  /** Honeypot: people never see or fill it. */
  website = $state('');
  sending = $state(false);
  /** A WALL_ERROR code, or '' */
  error = $state('');
  /** Short-lived confirmation key for the live region: 'posted' | 'reported' | '' */
  notice = $state('');
  now = $state(Date.now());
  cooldownUntil = $state(0);
  /** True while the list is scrolled to its top; set by the component. */
  atTop = true;

  textLeft = $derived(WALL_TEXT_MAX - wallLength(cleanWallText(this.text, true)));
  cooldownLeft = $derived(Math.max(0, Math.ceil((this.cooldownUntil - this.now) / SECOND_MS)));
  canPost = $derived(!this.sending && this.cooldownLeft === 0 && this.textLeft >= 0 && this.textLeft < WALL_TEXT_MAX);

  #feed;
  #prefix;
  /** @type {Set<string>} */
  #mine;
  /** The last submitted post, reused when the same text is retried so a retry cannot double-post. */
  #attempt = { id: '', text: '' };
  #tick = 0;
  #draftTimer = 0;
  #noticeTimer = 0;

  /** @param {{demo: boolean, apiBase?: string}} options */
  constructor({ demo, apiBase = '' }) {
    const handlers = {
      onPosts: (posts, meta) => this.#receive(posts, meta),
      onRemove: (id) => this.#remove(id),
      onStatus: (status) => (this.status = status),
      onReaders: (count) => (this.readers = count),
    };
    this.#feed = demo ? new DemoWallFeed(handlers) : new LiveWallFeed(handlers, apiBase);
    this.#prefix = demo ? DEMO_STORAGE_PREFIX : LIVE_STORAGE_PREFIX;
    this.#mine = new Set(readStored(this.#prefix + MINE_KEY, []));

    const draft = readStored(this.#prefix + DRAFT_KEY, {});
    this.text = typeof draft.text === 'string' ? draft.text : '';
    this.name = typeof draft.name === 'string' && draft.name ? draft.name : randomAlias();
    this.mood = WALL_MOODS.includes(draft.mood) ? draft.mood : WALL_DEFAULT_MOOD;
  }

  start() {
    this.#tick = setInterval(() => (this.now = Date.now()), TICK_MS);
    this.#feed.start();
  }

  stop() {
    clearInterval(this.#tick);
    clearTimeout(this.#draftTimer);
    clearTimeout(this.#noticeTimer);
    this.#saveDraft();
    this.#feed.stop();
  }

  /** Persists the composer shortly after the last keystroke. */
  draftChanged() {
    this.error = '';
    clearTimeout(this.#draftTimer);
    this.#draftTimer = setTimeout(() => this.#saveDraft(), DRAFT_SAVE_DELAY_MS);
  }

  shuffleName() {
    this.name = randomAlias();
    this.draftChanged();
  }

  /** Validates and sends the draft, showing it at once. @returns {Promise<boolean>} whether it was posted */
  async submit() {
    if (this.sending || this.cooldownLeft > 0) return false;
    const checked = checkWallPost({ name: this.name, mood: this.mood, text: this.text });
    if (!checked.ok) {
      this.error = checked.code;
      return false;
    }
    const { text } = checked.post;
    if (this.#attempt.text !== text) this.#attempt = { id: makeId(), text };
    /** @type {WallItem} */
    const optimistic = { ...checked.post, id: this.#attempt.id, at: Date.now(), mine: true, pending: true };
    const typed = this.text;

    this.error = '';
    this.sending = true;
    this.showQueued();
    this.#merge([optimistic]);
    this.text = '';
    try {
      const saved = await this.#feed.send({ ...optimistic, website: this.website });
      this.#mine.add(saved.id);
      writeStored(this.#prefix + MINE_KEY, [...this.#mine].slice(-MAX_REMEMBERED_OWN_POSTS));
      this.#merge([saved]);
      this.#coolDown(POST_COOLDOWN_MS);
      this.#announce(NOTICE_POSTED);
      this.#saveDraft();
      return true;
    } catch (failure) {
      // The words go back into the composer; nothing typed since is overwritten
      this.posts = this.posts.filter((post) => post.id !== optimistic.id);
      if (!this.text) this.text = typed;
      this.error = failure?.code ?? WALL_ERROR.BAD_REQUEST;
      if (failure?.retryAfter) this.#coolDown(failure.retryAfter * SECOND_MS);
      return false;
    } finally {
      this.sending = false;
    }
  }

  /** Hides the post for this reader at once and tells the wall. @param {string} id */
  async report(id) {
    this.#remove(id);
    this.#announce(NOTICE_REPORTED);
    // The post is already gone locally; a failed report is not worth interrupting the reader for
    await this.#feed.report(id).catch(() => {});
  }

  /** Moves posts held back while scrolled away into the list. */
  showQueued() {
    if (this.queued.length === 0) return;
    const held = this.queued;
    this.queued = [];
    this.#merge(held);
  }

  async loadOlder() {
    const oldest = this.posts.filter((post) => post.seq).at(-1);
    if (!oldest || this.loadingOlder) return;
    this.loadingOlder = true;
    try {
      const page = await this.#feed.older(oldest.seq);
      this.hasMore = page.hasMore;
      this.#merge(page.posts, false);
    } catch {
      // The button stays; the reader can try again
    } finally {
      this.loadingOlder = false;
    }
  }

  /** @param {WallItem[]} posts @param {{reset: boolean, hasMore?: boolean}} meta */
  #receive(posts, { reset, hasMore }) {
    this.loaded = true;
    if (reset) {
      this.hasMore = Boolean(hasMore);
      this.queued = [];
      this.posts = this.posts.filter((post) => post.pending);
      return this.#merge(posts);
    }
    const shown = new Set(this.posts.map((post) => post.id));
    const held = new Set(this.queued.map((post) => post.id));
    // A post already on screen (the reader's own, now confirmed) updates in place
    this.#merge(posts.filter((post) => shown.has(post.id)));
    const fresh = posts.filter((post) => !shown.has(post.id) && !held.has(post.id));
    if (this.atTop) return this.#merge(fresh);
    this.queued = [...fresh, ...this.queued].sort(byNewest);
  }

  /**
   * Adds or replaces posts by id, keeping the list sorted and bounded.
   * @param {WallItem[]} posts
   * @param {boolean} [trim] drop the oldest beyond the memory cap; off while paging back
   */
  #merge(posts, trim = true) {
    if (posts.length === 0) return;
    const byId = new Map(this.posts.map((post) => [post.id, post]));
    for (const post of posts) byId.set(post.id, { ...post, mine: post.mine || byId.get(post.id)?.mine || this.#mine.has(post.id) });
    const sorted = [...byId.values()].sort(byNewest);
    this.posts = trim ? sorted.slice(0, MAX_POSTS_IN_MEMORY) : sorted;
  }

  /** @param {string} id */
  #remove(id) {
    this.posts = this.posts.filter((post) => post.id !== id);
    this.queued = this.queued.filter((post) => post.id !== id);
  }

  /** Starts the countdown on the Post button from this instant, not from the last clock tick. @param {number} ms */
  #coolDown(ms) {
    this.now = Date.now();
    this.cooldownUntil = this.now + ms;
  }

  /** @param {string} notice */
  #announce(notice) {
    this.notice = notice;
    clearTimeout(this.#noticeTimer);
    this.#noticeTimer = setTimeout(() => (this.notice = ''), NOTICE_MS);
  }

  #saveDraft() {
    writeStored(this.#prefix + DRAFT_KEY, { text: this.text, name: this.name, mood: this.mood });
  }
}
