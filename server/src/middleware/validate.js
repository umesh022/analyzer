'use strict';
/**
 * validate.js — express-validator schemas + generic validationResult handler.
 *
 * Usage:
 *   router.post('/register', validate.register, validate.handle, ctrl.register);
 */

const { body, validationResult } = require('express-validator');

// ── Password rules (keep in sync with AuthService.validatePasswordStrength) ───
const PASSWORD_RULES = body('password')
  .isLength({ min: 8, max: 72 })
  .withMessage('Password must be 8–72 characters')
  .matches(/[A-Z]/).withMessage('Password must contain an uppercase letter')
  .matches(/[a-z]/).withMessage('Password must contain a lowercase letter')
  .matches(/\d/).withMessage('Password must contain a number')
  .matches(/[@$!%*?&_\-#]/).withMessage('Password must contain a special character (@$!%*?&_-#)');

// ── Schema definitions ────────────────────────────────────────────────────────

const schemas = {

  register: [
    body('name')
      .trim()
      .notEmpty().withMessage('Name is required')
      .isLength({ max: 100 }).withMessage('Name too long (max 100)'),
    body('email')
      .trim()
      .normalizeEmail()
      .isEmail().withMessage('Valid email required'),
    PASSWORD_RULES,
    body('role')
      .optional()
      .isIn(['owner', 'manager', 'accountant', 'operator'])
      .withMessage('Invalid role'),
  ],

  login: [
    body('email')
      .trim()
      .normalizeEmail()
      .isEmail().withMessage('Valid email required'),
    body('password')
      .notEmpty().withMessage('Password required'),
  ],

  refresh: [
    body('refreshToken')
      .notEmpty().withMessage('refreshToken is required'),
  ],

  changePassword: [
    body('currentPassword')
      .notEmpty().withMessage('Current password required'),
    body('newPassword')
      .custom((val, { req }) => {
        if (val === req.body.currentPassword) {
          throw new Error('New password must differ from current password');
        }
        return true;
      }),
    PASSWORD_RULES.optional(false),   // reapply strength rules to newPassword
  ],

};

// ── Result handler: collect errors and return 422 ────────────────────────────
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

module.exports = { ...schemas, handle };
