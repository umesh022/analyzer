'use strict';
/**
 * routes/categories.js
 *
 * RBAC matrix:
 *   GET    list / get  → any authenticated user
 *   POST   create      → owner | manager
 *   PUT    update      → owner | manager
 *   DELETE softDelete  → owner only
 */

const router = require('express').Router();
const ctrl   = require('../controllers/categoryController');
const v      = require('../validators/productValidator');
const {
  authenticate,
  requireOwner,
  requireManager,
} = require('../middleware/auth');

// All routes require a valid JWT
router.use(authenticate);

// ── Read (all authenticated roles) ───────────────────────────────────────────
router.get('/',
  v.listQuery, v.handle,
  ctrl.list,
);

router.get('/:id',
  v.idParam, v.handle,
  ctrl.get,
);

// ── Write (owner or manager) ──────────────────────────────────────────────────
router.post('/',
  requireManager,
  v.createCategory, v.handle,
  ctrl.create,
);

router.put('/:id',
  requireManager,
  v.updateCategory, v.handle,
  ctrl.update,
);

// ── Delete (owner only) ───────────────────────────────────────────────────────
router.delete('/:id',
  requireOwner,
  v.idParam, v.handle,
  ctrl.remove,
);

module.exports = router;
