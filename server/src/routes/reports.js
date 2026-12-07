'use strict';
/**
 * routes/reports.js
 *
 * RBAC: ALL report endpoints require authentication + reports:read.
 * This covers cashier, manager, accountant, and owner
 * (all receive reports:read in migration_orders.sql).
 *
 * Route registration order:
 *   Specific paths (/sales/daily, /inventory/value, etc.) must be declared
 *   before any would-be parameterised routes to avoid accidental matching.
 */

const router = require('express').Router();
const ctrl   = require('../controllers/reportController');
const v      = require('../validators/reportValidator');
const { authenticate, requirePermission } = require('../middleware/auth');

// Every report requires authentication + reports:read
router.use(authenticate);
router.use(requirePermission('reports:read'));

// ── Dashboard ─────────────────────────────────────────────────────────────────
router.get('/dashboard',
  v.dashboard, v.handle,
  ctrl.dashboard,
);

// ── Sales ─────────────────────────────────────────────────────────────────────
router.get('/sales/daily',
  v.salesReport, v.handle,
  ctrl.salesDaily,
);

router.get('/sales/weekly',
  v.salesReport, v.handle,
  ctrl.salesWeekly,
);

router.get('/sales/monthly',
  v.salesReport, v.handle,
  ctrl.salesMonthly,
);

// ── Inventory ─────────────────────────────────────────────────────────────────
router.get('/inventory/value',
  v.inventoryReport, v.handle,
  ctrl.inventoryValue,
);

router.get('/inventory/low-stock',
  v.inventoryReport, v.handle,
  ctrl.inventoryLowStock,
);

// ── Production ────────────────────────────────────────────────────────────────
router.get('/production/summary',
  v.productionReport, v.handle,
  ctrl.productionSummary,
);

router.get('/production/efficiency',
  v.productionReport, v.handle,
  ctrl.productionEfficiency,
);

// ── Products ──────────────────────────────────────────────────────────────────
router.get('/products/top-selling',
  v.topProducts, v.handle,
  ctrl.topProducts,
);

// ── Finance ───────────────────────────────────────────────────────────────────
router.get('/finance/profit-loss',
  v.profitLoss, v.handle,
  ctrl.profitLoss,
);

module.exports = router;
