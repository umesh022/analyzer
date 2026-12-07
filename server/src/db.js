'use strict';
/**
 * db.js — PostgreSQL connection pool
 *
 * Design decisions:
 *  - Pool is created lazily (first access) so this module is safe to
 *    require before dotenv.config() has run in tests or CLI scripts.
 *  - testConnection() is exported so index.js can verify DB reachability
 *    at startup and emit a clear diagnostic before the HTTP server starts.
 *  - All config is read at getPool() call time, not at module load time,
 *    ensuring process.env is fully populated by the caller first.
 */

const { Pool } = require('pg');

let _pool = null;

/**
 * Returns the singleton Pool, creating it on first call.
 * Must be called after dotenv.config() has run.
 */
function getPool() {
  if (_pool) return _pool;

  _pool = new Pool({
    host:               process.env.DB_HOST     || 'localhost',
    port:               parseInt(process.env.DB_PORT, 10) || 5432,
    database:           process.env.DB_NAME     || 'bakery_factory',
    user:               process.env.DB_USER     || 'postgres',
    password:           process.env.DB_PASSWORD || '',
    max:                parseInt(process.env.DB_POOL_MAX, 10) || 10,
    idleTimeoutMillis:  30_000,
    connectionTimeoutMillis: 5_000,
  });

  _pool.on('error', (err, client) => {
    // Log unexpected idle-client errors but do not crash — pg will retry.
    console.error('[db] Unexpected pool client error:', err.message);
  });

  return _pool;
}

/**
 * Runs a cheap SELECT 1 to verify the database is reachable.
 * Returns { ok: true, latencyMs } on success, { ok: false, error } on failure.
 */
async function testConnection() {
  const start = Date.now();
  let client;
  try {
    client = await getPool().connect();
    await client.query('SELECT 1');
    return { ok: true, latencyMs: Date.now() - start };
  } catch (err) {
    return { ok: false, error: err.message };
  } finally {
    if (client) client.release();
  }
}

/**
 * Gracefully end the pool (call during SIGTERM/SIGINT shutdown).
 */
async function closePool() {
  if (_pool) {
    await _pool.end();
    _pool = null;
  }
}

module.exports = {
  /** Execute a parameterised query. */
  query: (text, params) => getPool().query(text, params),
  /** Access the raw pool (for transactions that need a dedicated client). */
  get pool() { return getPool(); },
  testConnection,
  closePool,
};
