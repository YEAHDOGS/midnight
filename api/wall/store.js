// Wall storage and abuse rules on a Durable Object's SQLite database (ctx.storage.sql).
// Synchronous and free of platform APIs beyond `sql.exec`, so api/wall/wall.test.js runs it on node:sqlite.
import { WALL_ERROR, checkWallPost } from '../../src/wall/rules.js';

export const PAGE_DEFAULT = 40;
export const PAGE_MAX = 100;
/** One post per author per cooldown. */
export const POST_COOLDOWN_MS = 15_000;
export const POSTS_PER_HOUR_MAX = 20;
/** The same author cannot repeat the same text inside this window. */
export const DUPLICATE_WINDOW_MS = 10 * 60_000;
/** Wall-wide brake against a distributed flood. */
export const WALL_POSTS_PER_MINUTE_MAX = 90;
/** Distinct reporters needed to hide a post from everyone. */
export const REPORTS_TO_HIDE = 3;
export const REPORTS_PER_HOUR_MAX = 10;
/** Older posts are deleted so the wall stays small on the free tier. */
export const RETAINED_POSTS = 5000;

const HOUR_MS = 60 * 60_000;
const MINUTE_MS = 60_000;
const SECOND_MS = 1000;
const BUSY_RETRY_S = 30;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const POST_COLUMNS = 'seq, id, name, mood, body, created_at';
// The Durable Object owns this database, so its schema lives here rather than in api/migrations (D1 only)
const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS posts (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    id TEXT NOT NULL UNIQUE,
    author_key TEXT NOT NULL,
    name TEXT NOT NULL,
    mood TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    hidden INTEGER NOT NULL DEFAULT 0
  )`,
  'CREATE INDEX IF NOT EXISTS posts_author ON posts (author_key, created_at)',
  'CREATE INDEX IF NOT EXISTS posts_created ON posts (created_at)',
  `CREATE TABLE IF NOT EXISTS reports (
    post_id TEXT NOT NULL,
    reporter_key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    PRIMARY KEY (post_id, reporter_key)
  )`,
  'CREATE INDEX IF NOT EXISTS reports_reporter ON reports (reporter_key, created_at)',
];

/**
 * @typedef {{id: string, seq: number, name: string, mood: string, text: string, at: number}} WallPost
 * @typedef {{posts: WallPost[], reset: boolean, hasMore: boolean, latestSeq: number}} WallPage
 * @typedef {{ok: true, created: boolean, post: WallPost} | {ok: false, status: number, code: string, retryAfter?: number}} AddResult
 */

/** @param {any} row @returns {WallPost} */
const toPost = (row) => ({ id: row.id, seq: row.seq, name: row.name, mood: row.mood, text: row.body, at: row.created_at });
/** @param {number} status @param {string} code @param {number} [retryAfterMs] */
const refuse = (status, code, retryAfterMs) => ({
  ok: /** @type {const} */ (false),
  status,
  code,
  ...(retryAfterMs === undefined ? {} : { retryAfter: Math.max(1, Math.ceil(retryAfterMs / SECOND_MS)) }),
});
/** @param {unknown} value @param {number} fallback */
const toSeq = (value, fallback) => {
  const seq = Number.parseInt(String(value ?? ''), 10);
  return Number.isSafeInteger(seq) && seq >= 0 ? seq : fallback;
};

export class WallStore {
  /** @param {{exec: (query: string, ...bindings: any[]) => {toArray: () => any[]}}} sql */
  constructor(sql) {
    this.sql = sql;
    for (const statement of SCHEMA) sql.exec(statement);
  }

  /** Highest sequence number ever issued, hidden posts included. */
  latestSeq() {
    return this.sql.exec('SELECT COALESCE(MAX(seq), 0) AS latest FROM posts').toArray()[0].latest;
  }

  /**
   * Visible posts, newest first. `after` returns what a reconnecting reader missed; when that is more
   * than one page the reader is told to `reset` to the newest page instead.
   * @param {{limit?: unknown, before?: unknown, after?: unknown}} [query]
   * @returns {WallPage}
   */
  page(query = {}) {
    const limit = Math.min(Math.max(toSeq(query.limit, PAGE_DEFAULT), 1), PAGE_MAX);
    const after = toSeq(query.after, 0);
    const before = toSeq(query.before, Number.MAX_SAFE_INTEGER);
    const rows = this.sql
      .exec(`SELECT ${POST_COLUMNS} FROM posts WHERE hidden = 0 AND seq > ? AND seq < ? ORDER BY seq DESC LIMIT ?`, after, before, limit + 1)
      .toArray();
    const hasMore = rows.length > limit;
    return {
      posts: rows.slice(0, limit).map(toPost),
      reset: after === 0 || hasMore,
      hasMore,
      latestSeq: this.latestSeq(),
    };
  }

  /**
   * Validates, rate-limits and stores a post. Re-sending the same id by the same author returns the
   * stored post, so a client can safely retry after a dropped response.
   * @param {any} input `{id, name, mood, text}`; id is a client-made UUID
   * @param {string} authorKey opaque per-visitor key from api/wall/handler.js
   * @param {number} now
   * @returns {AddResult}
   */
  add(input, authorKey, now) {
    if (typeof input?.id !== 'string' || !UUID_PATTERN.test(input.id)) return refuse(400, WALL_ERROR.BAD_REQUEST);
    const checked = checkWallPost(input);
    if (!checked.ok) return refuse(400, checked.code);

    const existing = this.sql.exec(`SELECT ${POST_COLUMNS}, author_key FROM posts WHERE id = ?`, input.id).toArray()[0];
    if (existing) {
      return existing.author_key === authorKey ? { ok: true, created: false, post: toPost(existing) } : refuse(409, WALL_ERROR.ID_TAKEN);
    }

    const recent = this.sql
      .exec('SELECT body, created_at FROM posts WHERE author_key = ? AND created_at > ? ORDER BY created_at DESC LIMIT ?', authorKey, now - HOUR_MS, POSTS_PER_HOUR_MAX)
      .toArray();
    if (recent.length >= POSTS_PER_HOUR_MAX) return refuse(429, WALL_ERROR.HOURLY, recent[recent.length - 1].created_at + HOUR_MS - now);
    if (recent.length > 0 && now - recent[0].created_at < POST_COOLDOWN_MS) {
      return refuse(429, WALL_ERROR.COOLDOWN, recent[0].created_at + POST_COOLDOWN_MS - now);
    }
    const repeated = checked.post.text.toLowerCase();
    if (recent.some((row) => now - row.created_at < DUPLICATE_WINDOW_MS && row.body.toLowerCase() === repeated)) {
      return refuse(409, WALL_ERROR.DUPLICATE);
    }
    const lastMinute = this.sql.exec('SELECT COUNT(*) AS total FROM posts WHERE created_at > ?', now - MINUTE_MS).toArray()[0].total;
    if (lastMinute >= WALL_POSTS_PER_MINUTE_MAX) return refuse(503, WALL_ERROR.BUSY, BUSY_RETRY_S * SECOND_MS);

    const { name, mood, text } = checked.post;
    const row = this.sql
      .exec(`INSERT INTO posts (id, author_key, name, mood, body, created_at) VALUES (?, ?, ?, ?, ?, ?) RETURNING ${POST_COLUMNS}`, input.id, authorKey, name, mood, text, now)
      .toArray()[0];
    this.sql.exec('DELETE FROM posts WHERE seq <= ?', row.seq - RETAINED_POSTS);
    this.sql.exec('DELETE FROM reports WHERE created_at < ?', now - 24 * HOUR_MS);
    return { ok: true, created: true, post: toPost(row) };
  }

  /**
   * Records one report per visitor per post; enough distinct reporters hide the post.
   * @param {string} id
   * @param {string} reporterKey
   * @param {number} now
   * @returns {{ok: true, hidden: boolean} | {ok: false, status: number, code: string, retryAfter?: number}}
   */
  report(id, reporterKey, now) {
    const post = this.sql.exec('SELECT id FROM posts WHERE id = ? AND hidden = 0', id).toArray()[0];
    if (!post) return refuse(404, WALL_ERROR.NOT_FOUND);
    const spent = this.sql.exec('SELECT COUNT(*) AS total FROM reports WHERE reporter_key = ? AND created_at > ?', reporterKey, now - HOUR_MS).toArray()[0].total;
    if (spent >= REPORTS_PER_HOUR_MAX) return refuse(429, WALL_ERROR.HOURLY, HOUR_MS);

    this.sql.exec('INSERT OR IGNORE INTO reports (post_id, reporter_key, created_at) VALUES (?, ?, ?)', id, reporterKey, now);
    const reporters = this.sql.exec('SELECT COUNT(*) AS total FROM reports WHERE post_id = ?', id).toArray()[0].total;
    if (reporters < REPORTS_TO_HIDE) return { ok: true, hidden: false };
    this.sql.exec('UPDATE posts SET hidden = 1 WHERE id = ?', id);
    return { ok: true, hidden: true };
  }
}
