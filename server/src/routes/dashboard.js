'use strict';
/**
 * routes/dashboard.js
 *
 * RBAC: ALL dashboard endpoints require authentication.
 *
 * New frontend-optimised endpoints require reports:read.
 * Legacy endpoints keep their original middleware (authenticate only).
 *
 * Route registration order:
 *   Specific paths (/overview, /charts/*, /activities, /alerts, /cache/*)
 *   must be declared before any parameterised routes.
 */

const router = require('express').Router();
const ctrl   = require('../controllers/dashboardController');
const {
  authenticate,
  requirePermission,
  requireOwner,
} = require('../middleware/auth');

// All routes require a valid JWT
router.use(authenticate);

// ══════════════════════════════════════════════════════════════
// NEW — Frontend-optimised Dashboard API
// ══════════════════════════════════════════════════════════════

// KPI overview card data
router.get('/overview',
  requirePermission('reports:read'),
  ctrl.overview,
);

// Chart data (Chart.js ready)
router.get('/charts/sales',
  requirePermission('reports:read'),
  ctrl.chartSales,
);

router.get('/charts/production',
  requirePermission('reports:read'),
  ctrl.chartProduction,
);

router.get('/charts/inventory',
  requirePermission('reports:read'),
  ctrl.chartInventory,
);

router.get('/charts/profit',
  requirePermission('reports:read'),
  ctrl.chartProfit,
);

// Activity feed (paginated)
router.get('/activities',
  requirePermission('reports:read'),
  ctrl.activities,
);

// Alerts (low stock, failures, unconfirmed orders, high wastage)
router.get('/alerts',
  requirePermission('reports:read'),
  ctrl.alerts,
);

// Cache invalidation — owner only
router.post('/cache/invalidate',
  requireOwner,
  ctrl.invalidateCache,
);

// ══════════════════════════════════════════════════════════════
// LEGACY — kept for backward compatibility
// ══════════════════════════════════════════════════════════════

router.get('/summary',              ctrl.getSummary);
router.get('/monthly/:year',        ctrl.getMonthlySummary);
router.get('/product-margins',      ctrl.getProductMargins);
router.get('/inventory-alerts',     ctrl.getInventoryAlerts);
router.get('/labour-cost',          ctrl.getLabourCost);

module.exports = router;
