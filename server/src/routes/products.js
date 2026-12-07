'use strict';
/**
 * routes/products.js
 *
 * RBAC matrix:
 *   GET    list / get  → any authenticated user (cashier, manager, owner)
 *   POST   create      → owner | manager
 *   PUT    update      → owner | manager
 *   DELETE soft-delete → owner only
 */

const router = require('express').Router();
const ctrl   = require('../controllers/productController');
const v      = require('../validators/productValidator');
const {
  authenticate,
  requireOwner,
  requireManager,
  requirePermission,
} = require('../middleware/auth');

// All product routes require a valid JWT
router.use(authenticate);

// ── Read — any authenticated user with products:read or products:write ────────
router.get('/',
  requirePermission('products:read'),
  v.productListQuery, v.handle,
  ctrl.list,
);

router.get('/:id',
  requirePermission('products:read'),
  v.idParam, v.handle,
  ctrl.get,
);

// ── Write — owner or manager (products:write permission) ──────────────────────
router.post('/',
  requireManager,
  v.createProduct, v.handle,
  ctrl.create,
);

router.put('/:id',
  requireManager,
  v.updateProduct, v.handle,
  ctrl.update,
);

// ── Delete (soft) — owner only ────────────────────────────────────────────────
router.delete('/:id',
  requireOwner,
  v.idParam, v.handle,
  ctrl.remove,
);

module.exports = router;
