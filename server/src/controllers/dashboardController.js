'use strict';
/**
 * dashboardController.js
 *
 * Thin HTTP layer for the frontend-optimised Dashboard module.
 * All new logic lives in DashboardService.
 *
 * Replaces the original minimal dashboard controller.
 * Legacy endpoints (summary, monthly, product-margins, etc.)
 * are preserved at the bottom for backward compatibility with
 * any existing frontend code that calls /api/dashboard/summary.
 */

const DashboardService = require('../services/DashboardService');
const db               = require('../db');

// ════════════════════════════════════════════════════════════════
// NEW ENDPOINTS — frontend-optimised
// ════════════════════════════════════════════════════════════════

// GET /api/dashboard/overview
exports.overview = async (_req, res) => {
  const result = await DashboardService.getOverview();
  res.status(200).json(result);
};

// GET /api/dashboard/charts/sales?days=30
exports.chartSales = async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days || 30, 10), 1), 365);
  const result = await DashboardService.getSalesChart({ days });
  res.status(200).json(result);
};

// GET /api/dashboard/charts/production?days=30
exports.chartProduction = async (req, res) => {
  const days = Math.min(Math.max(parseInt(req.query.days || 30, 10), 1), 365);
  const result = await DashboardService.getProductionChart({ days });
  res.status(200).json(result);
};

// GET /api/dashboard/charts/inventory
exports.chartInventory = async (_req, res) => {
  const result = await DashboardService.getInventoryChart();
  res.status(200).json(result);
};

// GET /api/dashboard/charts/profit?year=2024
exports.chartProfit = async (req, res) => {
  const year = parseInt(req.query.year || new Date().getFullYear(), 10);
  const result = await DashboardService.getProfitChart({ year });
  res.status(200).json(result);
};

// GET /api/dashboard/activities?page=1&limit=50
exports.activities = async (req, res) => {
  const page  = Math.max(parseInt(req.query.page  || 1,  10), 1);
  const limit = Math.min(Math.max(parseInt(req.query.limit || 50, 10), 1), 200);
  const result = await DashboardService.getActivities({ page, limit });
  res.status(200).json(result);
};

// GET /api/dashboard/alerts
exports.alerts = async (_req, res) => {
  const result = await DashboardService.getAlerts();
  // 207 Multi-Status = server OK but alerts require attention
  res.status(result.alert_count > 0 ? 207 : 200).json(result);
};

// POST /api/dashboard/cache/invalidate  (owner only — clears in-memory cache)
exports.invalidateCache = async (_req, res) => {
  await DashboardService.invalidateCache();
  res.status(200).json({ success: true, message: 'Dashboard cache cleared.' });
};

// ════════════════════════════════════════════════════════════════
// LEGACY ENDPOINTS — kept for backward compat
// (original dashboard routes that may still be called)
// ════════════════════════════════════════════════════════════════

exports.getSummary = async (req, res) => {
  const { year = new Date().getFullYear() } = req.query;

  const [revenue, expenses, returns, inventory, labour] = await Promise.all([
    db.query(`SELECT COALESCE(SUM(revenue),0) AS total
              FROM sales WHERE EXTRACT(year FROM sale_date)=$1`, [year]),
    db.query(`SELECT COALESCE(SUM(amount),0) AS total
              FROM expenses WHERE EXTRACT(year FROM expense_date)=$1`, [year]),
    db.query(`SELECT COALESCE(SUM(refund_amount),0) AS total
              FROM product_returns WHERE EXTRACT(year FROM return_date)=$1`, [year]),
    db.query(`SELECT COALESCE(SUM(i.current_stock *
              (SELECT COALESCE(SUM(ip.total_cost)/NULLIF(SUM(ip.quantity),0),0)
               FROM ingredient_purchases ip WHERE ip.ingredient_id=i.id)),0) AS value
              FROM ingredients i`),
    db.query(`SELECT COALESCE(SUM(amount),0) AS total
              FROM expenses e
              JOIN expense_categories c ON c.id=e.category_id
              WHERE c.name='Labour' AND EXTRACT(year FROM e.expense_date)=$1`, [year]),
  ]);

  const totalRevenue  = parseFloat(revenue.rows[0].total);
  const totalReturns  = parseFloat(returns.rows[0].total);
  const totalExpenses = parseFloat(expenses.rows[0].total);
  const netRevenue    = totalRevenue - totalReturns;
  const netProfit     = netRevenue - totalExpenses;

  res.json({
    year,
    total_revenue:   netRevenue,
    total_expenses:  totalExpenses,
    net_profit:      netProfit,
    profit_loss:     netProfit >= 0 ? 'profit' : 'loss',
    inventory_value: parseFloat(inventory.rows[0].value),
    labour_cost:     parseFloat(labour.rows[0].total),
  });
};

exports.getMonthlySummary = async (req, res) => {
  const { year } = req.params;
  const { rows } = await db.query(`
    SELECT
      EXTRACT(month FROM m)::int AS month,
      TO_CHAR(m, 'Mon')         AS month_name,
      COALESCE(s.revenue, 0)    AS revenue,
      COALESCE(e.expense, 0)    AS expenses,
      COALESCE(s.revenue, 0) - COALESCE(r.refunds, 0) - COALESCE(e.expense, 0) AS net_profit
    FROM generate_series(
           DATE_TRUNC('year', TO_DATE($2, 'YYYY')),
           DATE_TRUNC('year', TO_DATE($2, 'YYYY')) + INTERVAL '11 months',
           INTERVAL '1 month'
         ) m
    LEFT JOIN (SELECT DATE_TRUNC('month', sale_date) AS mo, SUM(revenue) AS revenue
               FROM sales WHERE EXTRACT(year FROM sale_date)=$1 GROUP BY mo) s ON s.mo = m
    LEFT JOIN (SELECT DATE_TRUNC('month', return_date) AS mo, SUM(refund_amount) AS refunds
               FROM product_returns WHERE EXTRACT(year FROM return_date)=$1 GROUP BY mo) r ON r.mo = m
    LEFT JOIN (SELECT DATE_TRUNC('month', expense_date) AS mo, SUM(amount) AS expense
               FROM expenses WHERE EXTRACT(year FROM expense_date)=$1 GROUP BY mo) e ON e.mo = m
    ORDER BY month
  `, [year, String(year)]);
  res.json(rows);
};

exports.getProductMargins = async (req, res) => {
  const { year = new Date().getFullYear() } = req.query;
  const { rows } = await db.query(`
    SELECT p.id, p.name, p.selling_price, p.target_margin,
           COALESCE(SUM(s.revenue),0) AS total_revenue,
           COALESCE(AVG(pb.cost_per_unit),0) AS avg_cost_per_unit,
           CASE WHEN AVG(pb.cost_per_unit) > 0
                THEN ROUND((p.selling_price - AVG(pb.cost_per_unit)) / p.selling_price * 100, 2)
                ELSE 0 END AS margin_pct
    FROM products p
    LEFT JOIN sales s ON s.product_id=p.id AND EXTRACT(year FROM s.sale_date)=$1
    LEFT JOIN production_batches pb ON pb.product_id=p.id AND EXTRACT(year FROM pb.production_date)=$1
    WHERE p.is_active=TRUE
    GROUP BY p.id, p.name, p.selling_price, p.target_margin ORDER BY p.name
  `, [year]);
  res.json(rows);
};

exports.getInventoryAlerts = async (_req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM inventory_status WHERE needs_reorder=TRUE ORDER BY name`
  );
  res.json(rows);
};

exports.getLabourCost = async (req, res) => {
  const { year = new Date().getFullYear() } = req.query;
  const { rows: cfg } = await db.query(
    `SELECT daily_rate FROM labour_config
     WHERE EXTRACT(year FROM effective_from) <= $1
     ORDER BY effective_from DESC LIMIT 1`, [year]
  );
  const rate         = cfg[0] ? parseFloat(cfg[0].daily_rate) : 7000;
  const annual       = rate * 365;
  const { rows: sm } = await db.query(
    `SELECT COUNT(*) AS active FROM seasonal_months WHERE year=$1 AND is_active=TRUE`, [year]
  );
  const activeMonths = parseInt(sm[0]?.active || 5);
  res.json({
    daily_rate:      rate,
    monthly_cost:    parseFloat((rate * 30).toFixed(2)),
    annual_cost:     annual,
    active_months:   activeMonths,
    seasonal_burden: parseFloat((annual / activeMonths).toFixed(2)),
  });
};
