'use strict';
/**
 * categoryController.js — thin HTTP layer for the Category module.
 * All logic is in CategoryService; this file only shapes HTTP responses.
 */

const CategoryService = require('../services/CategoryService');
const AuthService     = require('../services/AuthService');

function ctx(req) {
  return {
    ip:        req.ip,
    userAgent: req.headers['user-agent'] ?? null,
    userId:    req.user?.sub ?? null,
    role:      req.user?.role ?? null,
  };
}

// GET /api/categories
exports.list = async (req, res) => {
  const result = await CategoryService.list({
    page:   req.query.page,
    limit:  req.query.limit,
    sort:   req.query.sort,
    order:  req.query.order,
    search: req.query.search,
    status: req.query.status,
  });
  res.status(200).json(result);
};

// GET /api/categories/:id
exports.get = async (req, res) => {
  const category = await CategoryService.findById(parseInt(req.params.id, 10));
  res.status(200).json({ data: category });
};

// POST /api/categories
exports.create = async (req, res) => {
  const c = ctx(req);
  const category = await CategoryService.create(req.body, c.userId);

  await AuthService.audit('access_denied', {   // reuse audit — log catalogue event
    userId:   c.userId,
    email:    req.user?.email,
    ip:       c.ip,
    metadata: { action: 'category_create', category_id: category.id, name: category.name },
  }).catch(() => {});   // non-fatal

  res.status(201).json({
    message: 'Category created',
    data:    category,
  });
};

// PUT /api/categories/:id
exports.update = async (req, res) => {
  const c        = ctx(req);
  const category = await CategoryService.update(parseInt(req.params.id, 10), req.body);

  res.status(200).json({
    message: 'Category updated',
    data:    category,
  });
};

// DELETE /api/categories/:id  (soft delete — sets is_active = FALSE)
exports.remove = async (req, res) => {
  const result = await CategoryService.softDelete(parseInt(req.params.id, 10));

  res.status(200).json({
    message: 'Category deactivated',
    data:    result,
  });
};
