'use strict';
/**
 * productionValidator.js
 *
 * express-validator rule sets for the Production Batch module.
 *
 * Usage:
 *   const v = require('../validators/productionValidator');
 *   router.post('/', v.createBatch, v.handle, ctrl.createBatch);
 */

const { body, query, param, validationResult } = require('express-validator');

// ── Shared result handler (consistent with other validators) ──────────────────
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

// ── :id route param ───────────────────────────────────────────────────────────
const batchIdParam = [
  param('id')
    .isInt({ min: 1 }).withMessage('Batch id must be a positive integer')
    .toInt(),
];

// ── GET /batches — list query params ─────────────────────────────────────────
const listBatches = [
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
      'id', 'batch_number', 'production_date', 'quantity_planned',
      'quantity_actual', 'total_cost', 'yield_pct', 'created_at',
    ])
    .withMessage('Invalid sort field'),
  query('order')
    .optional()
    .isIn(['asc', 'desc', 'ASC', 'DESC'])
    .withMessage('order must be asc or desc')
    .customSanitizer(v => v.toUpperCase()),
  query('status')
    .optional()
    .isIn(['pending', 'in_progress', 'completed', 'cancelled', 'all'])
    .withMessage('status must be: pending | in_progress | completed | cancelled | all'),
  query('product_id')
    .optional()
    .isInt({ min: 1 }).withMessage('product_id must be a positive integer')
    .toInt(),
  query('from')
    .optional()
    .isISO8601().withMessage('from must be a valid ISO 8601 date'),
  query('to')
    .optional()
    .isISO8601().withMessage('to must be a valid ISO 8601 date'),
];

// ── POST /batches — create a new batch ───────────────────────────────────────
const createBatch = [
  body('product_id')
    .notEmpty().withMessage('product_id is required')
    .isInt({ min: 1 }).withMessage('product_id must be a positive integer')
    .toInt(),

  body('quantity_planned')
    .notEmpty().withMessage('quantity_planned is required')
    .isFloat({ min: 0.01 }).withMessage('quantity_planned must be > 0')
    .toFloat(),

  body('production_date')
    .optional()
    .isISO8601().withMessage('production_date must be a valid ISO 8601 date (YYYY-MM-DD)'),

  body('labour_cost')
    .optional()
    .isFloat({ min: 0 }).withMessage('labour_cost must be ≥ 0')
    .toFloat(),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 1000 }).withMessage('notes max 1000 characters'),
];

// ── POST /batches/:id/start ───────────────────────────────────────────────────
// No body required — all data comes from the batch + recipe in DB.
// Optional override for labour cost at start time.
const startBatch = [
  ...batchIdParam,
  body('labour_cost')
    .optional()
    .isFloat({ min: 0 }).withMessage('labour_cost must be ≥ 0')
    .toFloat(),
  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }).withMessage('notes max 500 characters'),
];

// ── POST /batches/:id/complete ────────────────────────────────────────────────
const completeBatch = [
  ...batchIdParam,

  body('quantity_actual')
    .notEmpty().withMessage('quantity_actual is required')
    .isFloat({ min: 0 }).withMessage('quantity_actual must be ≥ 0')
    .toFloat(),

  body('wastage_qty')
    .optional()
    .isFloat({ min: 0 }).withMessage('wastage_qty must be ≥ 0')
    .toFloat(),

  body('notes')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 1000 }).withMessage('notes max 1000 characters'),

  // Cross-field: actual + wastage must not exceed planned * 1.1 (10% tolerance)
  body('quantity_actual').custom(async (actual, { req }) => {
    const wastage = parseFloat(req.body.wastage_qty) || 0;
    const planned = parseFloat(req.body._planned_qty) || Infinity;
    if (parseFloat(actual) + wastage > planned * 1.1) {
      throw new Error('quantity_actual + wastage_qty cannot exceed 110% of quantity_planned');
    }
    return true;
  }),
];

// ── POST /batches/:id/cancel ──────────────────────────────────────────────────
const cancelBatch = [
  ...batchIdParam,
  body('reason')
    .notEmpty().withMessage('reason is required')
    .trim()
    .isLength({ min: 5, max: 500 }).withMessage('reason must be 5–500 characters'),
];

module.exports = {
  handle,
  batchIdParam,
  listBatches,
  createBatch,
  startBatch,
  completeBatch,
  cancelBatch,
};
