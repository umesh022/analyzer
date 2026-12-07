'use strict';
/**
 * orderValidator.js
 *
 * express-validator rule sets for the Order Management module.
 * Follows the same patterns as inventoryValidator.js / productionValidator.js.
 */

const { body, query, param, validationResult } = require('express-validator');

// ── Shared: uniform validation error response ─────────────────────────────────
function handle(req, res, next) {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(422).json({
      success: false,
      message: 'Validation failed',
      code:    'VALIDATION_ERROR',
      errors:  errors.array().map(e => ({ field: e.path, message: e.msg })),
    });
  }
  next();
}

// ── Shared: :id param ─────────────────────────────────────────────────────────
const orderIdParam = [
  param('id')
    .isInt({ min: 1 }).withMessage('Order id must be a positive integer')
    .toInt(),
];

// ── Valid status values (task-specified + legacy for compat) ──────────────────
const VALID_STATUSES = [
  'draft', 'pending',
  'confirmed',
  'preparing', 'in_production',
  'ready',
  'dispatched',
  'delivered',
  'cancelled',
  'returned',
];

// Valid transitions from each status (enforced again in service, validated here)
const CANCELLABLE_FROM = ['draft', 'pending', 'confirmed', 'preparing', 'in_production', 'ready'];

// ── GET /orders — list / search / filter query params ─────────────────────────
const listOrders = [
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
    .isIn(['created_at', 'order_number', 'total_amount', 'order_date', 'customer_name'])
    .withMessage('sort must be: created_at | order_number | total_amount | order_date | customer_name'),

  query('order')
    .optional()
    .isIn(['asc', 'desc', 'ASC', 'DESC'])
    .withMessage('order must be asc or desc')
    .customSanitizer(v => v.toUpperCase()),

  query('status')
    .optional()
    .isIn([...VALID_STATUSES, 'all'])
    .withMessage(`status must be one of: ${VALID_STATUSES.join(' | ')} | all`),

  query('payment_status')
    .optional()
    .isIn(['unpaid', 'partial', 'paid', 'refunded', 'all'])
    .withMessage('payment_status must be: unpaid | partial | paid | refunded | all'),

  query('search')
    .optional()
    .trim()
    .isLength({ max: 150 }).withMessage('search too long (max 150 chars)'),

  query('customer')
    .optional()
    .trim()
    .isLength({ max: 150 }).withMessage('customer search too long'),

  query('from')
    .optional()
    .isISO8601().withMessage('from must be a valid date (YYYY-MM-DD)'),

  query('to')
    .optional()
    .isISO8601().withMessage('to must be a valid date (YYYY-MM-DD)'),
];

// ── POST /orders — create order ───────────────────────────────────────────────
const createOrder = [
  // Customer
  body('customer_name')
    .trim()
    .notEmpty().withMessage('customer_name is required')
    .isLength({ max: 150 }).withMessage('customer_name max 150 characters'),

  body('customer_phone')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 30 }).withMessage('customer_phone max 30 characters'),

  body('customer_email')
    .optional({ nullable: true })
    .trim()
    .isEmail().withMessage('customer_email must be a valid email'),

  body('customer_address')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }).withMessage('customer_address max 500 characters'),

  body('delivery_date')
    .optional({ nullable: true })
    .isISO8601().withMessage('delivery_date must be YYYY-MM-DD'),

  // Items array
  body('items')
    .isArray({ min: 1 }).withMessage('items must be a non-empty array'),

  body('items.*.product_id')
    .isInt({ min: 1 }).withMessage('Each item must have a valid product_id')
    .toInt(),

  body('items.*.quantity')
    .isFloat({ min: 0.001 }).withMessage('Each item quantity must be > 0')
    .toFloat(),

  // Pricing INTENTIONALLY not accepted from client —
  // unit_price is always fetched from DB in the service layer.

  body('items.*.notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 300 }).withMessage('Item notes max 300 characters'),

  // Financials (optional — defaults come from DB / config)
  body('discount_pct')
    .optional()
    .isFloat({ min: 0, max: 100 }).withMessage('discount_pct must be 0–100')
    .toFloat(),

  body('tax_pct')
    .optional()
    .isFloat({ min: 0 }).withMessage('tax_pct must be ≥ 0')
    .toFloat(),

  body('payment_method')
    .optional({ nullable: true })
    .trim()
    .isIn(['cash', 'upi', 'bank_transfer', 'credit', 'other'])
    .withMessage('payment_method must be: cash | upi | bank_transfer | credit | other'),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 1000 }).withMessage('notes max 1000 characters'),
];

// ── PUT /orders/:id — update order header (pre-confirmation only) ─────────────
const updateOrder = [
  ...orderIdParam,

  body('customer_name')
    .optional()
    .trim()
    .isLength({ min: 1, max: 150 }).withMessage('customer_name 1–150 characters'),

  body('customer_phone')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 30 }),

  body('customer_email')
    .optional({ nullable: true })
    .trim()
    .isEmail().withMessage('customer_email must be valid'),

  body('customer_address')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }),

  body('delivery_date')
    .optional({ nullable: true })
    .isISO8601().withMessage('delivery_date must be YYYY-MM-DD'),

  body('discount_pct')
    .optional()
    .isFloat({ min: 0, max: 100 }).withMessage('discount_pct must be 0–100')
    .toFloat(),

  body('tax_pct')
    .optional()
    .isFloat({ min: 0 }).withMessage('tax_pct must be ≥ 0')
    .toFloat(),

  body('payment_method')
    .optional({ nullable: true })
    .trim()
    .isIn(['cash', 'upi', 'bank_transfer', 'credit', 'other'])
    .withMessage('Invalid payment_method'),

  body('payment_status')
    .optional()
    .isIn(['unpaid', 'partial', 'paid', 'refunded'])
    .withMessage('payment_status must be: unpaid | partial | paid | refunded'),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 1000 }),
];

// ── PATCH /orders/:id/status — explicit status transition ─────────────────────
const updateStatus = [
  ...orderIdParam,

  body('status')
    .notEmpty().withMessage('status is required')
    .isIn(VALID_STATUSES)
    .withMessage(`status must be one of: ${VALID_STATUSES.join(' | ')}`),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }),
];

// ── POST /orders/:id/cancel ───────────────────────────────────────────────────
const cancelOrder = [
  ...orderIdParam,

  body('reason')
    .notEmpty().withMessage('reason is required')
    .trim()
    .isLength({ min: 5, max: 500 }).withMessage('reason must be 5–500 characters'),
];

module.exports = {
  handle,
  orderIdParam,
  listOrders,
  createOrder,
  updateOrder,
  updateStatus,
  cancelOrder,
  VALID_STATUSES,
  CANCELLABLE_FROM,
};
