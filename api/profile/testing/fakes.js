// Test doubles for the two bindings the profile module uses. The D1 double is real SQLite running the
// real migration, so constraints and transactions behave as they do on Cloudflare. Test-only: never
// imported by the Worker or the app.
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const MIGRATIONS_DIR = fileURLToPath(new URL('../../migrations/', import.meta.url));
const PROFILE_MIGRATION_SUFFIX = '_profiles.sql';

/** Yields to other pending work, the way a network round trip to D1 or R2 would. */
const roundTrip = () => new Promise((resolve) => setImmediate(resolve));

/** @param {DatabaseSync} sqlite @param {string} sql @param {unknown[]} params */
function execute(sqlite, sql, params) {
  const results = sqlite.prepare(sql).all(...params);
  return { success: true, results, meta: {} };
}

/** A D1Database look-alike: prepare/bind/first/all/run and transactional batch. */
export function createFakeD1() {
  const sqlite = new DatabaseSync(':memory:');
  for (const file of readdirSync(MIGRATIONS_DIR).filter((name) => name.endsWith(PROFILE_MIGRATION_SUFFIX)).sort()) {
    sqlite.exec(readFileSync(MIGRATIONS_DIR + file, 'utf8'));
  }
  /** @param {string} sql @param {unknown[]} params */
  const statement = (sql, params = []) => ({
    sql,
    params,
    bind: (...next) => statement(sql, next),
    async all() {
      await roundTrip();
      return execute(sqlite, sql, params);
    },
    async run() {
      await roundTrip();
      return execute(sqlite, sql, params);
    },
    async first() {
      await roundTrip();
      return execute(sqlite, sql, params).results[0] ?? null;
    },
  });
  return {
    sqlite,
    prepare: (sql) => statement(sql),
    /** Like D1: the statements run as one transaction and roll back together. */
    async batch(statements) {
      await roundTrip();
      sqlite.exec('BEGIN');
      try {
        const results = statements.map((item) => execute(sqlite, item.sql, item.params));
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

/** An R2Bucket look-alike holding objects in memory, with switches to make the next calls fail. */
export function createFakeR2() {
  /** @type {Map<string, {bytes: Uint8Array, httpMetadata: unknown, customMetadata: unknown}>} */
  const objects = new Map();
  const bucket = {
    objects,
    failPuts: false,
    failDeletes: false,
    async put(key, value, options = {}) {
      await roundTrip();
      if (bucket.failPuts) throw new Error('R2 put failed');
      objects.set(key, { bytes: new Uint8Array(value), httpMetadata: options.httpMetadata, customMetadata: options.customMetadata });
    },
    async get(key, options = {}) {
      await roundTrip();
      const object = objects.get(key);
      if (!object) return null;
      const { offset = 0, length = object.bytes.length - offset } = options.range ?? {};
      const slice = object.bytes.slice(offset, offset + length);
      return { body: new Blob([slice]).stream(), size: object.bytes.length, httpMetadata: object.httpMetadata };
    },
    async delete(keys) {
      await roundTrip();
      if (bucket.failDeletes) throw new Error('R2 delete failed');
      for (const key of [keys].flat()) objects.delete(key);
    },
  };
  return bucket;
}

/** A fresh, empty environment. */
export function createFakeEnv() {
  return { DB: createFakeD1(), PROFILE_MEDIA: createFakeR2() };
}
