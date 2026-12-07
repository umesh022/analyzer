'use strict';
/**
 * productController.js — thin HTTP layer for the Product module.
 * Replaces the original minimal version.
 * All SQL logic lives in ProductService.
 */

const ProductService = require('../services/ProductService');

// GET /api/products
exports.list = async (req, res) => {
  const result = await ProductService.list({
    page:        req.query.page,
    limit:       req.query.limit,
    sort:        req.query.sort,
    order:       req.query.order,
    search:      req.query.search,
    status:      req.query.status,
    category_id: req.query.category_id,
    min_price:   req.query.min_price,
    max_price:   req.query.max_price,
  });
  res.status(200).json(result);
};

// GET /api/products/:id
exports.get = async (req, res) => {
  const product = await ProductService.findById(parseInt(req.params.id, 10));
  res.status(200).json({ data: product });
};

// POST /api/products
exports.create = async (req, res) => {
  const product = await ProductService.create(req.body, req.user?.sub);
  res.status(201).json({
    message: 'Product created',
    data:    product,
  });
};

// PUT /api/products/:id
exports.update = async (req, res) => {
  const product = await ProductService.update(parseInt(req.params.id, 10), req.body);
  res.status(200).json({
    message: 'Product updated',
    data:    product,
  });
};

// DELETE /api/products/:id  (soft delete)
exports.remove = async (req, res) => {
  const result = await ProductService.softDelete(parseInt(req.params.id, 10));
  res.status(200).json({
    message: 'Product deactivated',
    data:    result,
  });
};
