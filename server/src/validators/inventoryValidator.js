'use strict';
/**
 * inventoryValidator.js
 *
 * express-validator rule sets for all Inventory endpoints.
 *
 * Usage in routes:
 *   const v = require('../validators/inventoryValidator');
 *   router.post('/in', v.stockIn, v.handle, ctrl.stockIn);
 */

const { body, query, param, validationResult } = require('express-validator');

// ── Result handler ────────────────────────────────────────────────────────────
function handle(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({
      error:  'Validation failed',
      code:   'VALIDATION_ERROR',
      errors: errors.array().map(e => ({ field: e.path, message: e.msg })),
    });
  }
  next();
}

// ── Shared: productId route param ─────────────────────────────────────────────
const productIdParam = [
  param('productId')
    .isInt({ min: 1 }).withMessage('productId must be a positive integer')
    .toInt(),
];

// ── Shared: pagination + filter query params ──────────────────────────────────
const listQuery = [
  query('page')
    .optional()
    .isInt({ min: 1 }).withMessage('page must be ≥ 1')
    .toInt(),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 200 }).withMessage('limit must be 1–200')
    .toInt(),
  query('sort')
    .optional()
    .isIn([
      'product_name', 'quantity_available', 'reorder_level',
      'stock_value', 'updated_at',
    ])
    .withMessage('Invalid sort field'),
  query('order')
    .optional()
    .isIn(['asc', 'desc', 'ASC', 'DESC'])
    .withMessage('order must be asc or desc')
    .customSanitizer(v => v.toUpperCase()),
  query('search')
    .optional()
    .trim()
    .isLength({ max: 100 }).withMessage('search too long'),
  query('category_id')
    .optional()
    .isInt({ min: 1 }).withMessage('category_id must be a positive integer')
    .toInt(),
  query('stock_status')
    .optional()
    .isIn(['all', 'healthy', 'low_stock', 'out_of_stock', 'near_capacity'])
    .withMessage('stock_status must be: all | healthy | low_stock | out_of_stock | near_capacity'),
];

// ── Ledger query params ───────────────────────────────────────────────────────
const ledgerQuery = [
  query('page')
    .optional()
    .isInt({ min: 1 }).withMessage('page must be ≥ 1')
    .toInt(),
  query('limit')
    .optional()
    .isInt({ min: 1, max: 200 }).withMessage('limit must be 1–200')
    .toInt(),
  query('product_id')
    .optional()
    .isInt({ min: 1 }).withMessage('product_id must be a positive integer')
    .toInt(),
  query('movement_type')
    .optional()
    .isIn([
      'production', 'sale', 'order_dispatch',
      'return_in', 'adjustment', 'wastage',
    ])
    .withMessage('Invalid movement_type'),
  query('from')
    .optional()
    .isISO8601().withMessage('from must be a valid ISO 8601 date')
    .toDate(),
  query('to')
    .optional()
    .isISO8601().withMessage('to must be a valid ISO 8601 date')
    .toDate(),
];

// ── POST /inventory/in — Stock In ─────────────────────────────────────────────
const stockIn = [
  body('product_id')
    .notEmpty().withMessage('product_id is required')
    .isInt({ min: 1 }).withMessage('product_id must be a positive integer')
    .toInt(),

  body('quantity')
    .notEmpty().withMessage('quantity is required')
    .isFloat({ min: 0.001 }).withMessage('quantity must be > 0')
    .toFloat(),

  body('movement_type')
    .optional()
    .isIn(['production', 'return_in', 'adjustment'])
    .withMessage('movement_type for stock-in must be: production | return_in | adjustment'),

  body('reference_id')
    .optional({ nullable: true })
    .isInt({ min: 1 }).withMessage('reference_id must be a positive integer')
    .toInt(),

  body('reference_table')
    .optional({ nullable: true })
    .trim()
    .isIn(['production_batches', 'sales', 'orders', 'adjustments'])
    .withMessage('Invalid reference_table'),

  body('unit_cost')
    .optional()
    .isFloat({ min: 0 }).withMessage('unit_cost must be ≥ 0')
    .toFloat(),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }).withMessage('notes max 500 characters'),
];

// ── POST /inventory/out — Stock Out ──────────────────────────────────────────
const stockOut = [
  body('product_id')
    .notEmpty().withMessage('product_id is required')
    .isInt({ min: 1 }).withMessage('product_id must be a positive integer')
    .toInt(),

  body('quantity')
    .notEmpty().withMessage('quantity is required')
    .isFloat({ min: 0.001 }).withMessage('quantity must be > 0')
    .toFloat(),

  body('movement_type')
    .notEmpty().withMessage('movement_type is required')
    .isIn(['sale', 'order_dispatch', 'wastage', 'adjustment'])
    .withMessage('movement_type for stock-out must be: sale | order_dispatch | wastage | adjustment'),

  body('reference_id')
    .optional({ nullable: true })
    .isInt({ min: 1 }).withMessage('reference_id must be a positive integer')
    .toInt(),

  body('reference_table')
    .optional({ nullable: true })
    .trim()
    .isIn(['production_batches', 'sales', 'orders', 'adjustments'])
    .withMessage('Invalid reference_table'),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }).withMessage('notes max 500 characters'),
];

// ── POST /inventory/adjust — Manual Adjustment ───────────────────────────────
const adjust = [
  body('product_id')
    .notEmpty().withMessage('product_id is required')
    .isInt({ min: 1 }).withMessage('product_id must be a positive integer')
    .toInt(),

  body('new_quantity')
    .notEmpty().withMessage('new_quantity is required')
    .isFloat({ min: 0 }).withMessage('new_quantity must be ≥ 0')
    .toFloat(),

  body('reason')
    .notEmpty().withMessage('reason is required')
    .trim()
    .isLength({ min: 5, max: 500 })
    .withMessage('reason must be 5–500 characters'),

  body('reorder_level')
    .optional()
    .isFloat({ min: 0 }).withMessage('reorder_level must be ≥ 0')
    .toFloat(),

  body('max_capacity')
    .optional({ nullable: true })
    .isFloat({ min: 0 }).withMessage('max_capacity must be ≥ 0')
    .toFloat(),
];

module.exports = {
  handle,
  productIdParam,
  listQuery,
  ledgerQuery,
  stockIn,
  stockOut,
  adjust,
};
