'use strict';
/**
 * PermissionCache.js
 *
 * In-memory TTL cache for role → permissions lookup.
 * Avoids a DB round-trip on every authenticated request.
 *
 * Cache key : role name (string)   e.g. 'owner'
 * Cache val : string[] permissions e.g. ['sales:write', 'reports:read']
 * TTL       : PERM_CACHE_TTL_SECONDS (default 300 s = 5 min)
 *
 * Thread safety: Node.js is single-threaded so a plain Map is safe.
 */

const db = require('../db');

const TTL_MS = (parseInt(process.env.PERM_CACHE_TTL_SECONDS, 10) || 300) * 1000;

/** @type {Map<string, { permissions: string[], expiresAt: number }>} */
const _cache = new Map();

/**
 * Returns the permissions array for a given role name.
 * Hits DB only on cache miss or expiry.
 *
 * @param {string} roleName
 * @returns {Promise<string[]>}
 */
async function getPermissions(roleName) {
  const cached = _cache.get(roleName);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.permissions;
  }

  // Cache miss — query DB
  const { rows } = await db.query(
    `SELECT permissions FROM roles WHERE name = $1 AND is_active = TRUE`,
    [roleName]
  );

  const permissions = rows[0]?.permissions ?? [];

  _cache.set(roleName, {
    permissions,
    expiresAt: Date.now() + TTL_MS,
  });

  return permissions;
}

/**
 * Returns true if the given role has the requested permission.
 * Permission format: 'resource:action'  e.g. 'sales:write'
 * Rules:
 *   - '*' grants everything
 *   - 'resource:write' implicitly grants 'resource:read'
 *
 * @param {string} roleName
 * @param {string} permission
 * @returns {Promise<boolean>}
 */
async function hasPermission(roleName, permission) {
  const perms = await getPermissions(roleName);
  if (perms.includes('*') || perms.includes(permission)) return true;

  // write implies read for the same resource
  if (permission.endsWith(':read')) {
    const writeEquiv = permission.replace(':read', ':write');
    if (perms.includes(writeEquiv)) return true;
  }
  return false;
}

/**
 * Invalidate cache for one role (call after role permissions are updated).
 * @param {string} roleName
 */
function invalidate(roleName) {
  _cache.delete(roleName);
}

/** Flush the entire cache (e.g. after a bulk role update). */
function flush() {
  _cache.clear();
}

/** Diagnostic: returns all cached entries with TTL info. */
function inspect() {
  const now = Date.now();
  const result = {};
  for (const [role, entry] of _cache.entries()) {
    result[role] = {
      permissions: entry.permissions,
      ttl_ms_remaining: Math.max(0, entry.expiresAt - now),
    };
  }
  return result;
}

module.exports = { getPermissions, hasPermission, invalidate, flush, inspect };
