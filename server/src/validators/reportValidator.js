'use strict';
/**
 * reportValidator.js
 *
 * express-validator rule sets for the Reporting & Analytics module.
 * All report endpoints share the same date-range query parameters
 * plus endpoint-specific filters.
 */

const { query, validationResult } = require('express-validator');

// ── Shared result handler ─────────────────────────────────────────────────────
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

// ── Date range (shared by all reports) ───────────────────────────────────────
const dateRange = [
  query('from')
    .optional()
    .isISO8601().withMessage('from must be a valid date (YYYY-MM-DD)'),

  query('to')
    .optional()
    .isISO8601().withMessage('to must be a valid date (YYYY-MM-DD)')
    .custom((to, { req }) => {
      if (req.query.from && to < req.query.from) {
        throw new Error('"to" must be on or after "from"');
      }
      return true;
    }),
];

// ── Year / Month filters ──────────────────────────────────────────────────────
const yearMonth = [
  query('year')
    .optional()
    .isInt({ min: 2000, max: 2100 }).withMessage('year must be 2000–2100')
    .toInt(),

  query('month')
    .optional()
    .isInt({ min: 1, max: 12 }).withMessage('month must be 1–12')
    .toInt(),
];

// ── Pagination ────────────────────────────────────────────────────────────────
const pagination = [
  query('page')
    .optional()
    .isInt({ min: 1 }).withMessage('page must be ≥ 1')
    .toInt(),

  query('limit')
    .optional()
    .isInt({ min: 1, max: 200 }).withMessage('limit must be 1–200')
    .toInt(),
];

// ── Dashboard ─────────────────────────────────────────────────────────────────
const dashboard = [...dateRange];

// ── Sales reports ─────────────────────────────────────────────────────────────
const salesReport = [...dateRange, ...yearMonth, ...pagination];

// ── Inventory reports ─────────────────────────────────────────────────────────
const inventoryReport = [
  ...pagination,
  query('category_id')
    .optional()
    .isInt({ min: 1 }).withMessage('category_id must be a positive integer')
    .toInt(),
  query('stock_status')
    .optional()
    .isIn(['all', 'healthy', 'low_stock', 'out_of_stock'])
    .withMessage('stock_status must be: all | healthy | low_stock | out_of_stock'),
];

// ── Production reports ────────────────────────────────────────────────────────
const productionReport = [
  ...dateRange,
  ...yearMonth,
  ...pagination,
  query('product_id')
    .optional()
    .isInt({ min: 1 }).withMessage('product_id must be a positive integer')
    .toInt(),
  query('status')
    .optional()
    .isIn(['pending', 'in_progress', 'completed', 'cancelled', 'all'])
    .withMessage('status must be: pending | in_progress | completed | cancelled | all'),
];

// ── Top products ──────────────────────────────────────────────────────────────
const topProducts = [
  ...dateRange,
  ...yearMonth,
  query('limit')
    .optional()
    .isInt({ min: 1, max: 50 }).withMessage('limit must be 1–50')
    .toInt(),
  query('category_id')
    .optional()
    .isInt({ min: 1 }).withMessage('category_id must be a positive integer')
    .toInt(),
];

// ── Profit & Loss ─────────────────────────────────────────────────────────────
const profitLoss = [...dateRange, ...yearMonth];

module.exports = {
  handle,
  dashboard,
  salesReport,
  inventoryReport,
  productionReport,
  topProducts,
  profitLoss,
};
