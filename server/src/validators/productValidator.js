'use strict';
/**
 * productValidator.js
 *
 * express-validator rule sets for the Product and Category endpoints.
 * Import individual rule arrays into routes:
 *
 *   const v = require('../validators/productValidator');
 *   router.post('/', v.createProduct, v.handle, ctrl.create);
 */

const { body, query, param, validationResult } = require('express-validator');

// ── Shared result handler ─────────────────────────────────────────────────────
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

// ── Shared param rules ────────────────────────────────────────────────────────
const idParam = [
  param('id')
    .isInt({ min: 1 })
    .withMessage('ID must be a positive integer')
    .toInt(),
];

// ── Shared list / pagination query rules ─────────────────────────────────────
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
    .isIn(['id', 'name', 'selling_price', 'target_margin', 'created_at', 'updated_at'])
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
  query('status')
    .optional()
    .isIn(['active', 'inactive', 'all'])
    .withMessage('status must be active | inactive | all'),
];

// ── Product-specific list query ───────────────────────────────────────────────
const productListQuery = [
  ...listQuery,
  query('category_id')
    .optional()
    .isInt({ min: 1 }).withMessage('category_id must be a positive integer')
    .toInt(),
  query('min_price')
    .optional()
    .isFloat({ min: 0 }).withMessage('min_price must be ≥ 0')
    .toFloat(),
  query('max_price')
    .optional()
    .isFloat({ min: 0 }).withMessage('max_price must be ≥ 0')
    .toFloat(),
];

// ── Product body rules ────────────────────────────────────────────────────────
const createProduct = [
  body('name')
    .trim()
    .notEmpty().withMessage('name is required')
    .isLength({ min: 1, max: 100 }).withMessage('name must be 1–100 characters'),

  body('description')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 1000 }).withMessage('description max 1000 characters'),

  body('selling_price')
    .notEmpty().withMessage('selling_price is required')
    .isFloat({ min: 0 }).withMessage('selling_price must be ≥ 0')
    .toFloat(),

  body('unit')
    .optional()
    .trim()
    .isIn(['piece', 'dozen', 'kg', 'gram', 'litre', 'ml', 'packet', 'box'])
    .withMessage('unit must be one of: piece, dozen, kg, gram, litre, ml, packet, box'),

  body('target_margin')
    .optional()
    .isFloat({ min: 0, max: 100 }).withMessage('target_margin must be 0–100')
    .toFloat(),

  body('category_id')
    .optional({ nullable: true })
    .isInt({ min: 1 }).withMessage('category_id must be a positive integer')
    .toInt(),
];

const updateProduct = [
  ...idParam,

  body('name')
    .optional()
    .trim()
    .isLength({ min: 1, max: 100 }).withMessage('name must be 1–100 characters'),

  body('description')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 1000 }).withMessage('description max 1000 characters'),

  body('selling_price')
    .optional()
    .isFloat({ min: 0 }).withMessage('selling_price must be ≥ 0')
    .toFloat(),

  body('unit')
    .optional()
    .trim()
    .isIn(['piece', 'dozen', 'kg', 'gram', 'litre', 'ml', 'packet', 'box'])
    .withMessage('unit must be one of: piece, dozen, kg, gram, litre, ml, packet, box'),

  body('target_margin')
    .optional()
    .isFloat({ min: 0, max: 100 }).withMessage('target_margin must be 0–100')
    .toFloat(),

  body('category_id')
    .optional({ nullable: true })
    .isInt({ min: 1 }).withMessage('category_id must be a positive integer')
    .toInt(),

  body('is_active')
    .optional()
    .isBoolean().withMessage('is_active must be true or false')
    .toBoolean(),
];

// ── Category body rules ───────────────────────────────────────────────────────
const createCategory = [
  body('name')
    .trim()
    .notEmpty().withMessage('name is required')
    .isLength({ min: 1, max: 100 }).withMessage('name must be 1–100 characters'),

  body('slug')
    .optional()
    .trim()
    .isLength({ min: 1, max: 120 }).withMessage('slug must be 1–120 characters')
    .matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .withMessage('slug must be lowercase letters, numbers and hyphens only'),

  body('description')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }).withMessage('description max 500 characters'),

  body('parent_id')
    .optional({ nullable: true })
    .isInt({ min: 1 }).withMessage('parent_id must be a positive integer')
    .toInt(),

  body('sort_order')
    .optional()
    .isInt({ min: 0 }).withMessage('sort_order must be ≥ 0')
    .toInt(),
];

const updateCategory = [
  ...idParam,

  body('name')
    .optional()
    .trim()
    .isLength({ min: 1, max: 100 }).withMessage('name must be 1–100 characters'),

  body('slug')
    .optional()
    .trim()
    .isLength({ min: 1, max: 120 }).withMessage('slug must be 1–120 characters')
    .matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
    .withMessage('slug must be lowercase letters, numbers and hyphens only'),

  body('description')
    .optional({ nullable: true })
    .trim()
    .isLength({ max: 500 }).withMessage('description max 500 characters'),

  body('parent_id')
    .optional({ nullable: true })
    .isInt({ min: 1 }).withMessage('parent_id must be a positive integer')
    .toInt(),

  body('sort_order')
    .optional()
    .isInt({ min: 0 }).withMessage('sort_order must be ≥ 0')
    .toInt(),

  body('is_active')
    .optional()
    .isBoolean().withMessage('is_active must be true or false')
    .toBoolean(),
];

module.exports = {
  handle,
  idParam,
  listQuery,
  productListQuery,
  createProduct,
  updateProduct,
  createCategory,
  updateCategory,
};
