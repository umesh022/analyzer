'use strict';
/**
 * orderController.js
 *
 * Thin HTTP layer — validates request context, delegates to OrderService,
 * formats the HTTP response in the project-standard shape:
 *   { success: true,  data: {} }
 *   { success: false, message: "..." }
 *
 * All business logic and SQL live in OrderService.
 */

const OrderService = require('../services/OrderService');

function userId(req) { return req.user?.sub ?? null; }

// ── GET /api/orders ───────────────────────────────────────────────────────────
exports.list = async (req, res) => {
  const result = await OrderService.list({
    page:           req.query.page,
    limit:          req.query.limit,
    sort:           req.query.sort,
    order:          req.query.order,
    status:         req.query.status,
    payment_status: req.query.payment_status,
    search:         req.query.search,
    customer:       req.query.customer,
    from:           req.query.from,
    to:             req.query.to,
  });
  res.status(200).json(result);
};

// ── GET /api/orders/:id ───────────────────────────────────────────────────────
exports.getById = async (req, res) => {
  const result = await OrderService.getById(parseInt(req.params.id, 10));
  res.status(200).json(result);
};

// ── POST /api/orders ──────────────────────────────────────────────────────────
exports.createOrder = async (req, res) => {
  const result = await OrderService.createOrder(req.body, userId(req));
  res.status(201).json({
    ...result,
    message: `Order ${result.data.order_number} created successfully.`,
  });
};

// ── PUT /api/orders/:id ───────────────────────────────────────────────────────
exports.updateOrder = async (req, res) => {
  const result = await OrderService.updateOrder(
    parseInt(req.params.id, 10),
    req.body,
    userId(req)
  );
  res.status(200).json({
    ...result,
    message: 'Order updated successfully.',
  });
};

// ── PATCH /api/orders/:id/status ──────────────────────────────────────────────
exports.updateStatus = async (req, res) => {
  const { status, notes } = req.body;

  try {
    const result = await OrderService.updateStatus(
      parseInt(req.params.id, 10),
      status,
      notes,
      userId(req)
    );
    res.status(200).json({
      ...result,
      message: `Order status updated to '${status}'.`,
    });
  } catch (err) {
    if (err.code === 'INSUFFICIENT_INVENTORY') {
      return res.status(409).json({
        success:    false,
        message:    err.message,
        code:       err.code,
        shortfalls: err.shortfalls,
      });
    }
    throw err;
  }
};

// ── POST /api/orders/:id/cancel ───────────────────────────────────────────────
exports.cancelOrder = async (req, res) => {
  const { reason } = req.body;
  const result = await OrderService.cancelOrder(
    parseInt(req.params.id, 10),
    reason,
    userId(req)
  );
  res.status(200).json({
    ...result,
    message: `Order ${result.data.order_number} has been cancelled.`,
    ...(result.restored_items?.length > 0 && {
      inventory_note: `${result.restored_items.length} product reservation(s) returned to inventory.`,
    }),
  });
};
