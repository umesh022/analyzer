'use strict';
/**
 * reportController.js
 *
 * Thin HTTP layer for the Reporting & Analytics module.
 * Delegates all data work to ReportService.
 * Returns { success: true, data: … } on success.
 * Error middleware in index.js handles all thrown errors.
 */

const ReportService = require('../services/ReportService');

// ── Helper: coerce query string values to correct types ──────────────────────
function qs(req) {
  const q = req.query;
  return {
    from:        q.from        || undefined,
    to:          q.to          || undefined,
    year:        q.year        ? parseInt(q.year,  10) : undefined,
    month:       q.month       ? parseInt(q.month, 10) : undefined,
    page:        q.page        ? parseInt(q.page,  10) : 1,
    limit:       q.limit       ? parseInt(q.limit, 10) : undefined,
    category_id: q.category_id ? parseInt(q.category_id, 10) : undefined,
    stock_status:q.stock_status || undefined,
    product_id:  q.product_id  ? parseInt(q.product_id, 10) : undefined,
    status:      q.status      || undefined,
  };
}

// GET /api/reports/dashboard
exports.dashboard = async (req, res) => {
  const result = await ReportService.getDashboard();
  res.status(200).json(result);
};

// GET /api/reports/sales/daily
exports.salesDaily = async (req, res) => {
  const result = await ReportService.getSalesDaily(qs(req));
  res.status(200).json(result);
};

// GET /api/reports/sales/weekly
exports.salesWeekly = async (req, res) => {
  const result = await ReportService.getSalesWeekly(qs(req));
  res.status(200).json(result);
};

// GET /api/reports/sales/monthly
exports.salesMonthly = async (req, res) => {
  const result = await ReportService.getSalesMonthly(qs(req));
  res.status(200).json(result);
};

// GET /api/reports/inventory/value
exports.inventoryValue = async (req, res) => {
  const result = await ReportService.getInventoryValue(qs(req));
  res.status(200).json(result);
};

// GET /api/reports/inventory/low-stock
exports.inventoryLowStock = async (req, res) => {
  const result = await ReportService.getInventoryLowStock(qs(req));
  const status = result.meta.total > 0 ? 207 : 200;
  res.status(status).json(result);
};

// GET /api/reports/production/summary
exports.productionSummary = async (req, res) => {
  const result = await ReportService.getProductionSummary(qs(req));
  res.status(200).json(result);
};

// GET /api/reports/production/efficiency
exports.productionEfficiency = async (req, res) => {
  const result = await ReportService.getProductionEfficiency(qs(req));
  res.status(200).json(result);
};

// GET /api/reports/products/top-selling
exports.topProducts = async (req, res) => {
  const result = await ReportService.getTopProducts(qs(req));
  res.status(200).json(result);
};

// GET /api/reports/finance/profit-loss
exports.profitLoss = async (req, res) => {
  const result = await ReportService.getProfitLoss(qs(req));
  res.status(200).json(result);
};
