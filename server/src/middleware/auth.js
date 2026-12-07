'use strict';
/**
 * middleware/auth.js
 *
 * authenticate      — verify JWT, attach req.user, load role permissions
 * requireRole(r)    — allow any of the specified roles
 * requireOwner      — shorthand: role = 'owner'
 * requireAdmin      — shorthand: role = 'owner' | 'admin'
 * requireManager    — shorthand: role = 'owner' | 'manager'
 * requireCashier    — shorthand: role that has 'sales:write' permission
 * requirePermission — check a specific permission string
 */

const AuthService      = require('../services/AuthService');
const PermissionCache  = require('../services/PermissionCache');

// ── Utility ───────────────────────────────────────────────────────────────────

function unauthorized(res, message = 'Unauthorised', code = 'UNAUTHORIZED') {
  return res.status(401).json({ error: message, code });
}

function forbidden(res, message = 'Forbidden', code = 'FORBIDDEN') {
  return res.status(403).json({ error: message, code });
}

// ── 1. authenticate ───────────────────────────────────────────────────────────
/**
 * Validates the Bearer JWT in Authorization header.
 * On success sets:
 *   req.user        — { sub, email, role, name, iat, exp }
 *   req.permissions — string[] from PermissionCache
 */
async function authenticate(req, res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    return unauthorized(res, 'No token provided', 'NO_TOKEN');
  }

  const token = header.split(' ')[1];
  try {
    const decoded      = AuthService.verifyAccessToken(token);
    req.user           = decoded;
    req.permissions    = await PermissionCache.getPermissions(decoded.role);
    next();
  } catch (err) {
    return unauthorized(res, err.message, err.code || 'TOKEN_INVALID');
  }
}

// ── 2. requireRole(...roles) ──────────────────────────────────────────────────
/**
 * Factory — creates middleware that allows only the specified roles.
 *
 * @example
 *   router.delete('/:id', authenticate, requireRole('owner', 'manager'), ctrl.delete)
 */
function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return unauthorized(res);
    if (allowedRoles.includes(req.user.role)) return next();
    return forbidden(res, `Role '${req.user.role}' is not permitted here`);
  };
}

// ── 3. requireOwner ───────────────────────────────────────────────────────────
const requireOwner = requireRole('owner');

// ── 4. requireAdmin ───────────────────────────────────────────────────────────
// 'admin' is a synonym for 'owner' in this schema; both are listed.
const requireAdmin = requireRole('owner', 'admin');

// ── 5. requireManager ─────────────────────────────────────────────────────────
const requireManager = requireRole('owner', 'manager');

// ── 6. requireCashier ─────────────────────────────────────────────────────────
// A "cashier" is any user who has the 'sales:write' permission.
// This is permission-based, not role-name-based, making it role-agnostic.
async function requireCashier(req, res, next) {
  if (!req.user) return unauthorized(res);
  const ok = await PermissionCache.hasPermission(req.user.role, 'sales:write');
  if (!ok) return forbidden(res, 'Sales permission required');
  next();
}

// ── 7. requirePermission(perm) ───────────────────────────────────────────────
/**
 * Generic permission middleware factory.
 *
 * @example
 *   router.get('/report', authenticate, requirePermission('reports:read'), ctrl.report)
 */
function requirePermission(permission) {
  return async (req, res, next) => {
    if (!req.user) return unauthorized(res);
    const ok = await PermissionCache.hasPermission(req.user.role, permission);
    if (!ok) {
      await AuthService.audit('access_denied', {
        userId: req.user.sub,
        email:  req.user.email,
        ip:     req.ip,
        metadata: { permission, role: req.user.role, path: req.path },
      });
      return forbidden(res, `Permission '${permission}' required`);
    }
    next();
  };
}

// ── 8. optionalAuthenticate ──────────────────────────────────────────────────
/**
 * Like authenticate but does NOT reject unauthenticated requests.
 * Sets req.user if a valid token is present, leaves it undefined otherwise.
 * Useful for endpoints that behave differently for auth vs anon users.
 */
async function optionalAuthenticate(req, _res, next) {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return next();
  const token = header.split(' ')[1];
  try {
    req.user        = AuthService.verifyAccessToken(token);
    req.permissions = await PermissionCache.getPermissions(req.user.role);
  } catch {
    // Silently ignore invalid/expired token for optional check
  }
  next();
}

module.exports = {
  authenticate,
  requireRole,
  requireOwner,
  requireAdmin,
  requireManager,
  requireCashier,
  requirePermission,
  optionalAuthenticate,
};
