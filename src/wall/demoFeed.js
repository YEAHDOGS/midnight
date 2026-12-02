// Demo transport for the wall: no network at all. It seeds a believable wall, drips in simulated posts,
// and keeps the visitor's own posts in localStorage under demo-only keys. Same contract as liveFeed.js.
import DEMO from './demo-posts.json';
import STRINGS from './wall.strings.json';
import { WALL_STATUS } from './liveFeed.js';
import { makeId, readStored, writeStored } from './local.js';

/** Demo-only storage key, so demo posts never mix with anything from the live wall. */
export const DEMO_POSTS_KEY = 'midnight.wall.demo.posts';

const MAX_STORED_POSTS = 50;
const MINUTE_MS = 60_000;
const INCOMING_MIN_MS = 4000;
const INCOMING_SPREAD_MS = 7000;
const SEND_DELAY_MS = 350;
const READERS_START = 184;
const READERS_MIN = 120;
const READERS_DRIFT = 7;

/** @param {string[]} words */
const pick = (words) => words[Math.floor(Math.random() * words.length)];

/** A two-word alias from the wall's word lists, e.g. "Quiet Moth". */
export const randomAlias = () => `${pick(STRINGS.aliasFirst)} ${pick(STRINGS.aliasSecond)}`;

export class DemoWallFeed {
  #handlers;
  #timer = 0;
  #readers = READERS_START;
  #next = 0;
  /** Simulated posts in a fresh random order for each visit. */
  #queue = [...DEMO.incoming].sort(() => Math.random() - 0.5);

  /** @param {{onPosts: Function, onRemove: Function, onStatus: Function, onReaders: Function}} handlers */
  constructor(handlers) {
    this.#handlers = handlers;
  }

  start() {
    const now = Date.now();
    const seeded = DEMO.seed.map(({ minutesAgo, ...post }) => ({ ...post, id: makeId(), at: now - minutesAgo * MINUTE_MS }));
    this.#handlers.onStatus(WALL_STATUS.DEMO);
    this.#handlers.onReaders(this.#readers);
    this.#handlers.onPosts([...readStored(DEMO_POSTS_KEY, []), ...seeded], { reset: true, hasMore: false });
    this.#schedule();
  }

  stop() {
    clearTimeout(this.#timer);
  }

  /** Stores the post on this device only. @param {{id: string, name: string, mood: string, text: string}} post */
  async send({ id, name, mood, text }) {
    await new Promise((resolve) => setTimeout(resolve, SEND_DELAY_MS));
    const saved = { id, name, mood, text, at: Date.now() };
    writeStored(DEMO_POSTS_KEY, [saved, ...readStored(DEMO_POSTS_KEY, [])].slice(0, MAX_STORED_POSTS));
    return saved;
  }

  /** @param {string} id */
  async report(id) {
    writeStored(DEMO_POSTS_KEY, readStored(DEMO_POSTS_KEY, []).filter((post) => post.id !== id));
  }

  async older() {
    return { posts: [], hasMore: false };
  }

  #schedule() {
    this.#timer = setTimeout(() => {
      const script = this.#queue[this.#next++ % this.#queue.length];
      this.#readers = Math.max(READERS_MIN, this.#readers + Math.round((Math.random() - 0.5) * READERS_DRIFT));
      this.#handlers.onReaders(this.#readers);
      // A hidden tab keeps its place; posts resume when the visitor looks again
      if (!document.hidden) this.#handlers.onPosts([{ ...script, id: makeId(), name: randomAlias(), at: Date.now() }], { reset: false });
      this.#schedule();
    }, INCOMING_MIN_MS + Math.random() * INCOMING_SPREAD_MS);
  }
}
