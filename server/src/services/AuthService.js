'use strict';
/**
 * AuthService.js
 *
 * All authentication business logic lives here.
 * Controllers stay thin — they validate input, call this service,
 * return the response. No JWT or bcrypt code outside this file.
 *
 * Security decisions documented inline.
 */

const bcrypt  = require('bcryptjs');
const jwt     = require('jsonwebtoken');
const crypto  = require('crypto');
const db      = require('../db');

// ── Config ────────────────────────────────────────────────────────────────────
const BCRYPT_ROUNDS       = parseInt(process.env.BCRYPT_ROUNDS, 10)       || 12;
const MAX_LOGIN_ATTEMPTS  = parseInt(process.env.MAX_LOGIN_ATTEMPTS, 10)  || 5;
const LOCK_MINUTES        = parseInt(process.env.LOCK_DURATION_MINUTES, 10) || 15;
const JWT_SECRET          = process.env.JWT_SECRET;
const JWT_EXPIRES_IN      = process.env.JWT_EXPIRES_IN      || '15m';
const JWT_REFRESH_SECRET  = process.env.JWT_REFRESH_SECRET;
const JWT_REFRESH_EXPIRES = process.env.JWT_REFRESH_EXPIRES_IN || '7d';

// ── Password policy ───────────────────────────────────────────────────────────
// Minimum 8 chars, at least one uppercase, one lowercase, one digit, one symbol.
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[@$!%*?&_\-#])[A-Za-z\d@$!%*?&_\-#]{8,72}$/;

function validatePasswordStrength(password) {
  if (!PASSWORD_REGEX.test(password)) {
    throw Object.assign(
      new Error(
        'Password must be 8–72 characters and include uppercase, lowercase, ' +
        'a digit, and a special character (@$!%*?&_-#).'
      ),
      { status: 400, code: 'WEAK_PASSWORD' }
    );
  }
}

// ── Token helpers ─────────────────────────────────────────────────────────────

/**
 * Sign a short-lived access JWT.
 * Payload is minimal — only immutable identity fields.
 */
function signAccessToken(user) {
  return jwt.sign(
    {
      sub:   user.id,          // standard JWT subject claim
      email: user.email,
      role:  user.role,
      name:  user.name,
    },
    JWT_SECRET,
    {
      expiresIn:  JWT_EXPIRES_IN,
      issuer:     'bakery-factory-api',
      audience:   'bakery-factory-client',
    }
  );
}

/**
 * Generate a cryptographically random opaque refresh token (not JWT).
 * Stored hashed in DB; plaintext returned to client once.
 * Using opaque tokens means they can be revoked without key rotation.
 */
function generateRefreshToken() {
  return crypto.randomBytes(48).toString('base64url');  // 64-char URL-safe
}

/**
 * Parse a "7d", "15m", "2h" string into milliseconds for DB expiry calc.
 */
function parseDuration(str) {
  const unit  = str.slice(-1);
  const value = parseInt(str.slice(0, -1), 10);
  const map   = { s: 1000, m: 60_000, h: 3_600_000, d: 86_400_000 };
  return value * (map[unit] || 86_400_000);
}

// ── Audit helper ──────────────────────────────────────────────────────────────

async function audit(event, { userId, email, ip, userAgent, metadata } = {}) {
  try {
    await db.query(
      `INSERT INTO auth_audit_log
         (user_id, email, event, ip_address, user_agent, metadata)
       VALUES ($1, $2, $3, $4::inet, $5, $6)`,
      [
        userId   ?? null,
        email    ?? null,
        event,
        ip       ?? null,
        userAgent ?? null,
        metadata ? JSON.stringify(metadata) : null,
      ]
    );
  } catch (err) {
    // Audit failure must NEVER break the main flow
    console.error('[auth:audit] Failed to write audit log:', err.message);
  }
}

// ── Core service methods ───────────────────────────────────────────────────────

/**
 * register — create a new user account.
 *
 * @param {{ name, email, password, role? }} data
 * @param {{ ip, userAgent }} ctx
 */
async function register(data, ctx = {}) {
  const { name, email, password, role = 'manager' } = data;

  validatePasswordStrength(password);

  // Validate role exists in DB
  const { rows: roleRows } = await db.query(
    `SELECT id FROM roles WHERE name = $1 AND is_active = TRUE`, [role]
  );
  if (!roleRows[0]) {
    throw Object.assign(new Error(`Role '${role}' does not exist`), { status: 400 });
  }

  const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);

  let newUser;
  try {
    const { rows } = await db.query(
      `INSERT INTO users (name, email, password, role, role_id, password_changed_at)
       VALUES ($1, $2, $3, $4, $5, NOW())
       RETURNING id, name, email, role, is_active, created_at`,
      [name, email, hash, role, roleRows[0].id]
    );
    newUser = rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw Object.assign(new Error('Email already registered'), { status: 409, code: 'EMAIL_EXISTS' });
    }
    throw err;
  }

  await audit('register', { userId: newUser.id, email, ip: ctx.ip, userAgent: ctx.userAgent, metadata: { role } });
  return newUser;
}

/**
 * login — verify credentials and issue token pair.
 *
 * Returns { accessToken, refreshToken, user }
 * on success. Throws on failure (do NOT reveal whether email exists).
 */
async function login({ email, password }, ctx = {}) {
  // Single DB query — always run bcrypt even if user not found (timing attack defence)
  const { rows } = await db.query(
    `SELECT u.*, r.permissions
     FROM   users u
     LEFT   JOIN roles r ON r.name = u.role AND r.is_active = TRUE
     WHERE  u.email = $1`,
    [email]
  );

  const user    = rows[0];
  const FAKE_HASH = '$2a$12$invalidhashusedtoblindtiminginvalidhash/invalid';

  // ── Brute-force: check lock before bcrypt ──────────────────────────────────
  if (user?.locked_until && user.locked_until > new Date()) {
    await audit('login_failure', { userId: user.id, email, ip: ctx.ip, userAgent: ctx.userAgent,
      metadata: { reason: 'account_locked', locked_until: user.locked_until } });
    throw Object.assign(
      new Error(`Account locked. Try again after ${user.locked_until.toISOString()}`),
      { status: 423, code: 'ACCOUNT_LOCKED' }
    );
  }

  // Always compare — prevents email enumeration via timing
  const hashToCompare = user ? user.password : FAKE_HASH;
  const passwordMatch = await bcrypt.compare(password, hashToCompare);

  if (!user || !passwordMatch || !user.is_active) {
    if (user) {
      // Increment failed attempts
      const newAttempts = (user.login_attempts || 0) + 1;
      const lockUntil   = newAttempts >= MAX_LOGIN_ATTEMPTS
        ? new Date(Date.now() + LOCK_MINUTES * 60_000)
        : null;

      await db.query(
        `UPDATE users
         SET    login_attempts = $1, locked_until = $2
         WHERE  id = $3`,
        [newAttempts, lockUntil, user.id]
      );

      if (lockUntil) {
        await audit('account_locked', { userId: user.id, email, ip: ctx.ip,
          metadata: { attempts: newAttempts, locked_until: lockUntil } });
      }
    }

    await audit('login_failure', { email, ip: ctx.ip, userAgent: ctx.userAgent,
      metadata: { reason: !user ? 'email_not_found' : !passwordMatch ? 'wrong_password' : 'inactive' } });

    // Uniform error — no detail about which field is wrong
    throw Object.assign(new Error('Invalid email or password'), { status: 401, code: 'INVALID_CREDENTIALS' });
  }

  // ── Success ────────────────────────────────────────────────────────────────
  // Reset failed attempts, record last login
  await db.query(
    `UPDATE users
     SET login_attempts = 0, locked_until = NULL,
         last_login_at  = NOW(), last_login_ip = $1::inet
     WHERE id = $2`,
    [ctx.ip ?? null, user.id]
  );

  const accessToken   = signAccessToken(user);
  const refreshToken  = generateRefreshToken();
  const refreshHash   = await bcrypt.hash(refreshToken, 10);  // 10 rounds — not user pwd
  const expiresAt     = new Date(Date.now() + parseDuration(JWT_REFRESH_EXPIRES));

  await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, device_hint, ip_address, expires_at)
     VALUES ($1, $2, $3, $4::inet, $5)`,
    [user.id, refreshHash, ctx.deviceHint ?? null, ctx.ip ?? null, expiresAt]
  );

  await audit('login_success', { userId: user.id, email, ip: ctx.ip, userAgent: ctx.userAgent,
    metadata: { role: user.role } });

  const { password: _, ...safeUser } = user;
  return { accessToken, refreshToken, user: safeUser };
}

/**
 * refreshTokens — exchange a valid refresh token for a new token pair.
 * Implements refresh token rotation: old token is revoked, new one issued.
 */
async function refreshTokens(incomingToken, ctx = {}) {
  if (!incomingToken) {
    throw Object.assign(new Error('Refresh token required'), { status: 401 });
  }

  // Find candidate refresh tokens for all non-expired, non-revoked rows
  // We must try bcrypt.compare on each — can't query by hash directly
  // Mitigate by limiting to tokens for a reasonable window (last 7 days)
  const { rows: candidates } = await db.query(
    `SELECT rt.*, u.id AS uid, u.name, u.email, u.role, u.is_active
     FROM   refresh_tokens rt
     JOIN   users u ON u.id = rt.user_id
     WHERE  rt.revoked_at IS NULL
     AND    rt.expires_at > NOW()
     ORDER BY rt.created_at DESC
     LIMIT  200`                // cap brute-force via large query
  );

  let matched = null;
  for (const row of candidates) {
    const ok = await bcrypt.compare(incomingToken, row.token_hash);
    if (ok) { matched = row; break; }
  }

  if (!matched || !matched.is_active) {
    await audit('token_refresh_failure', { ip: ctx.ip, userAgent: ctx.userAgent,
      metadata: { reason: !matched ? 'token_not_found' : 'user_inactive' } });
    throw Object.assign(new Error('Invalid or expired refresh token'), { status: 401, code: 'INVALID_REFRESH' });
  }

  // Rotation: revoke old token immediately
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = NOW(), revoke_reason = 'rotated'
     WHERE id = $1`,
    [matched.id]
  );

  // Issue new pair
  const user         = { id: matched.uid, name: matched.name, email: matched.email, role: matched.role };
  const accessToken  = signAccessToken(user);
  const newRefresh   = generateRefreshToken();
  const newHash      = await bcrypt.hash(newRefresh, 10);
  const expiresAt    = new Date(Date.now() + parseDuration(JWT_REFRESH_EXPIRES));

  await db.query(
    `INSERT INTO refresh_tokens (user_id, token_hash, device_hint, ip_address, expires_at)
     VALUES ($1, $2, $3, $4::inet, $5)`,
    [matched.uid, newHash, ctx.deviceHint ?? null, ctx.ip ?? null, expiresAt]
  );

  await audit('token_refresh', { userId: matched.uid, email: matched.email,
    ip: ctx.ip, userAgent: ctx.userAgent });

  return { accessToken, refreshToken: newRefresh };
}

/**
 * logout — revoke the supplied refresh token.
 * Access tokens expire naturally (short TTL), no server-side revocation needed.
 */
async function logout(incomingToken, userId, ctx = {}) {
  if (!incomingToken) return;   // already logged out

  const { rows: candidates } = await db.query(
    `SELECT id, token_hash FROM refresh_tokens
     WHERE  user_id = $1 AND revoked_at IS NULL AND expires_at > NOW()`,
    [userId]
  );

  for (const row of candidates) {
    const ok = await bcrypt.compare(incomingToken, row.token_hash);
    if (ok) {
      await db.query(
        `UPDATE refresh_tokens SET revoked_at = NOW(), revoke_reason = 'logout'
         WHERE id = $1`,
        [row.id]
      );
      break;
    }
  }

  await audit('logout', { userId, ip: ctx.ip, userAgent: ctx.userAgent });
}

/**
 * changePassword — hash new password, revoke all refresh tokens (force re-login).
 */
async function changePassword(userId, { currentPassword, newPassword }, ctx = {}) {
  validatePasswordStrength(newPassword);

  const { rows } = await db.query('SELECT * FROM users WHERE id = $1', [userId]);
  const user = rows[0];

  if (!user || !(await bcrypt.compare(currentPassword, user.password))) {
    throw Object.assign(new Error('Current password is incorrect'), { status: 401 });
  }

  if (await bcrypt.compare(newPassword, user.password)) {
    throw Object.assign(new Error('New password must differ from current password'), { status: 400 });
  }

  const hash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);

  await db.query(
    `UPDATE users SET password = $1, password_changed_at = NOW(),
         login_attempts = 0, locked_until = NULL
     WHERE id = $2`,
    [hash, userId]
  );

  // Revoke ALL refresh tokens for this user — forces re-login on all devices
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = NOW(), revoke_reason = 'password_change'
     WHERE user_id = $1 AND revoked_at IS NULL`,
    [userId]
  );

  await audit('password_change', { userId, email: user.email, ip: ctx.ip, userAgent: ctx.userAgent });
}

/**
 * getProfile — return full user record + role permissions.
 */
async function getProfile(userId) {
  const { rows } = await db.query(
    `SELECT u.id, u.name, u.email, u.role, u.is_active,
            u.last_login_at, u.last_login_ip, u.created_at,
            r.permissions, r.description AS role_description
     FROM   users u
     LEFT   JOIN roles r ON r.name = u.role AND r.is_active = TRUE
     WHERE  u.id = $1`,
    [userId]
  );

  if (!rows[0]) {
    throw Object.assign(new Error('User not found'), { status: 404 });
  }

  return rows[0];
}

/**
 * verifyAccessToken — validate a JWT and return its decoded payload.
 * Used by the authenticate middleware.
 */
function verifyAccessToken(token) {
  try {
    return jwt.verify(token, JWT_SECRET, {
      issuer:   'bakery-factory-api',
      audience: 'bakery-factory-client',
    });
  } catch (err) {
    const isExpired = err.name === 'TokenExpiredError';
    throw Object.assign(
      new Error(isExpired ? 'Access token expired' : 'Invalid access token'),
      { status: 401, code: isExpired ? 'TOKEN_EXPIRED' : 'TOKEN_INVALID' }
    );
  }
}

module.exports = {
  register,
  login,
  refreshTokens,
  logout,
  changePassword,
  getProfile,
  verifyAccessToken,
  audit,
};
