'use strict';
/**
 * inventoryController.js
 *
 * Thin HTTP layer for the Inventory module.
 * All business logic and SQL live in InventoryService.
 *
 * Endpoints handled:
 *   GET  /api/inventory
 *   GET  /api/inventory/:productId
 *   POST /api/inventory/in
 *   POST /api/inventory/out
 *   POST /api/inventory/adjust
 *   GET  /api/inventory/ledger
 *   GET  /api/inventory/low-stock
 */

const InventoryService = require('../services/InventoryService');

// ── Helper: extract authenticated user id ────────────────────────────────────
function userId(req) {
  return req.user?.sub ?? null;
}

// ── GET /api/inventory ────────────────────────────────────────────────────────
exports.list = async (req, res) => {
  const result = await InventoryService.list({
    page:         req.query.page,
    limit:        req.query.limit,
    sort:         req.query.sort,
    order:        req.query.order,
    search:       req.query.search,
    category_id:  req.query.category_id,
    stock_status: req.query.stock_status,
  });

  res.status(200).json(result);
};

// ── GET /api/inventory/:productId ─────────────────────────────────────────────
exports.getByProductId = async (req, res) => {
  const record = await InventoryService.getByProductId(
    parseInt(req.params.productId, 10)
  );
  res.status(200).json({ data: record });
};

// ── POST /api/inventory/in ────────────────────────────────────────────────────
exports.stockIn = async (req, res) => {
  const result = await InventoryService.stockIn(req.body, userId(req));
  res.status(200).json({
    message: result.message,
    data:    result,
  });
};

// ── POST /api/inventory/out ───────────────────────────────────────────────────
exports.stockOut = async (req, res) => {
  const result = await InventoryService.stockOut(req.body, userId(req));

  // 207 Multi-Status when stock is now below reorder level (non-critical warning)
  const status = result.low_stock_alert ? 207 : 200;

  res.status(status).json({
    message:         result.message,
    data:            result,
    ...(result.low_stock_alert && {
      warning: `Stock for '${result.product_name}' is now at or below reorder level (${result.new_quantity}).`,
    }),
  });
};

// ── POST /api/inventory/adjust ────────────────────────────────────────────────
exports.adjust = async (req, res) => {
  const result = await InventoryService.adjust(req.body, userId(req));
  res.status(200).json({
    message: result.message,
    data:    result,
  });
};

// ── GET /api/inventory/ledger ────────────────────────────────────────────────
exports.getLedger = async (req, res) => {
  const result = await InventoryService.getLedger({
    page:          req.query.page,
    limit:         req.query.limit,
    sort:          req.query.sort,
    order:         req.query.order,
    product_id:    req.query.product_id,
    movement_type: req.query.movement_type,
    from:          req.query.from,
    to:            req.query.to,
  });
  res.status(200).json(result);
};

// ── GET /api/inventory/low-stock ──────────────────────────────────────────────
exports.getLowStock = async (req, res) => {
  const result = await InventoryService.getLowStock({
    page:        req.query.page,
    limit:       req.query.limit,
    category_id: req.query.category_id,
  });

  // 200 when all healthy, 207 when alerts exist
  const status = result.meta.total > 0 ? 207 : 200;
  res.status(status).json(result);
};
