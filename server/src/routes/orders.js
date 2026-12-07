'use strict';
/**
 * routes/orders.js
 *
 * RBAC matrix:
 * ┌───────────────────────────────┬──────────┬──────────┬──────────┬───────┐
 * │ Endpoint                      │ Cashier  │ Manager  │ Accountant│ Owner │
 * ├───────────────────────────────┼──────────┼──────────┼──────────┼───────┤
 * │ GET  /orders                  │  read ✓  │  read ✓  │  read ✓  │   ✓   │
 * │ GET  /orders/:id              │  read ✓  │  read ✓  │  read ✓  │   ✓   │
 * │ POST /orders (create)         │ write ✓  │ write ✓  │    ✗     │   ✓   │
 * │ PUT  /orders/:id (update)     │ write ✓  │ write ✓  │    ✗     │   ✓   │
 * │ PATCH /orders/:id/status      │ write ✓  │ write ✓  │    ✗     │   ✓   │
 * │ POST /orders/:id/cancel       │ write ✓  │ write ✓  │    ✗     │   ✓   │
 * └───────────────────────────────┴──────────┴──────────┴──────────┴───────┘
 *
 * "Cashier" = any role with orders:write permission.
 * Accountant has orders:read only (set in migration_orders.sql).
 *
 * IMPORTANT route order:
 *   /orders/:id/status and /orders/:id/cancel are LITERAL sub-paths
 *   and must be declared before /:id to avoid Express matching
 *   "status" and "cancel" as id params.
 */

const router = require('express').Router();
const ctrl   = require('../controllers/orderController');
const v      = require('../validators/orderValidator');
const {
  authenticate,
  requirePermission,
} = require('../middleware/auth');

// All order routes require authentication
router.use(authenticate);

// ── Read (orders:read — cashier, manager, accountant, owner) ──────────────────
router.get(
  '/',
  requirePermission('orders:read'),
  v.listOrders, v.handle,
  ctrl.list,
);

// ── Literal sub-paths BEFORE /:id ─────────────────────────────────────────────

// PATCH status transition
router.patch(
  '/:id/status',
  requirePermission('orders:write'),
  v.updateStatus, v.handle,
  ctrl.updateStatus,
);

// POST cancel
router.post(
  '/:id/cancel',
  requirePermission('orders:write'),
  v.cancelOrder, v.handle,
  ctrl.cancelOrder,
);

// ── Parameterised routes ──────────────────────────────────────────────────────
router.get(
  '/:id',
  requirePermission('orders:read'),
  v.orderIdParam, v.handle,
  ctrl.getById,
);

// Create
router.post(
  '/',
  requirePermission('orders:write'),
  v.createOrder, v.handle,
  ctrl.createOrder,
);

// Update (draft only)
router.put(
  '/:id',
  requirePermission('orders:write'),
  v.updateOrder, v.handle,
  ctrl.updateOrder,
);

module.exports = router;
