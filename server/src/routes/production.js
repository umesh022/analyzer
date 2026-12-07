'use strict';
/**
 * routes/production.js
 *
 * RBAC matrix:
 * ┌────────────────────────────────────┬──────────┬──────────┬───────┐
 * │ Endpoint                           │ Operator │ Manager  │ Owner │
 * ├────────────────────────────────────┼──────────┼──────────┼───────┤
 * │ GET  /batches                      │  read ✓  │  read ✓  │   ✓   │
 * │ GET  /batches/:id                  │  read ✓  │  read ✓  │   ✓   │
 * │ POST /batches         (create)     │  write ✓ │  write ✓ │   ✓   │
 * │ POST /batches/:id/start            │  write ✓ │  write ✓ │   ✓   │
 * │ POST /batches/:id/complete         │  write ✓ │  write ✓ │   ✓   │
 * │ POST /batches/:id/cancel           │    ✗     │  write ✓ │   ✓   │
 * └────────────────────────────────────┴──────────┴──────────┴───────┘
 *
 * "Operator" = any role with 'production:write' permission.
 * Cancel is manager+ because it undoes committed inventory reservations.
 *
 * Route order: specific paths (/batches/batch-number, etc.) declared before
 * parameterised ones (:id) to avoid accidental param matching.
 */

const router = require('express').Router();
const ctrl   = require('../controllers/productionController');
const v      = require('../validators/productionValidator');
const {
  authenticate,
  requireManager,
  requirePermission,
} = require('../middleware/auth');

// All production routes require authentication
router.use(authenticate);

// ── List + Detail (production:read implied by production:write) ───────────────
router.get(
  '/batches',
  requirePermission('production:read'),
  v.listBatches, v.handle,
  ctrl.listBatches,
);

router.get(
  '/batches/:id',
  requirePermission('production:read'),
  v.batchIdParam, v.handle,
  ctrl.getBatch,
);

// ── Create (production:write — operator, manager, owner) ─────────────────────
router.post(
  '/batches',
  requirePermission('production:write'),
  v.createBatch, v.handle,
  ctrl.createBatch,
);

// ── Lifecycle transitions ──────────────────────────────────────────────────────

// Start: operator can start a batch they created
router.post(
  '/batches/:id/start',
  requirePermission('production:write'),
  v.startBatch, v.handle,
  ctrl.startBatch,
);

// Complete: operator can complete
router.post(
  '/batches/:id/complete',
  requirePermission('production:write'),
  v.completeBatch, v.handle,
  ctrl.completeBatch,
);

// Cancel: manager+ only (reverses inventory reservations)
router.post(
  '/batches/:id/cancel',
  requireManager,
  v.cancelBatch, v.handle,
  ctrl.cancelBatch,
);

module.exports = router;
