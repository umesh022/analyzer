'use strict';
/**
 * productionController.js
 *
 * Thin HTTP layer for the Production Batch module.
 * All business logic and SQL live in ProductionService.
 *
 * Endpoints:
 *   POST /api/production/batches
 *   GET  /api/production/batches
 *   GET  /api/production/batches/:id
 *   POST /api/production/batches/:id/start
 *   POST /api/production/batches/:id/complete
 *   POST /api/production/batches/:id/cancel
 */

const ProductionService = require('../services/ProductionService');

function userId(req) { return req.user?.sub ?? null; }

// ── POST /api/production/batches ──────────────────────────────────────────────
exports.createBatch = async (req, res) => {
  const result = await ProductionService.createBatch(req.body, userId(req));

  // 207 Multi-Status when ingredient shortfalls detected (created but not startable)
  const status = result.shortfalls?.length > 0 ? 207 : 201;

  res.status(status).json({
    message: result.shortfalls?.length > 0
      ? `Batch created with ${result.shortfalls.length} ingredient shortfall(s). Resolve before starting.`
      : 'Production batch created successfully.',
    data: result.batch,
    recipe_preview:   result.recipe_preview,
    ...(result.shortfalls?.length > 0 && { shortfalls: result.shortfalls }),
  });
};

// ── GET /api/production/batches ───────────────────────────────────────────────
exports.listBatches = async (req, res) => {
  const result = await ProductionService.list({
    page:       req.query.page,
    limit:      req.query.limit,
    sort:       req.query.sort,
    order:      req.query.order,
    status:     req.query.status,
    product_id: req.query.product_id,
    from:       req.query.from,
    to:         req.query.to,
  });
  res.status(200).json(result);
};

// ── GET /api/production/batches/:id ──────────────────────────────────────────
exports.getBatch = async (req, res) => {
  const batch = await ProductionService.getById(parseInt(req.params.id, 10));
  res.status(200).json({ data: batch });
};

// ── POST /api/production/batches/:id/start ────────────────────────────────────
exports.startBatch = async (req, res) => {
  try {
    const result = await ProductionService.startBatch(
      parseInt(req.params.id, 10),
      req.body,
      userId(req)
    );
    res.status(200).json({
      message: result.message,
      data:    result.batch,
      ingredients_locked: result.ingredients_locked,
      cost_summary: {
        ingredient_cost: result.ingredient_cost,
        labour_cost:     result.labour_cost,
        total_cost:      result.total_cost,
      },
    });
  } catch (err) {
    // Enrich the response when INSUFFICIENT_INGREDIENTS is thrown
    if (err.code === 'INSUFFICIENT_INGREDIENTS') {
      return res.status(409).json({
        error:      err.message,
        code:       err.code,
        shortfalls: err.shortfalls,
      });
    }
    throw err;
  }
};

// ── POST /api/production/batches/:id/complete ─────────────────────────────────
exports.completeBatch = async (req, res) => {
  const result = await ProductionService.completeBatch(
    parseInt(req.params.id, 10),
    req.body,
    userId(req)
  );
  res.status(200).json({
    message: result.message,
    data:    result.batch,
    yield_summary: {
      quantity_planned: result.quantity_planned,
      quantity_actual:  result.quantity_actual,
      wastage_qty:      result.wastage_qty,
      yield_pct:        result.yield_pct,
    },
    cost_summary: {
      ingredient_cost: result.ingredient_cost,
      labour_cost:     result.labour_cost,
      total_cost:      result.total_cost,
      cost_per_unit:   result.cost_per_unit,
    },
    inventory_updated: result.inventory_updated,
  });
};

// ── POST /api/production/batches/:id/cancel ───────────────────────────────────
exports.cancelBatch = async (req, res) => {
  const result = await ProductionService.cancelBatch(
    parseInt(req.params.id, 10),
    req.body,
    userId(req)
  );
  res.status(200).json({
    message:              result.message,
    data:                 result.batch,
    restored_ingredients: result.restored_ingredients,
  });
};
