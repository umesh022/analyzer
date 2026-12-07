'use strict';
/**
 * routes/auth.js
 *
 * POST /api/auth/register   — create account (open in dev, owner-only in prod)
 * POST /api/auth/login      — issue token pair
 * POST /api/auth/refresh    — rotate refresh token, issue new access token
 * POST /api/auth/logout     — revoke refresh token (requires access token)
 * GET  /api/auth/profile    — current user + permissions
 * PUT  /api/auth/password   — change password (revokes all refresh tokens)
 */

const router       = require('express').Router();
const ctrl         = require('../controllers/authController');
const validate     = require('../middleware/validate');
const { authenticate, requireOwner } = require('../middleware/auth');

// ── POST /register ────────────────────────────────────────────────────────────
// Development: open (anyone can register).
// Production:  gate behind requireOwner so only the factory owner creates accounts.
const registerGuard = process.env.NODE_ENV === 'production'
  ? [authenticate, requireOwner]
  : [];

router.post(
  '/register',
  ...registerGuard,
  validate.register,
  validate.handle,
  ctrl.register
);

// ── POST /login ───────────────────────────────────────────────────────────────
router.post(
  '/login',
  validate.login,
  validate.handle,
  ctrl.login
);

// ── POST /refresh ─────────────────────────────────────────────────────────────
// No authenticate middleware — the refresh token IS the credential here.
router.post(
  '/refresh',
  validate.refresh,
  validate.handle,
  ctrl.refresh
);

// ── POST /logout ──────────────────────────────────────────────────────────────
router.post(
  '/logout',
  authenticate,     // must hold a valid (or just-expired) access token
  ctrl.logout
);

// ── GET /profile ──────────────────────────────────────────────────────────────
router.get(
  '/profile',
  authenticate,
  ctrl.profile
);

// ── PUT /password ─────────────────────────────────────────────────────────────
router.put(
  '/password',
  authenticate,
  validate.changePassword,
  validate.handle,
  ctrl.changePassword
);

module.exports = router;
