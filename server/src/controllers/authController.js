'use strict';
/**
 * authController.js
 *
 * Thin HTTP layer — validates request context, delegates to AuthService,
 * shapes the HTTP response. No business logic here.
 *
 * Routes:
 *   POST /api/auth/register
 *   POST /api/auth/login
 *   POST /api/auth/refresh
 *   POST /api/auth/logout
 *   GET  /api/auth/profile
 *   PUT  /api/auth/password
 */

const AuthService = require('../services/AuthService');

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Extract client IP, honouring X-Forwarded-For behind a proxy. */
function getClientIp(req) {
  return (
    req.headers['x-forwarded-for']?.split(',')[0]?.trim() ||
    req.socket?.remoteAddress ||
    null
  );
}

/** Build request context passed to AuthService for audit logging. */
function requestCtx(req) {
  return {
    ip:         getClientIp(req),
    userAgent:  req.headers['user-agent'] ?? null,
    deviceHint: req.headers['user-agent']?.slice(0, 120) ?? null,
  };
}

// ── POST /api/auth/register ───────────────────────────────────────────────────
exports.register = async (req, res) => {
  const { name, email, password, role } = req.body;

  const user = await AuthService.register(
    { name, email, password, role },
    requestCtx(req)
  );

  res.status(201).json({
    message: 'Registration successful',
    user: {
      id:         user.id,
      name:       user.name,
      email:      user.email,
      role:       user.role,
      created_at: user.created_at,
    },
  });
};

// ── POST /api/auth/login ──────────────────────────────────────────────────────
exports.login = async (req, res) => {
  const { email, password } = req.body;

  const { accessToken, refreshToken, user } = await AuthService.login(
    { email, password },
    requestCtx(req)
  );

  // Refresh token returned in HttpOnly cookie AND body.
  // Cookie: preferred for browser clients (XSS protection).
  // Body:   for mobile / API clients that cannot use cookies.
  res.cookie('refreshToken', refreshToken, {
    httpOnly:  true,
    secure:    process.env.NODE_ENV === 'production',
    sameSite:  'strict',
    maxAge:    7 * 24 * 60 * 60 * 1000,   // 7 days in ms
    path:      '/api/auth/refresh',        // only sent on this path
  });

  res.status(200).json({
    message:      'Login successful',
    accessToken,
    refreshToken,                          // also in body for API clients
    tokenType:    'Bearer',
    expiresIn:    process.env.JWT_EXPIRES_IN || '15m',
    user: {
      id:          user.id,
      name:        user.name,
      email:       user.email,
      role:        user.role,
      permissions: user.permissions ?? [],
    },
  });
};

// ── POST /api/auth/refresh ────────────────────────────────────────────────────
exports.refresh = async (req, res) => {
  // Accept from body (API clients) or cookie (browser clients)
  const incoming = req.body.refreshToken || req.cookies?.refreshToken;

  const { accessToken, refreshToken } = await AuthService.refreshTokens(
    incoming,
    requestCtx(req)
  );

  // Rotate the cookie
  res.cookie('refreshToken', refreshToken, {
    httpOnly:  true,
    secure:    process.env.NODE_ENV === 'production',
    sameSite:  'strict',
    maxAge:    7 * 24 * 60 * 60 * 1000,
    path:      '/api/auth/refresh',
  });

  res.status(200).json({
    message:    'Tokens refreshed',
    accessToken,
    refreshToken,
    tokenType:  'Bearer',
    expiresIn:  process.env.JWT_EXPIRES_IN || '15m',
  });
};

// ── POST /api/auth/logout ─────────────────────────────────────────────────────
exports.logout = async (req, res) => {
  const incoming = req.body.refreshToken || req.cookies?.refreshToken;

  await AuthService.logout(incoming, req.user.sub, requestCtx(req));

  // Clear the cookie
  res.clearCookie('refreshToken', { path: '/api/auth/refresh' });

  res.status(200).json({ message: 'Logged out successfully' });
};

// ── GET /api/auth/profile ─────────────────────────────────────────────────────
exports.profile = async (req, res) => {
  const profile = await AuthService.getProfile(req.user.sub);

  res.status(200).json({
    user: {
      id:               profile.id,
      name:             profile.name,
      email:            profile.email,
      role:             profile.role,
      role_description: profile.role_description,
      permissions:      profile.permissions ?? [],
      is_active:        profile.is_active,
      last_login_at:    profile.last_login_at,
      last_login_ip:    profile.last_login_ip,
      created_at:       profile.created_at,
    },
  });
};

// ── PUT /api/auth/password ────────────────────────────────────────────────────
exports.changePassword = async (req, res) => {
  const { currentPassword, newPassword } = req.body;

  await AuthService.changePassword(
    req.user.sub,
    { currentPassword, newPassword },
    requestCtx(req)
  );

  // Clear cookie — user must re-login with new password
  res.clearCookie('refreshToken', { path: '/api/auth/refresh' });

  res.status(200).json({
    message: 'Password changed. Please log in again with your new password.',
  });
};
