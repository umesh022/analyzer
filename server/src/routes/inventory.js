'use strict';
/**
 * routes/inventory.js
 *
 * RBAC matrix:
 * ┌─────────────────────────────┬──────────┬──────────┬───────┐
 * │ Endpoint                    │ Cashier  │ Manager  │ Owner │
 * ├─────────────────────────────┼──────────┼──────────┼───────┤
 * │ GET  /inventory             │  read ✓  │  read ✓  │   ✓   │
 * │ GET  /inventory/:productId  │  read ✓  │  read ✓  │   ✓   │
 * │ GET  /inventory/ledger      │  read ✓  │  read ✓  │   ✓   │
 * │ GET  /inventory/low-stock   │  read ✓  │  read ✓  │   ✓   │
 * │ POST /inventory/in          │    ✗     │  write ✓ │   ✓   │
 * │ POST /inventory/out         │    ✗     │  write ✓ │   ✓   │
 * │ POST /inventory/adjust      │    ✗     │    ✗     │   ✓   │
 * └─────────────────────────────┴──────────┴──────────┴───────┘
 *
 * Notes:
 *  - "Cashier" = any role with 'inventory:read' permission.
 *    Owners have 'products:write' which implies 'products:read';
 *    the PermissionCache.hasPermission() write→read rule covers this.
 *  - Adjust is owner-only: it overwrites absolute stock values
 *    and writes a stocktake timestamp — high-impact action.
 *
 * Route order matters:
 *  /inventory/ledger and /inventory/low-stock are literal paths
 *  and must be defined BEFORE /inventory/:productId to prevent
 *  Express matching "ledger" or "low-stock" as a productId param.
 */

const router = require('express').Router();
const ctrl   = require('../controllers/inventoryController');
const v      = require('../validators/inventoryValidator');
const {
  authenticate,
  requireOwner,
  requireManager,
  requirePermission,
} = require('../middleware/auth');

// All inventory routes require authentication
router.use(authenticate);

// ── Read endpoints (inventory:read or inventory:write implies read) ───────────
router.get(
  '/',
  requirePermission('inventory:read'),
  v.listQuery,   v.handle,
  ctrl.list,
);

// IMPORTANT: define literal sub-paths BEFORE /:productId
router.get(
  '/ledger',
  requirePermission('inventory:read'),
  v.ledgerQuery, v.handle,
  ctrl.getLedger,
);

router.get(
  '/low-stock',
  requirePermission('inventory:read'),
  ctrl.getLowStock,
);

router.get(
  '/:productId',
  requirePermission('inventory:read'),
  v.productIdParam, v.handle,
  ctrl.getByProductId,
);

// ── Write endpoints ───────────────────────────────────────────────────────────
router.post(
  '/in',
  requireManager,                 // owner | manager
  v.stockIn, v.handle,
  ctrl.stockIn,
);

router.post(
  '/out',
  requireManager,                 // owner | manager
  v.stockOut, v.handle,
  ctrl.stockOut,
);

// Adjust is owner-only — overwrites absolute stock value
router.post(
  '/adjust',
  requireOwner,
  v.adjust, v.handle,
  ctrl.adjust,
);

module.exports = router;
