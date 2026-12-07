'use strict';
/**
 * ReportService.js
 *
 * All reporting queries live here.
 * Design decisions:
 *   • Use DB views (vw_*) where they exist — single definition point.
 *   • Use CTEs for complex multi-step aggregations.
 *   • Every value via $N parameters — zero SQL injection.
 *   • Aggregate in PostgreSQL — avoid N+1 round trips.
 *   • No sorting by user-supplied column names; whitelists protect ORDER BY.
 */

const db = require('../db');

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Convert "2024-01-15" string or Date to 'YYYY-MM-DD' parameter string. */
function toDateStr(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().split('T')[0];
  return String(v).split('T')[0];
}

/** Build a standard paginated meta object. */
function pageMeta(total, page, limit) {
  return {
    total,
    page,
    limit,
    total_pages: Math.ceil(total / limit),
    has_next:    page * limit < total,
    has_prev:    page > 1,
  };
}

// ── 1. Dashboard ──────────────────────────────────────────────────────────────
/**
 * Returns a single-call summary for the ERP home dashboard.
 * Runs all sub-queries in parallel with Promise.all.
 */
async function getDashboard() {
  const today     = toDateStr(new Date());
  const monthStart = today.slice(0, 8) + '01';  // first day of current month

  const [
    salesTodayR,
    salesMonthR,
    orderStatusR,
    inventoryR,
    productionR,
    topProductsR,
  ] = await Promise.all([

    // Sales today
    db.query(`
      SELECT
        COALESCE(SUM(net_sales),  0) AS net_sales,
        COALESCE(SUM(order_count),0) AS order_count
      FROM vw_sales_summary
      WHERE sale_date = $1
    `, [today]),

    // Sales this month
    db.query(`
      SELECT
        COALESCE(SUM(net_sales),  0) AS net_sales,
        COALESCE(SUM(gross_sales),0) AS gross_sales,
        COALESCE(SUM(order_count),0) AS order_count,
        COALESCE(SUM(total_discounts),0) AS total_discounts,
        COALESCE(SUM(total_tax),  0) AS total_tax
      FROM vw_sales_summary
      WHERE sale_date BETWEEN $1 AND $2
    `, [monthStart, today]),

    // Order counts by status
    db.query(`
      SELECT status, COUNT(*) AS cnt
      FROM   orders
      WHERE  status NOT IN ('delivered','cancelled','returned')
      GROUP  BY status
    `),

    // Inventory summary
    db.query(`
      SELECT
        COALESCE(SUM(stock_cost_value), 0)                       AS total_value,
        COUNT(*) FILTER (WHERE stock_status = 'low_stock')       AS low_stock_count,
        COUNT(*) FILTER (WHERE stock_status = 'out_of_stock')    AS out_of_stock_count,
        COUNT(*)                                                 AS total_products
      FROM vw_inventory_value
    `),

    // Production today
    db.query(`
      SELECT
        COUNT(*)                                              AS batches_today,
        COALESCE(AVG(yield_pct) FILTER (WHERE status='completed'), 0) AS avg_efficiency
      FROM production_batches
      WHERE production_date = $1
    `, [today]),

    // Top 5 products (YTD)
    db.query(`
      SELECT product_name, units_sold, revenue, rank
      FROM   vw_top_products
      WHERE  rank <= 5
      ORDER  BY rank
    `),
  ]);

  // Map order statuses to expected shape
  const orderCounts = {
    draft: 0, confirmed: 0, preparing: 0,
    in_production: 0, ready: 0, dispatched: 0,
  };
  for (const row of orderStatusR.rows) {
    if (row.status in orderCounts) {
      orderCounts[row.status] = parseInt(row.cnt, 10);
    }
  }

  return {
    success: true,
    data: {
      generated_at: new Date().toISOString(),
      sales_today:  {
        net_sales:   parseFloat(salesTodayR.rows[0].net_sales),
        order_count: parseInt(salesTodayR.rows[0].order_count, 10),
      },
      sales_month: {
        gross_sales:      parseFloat(salesMonthR.rows[0].gross_sales),
        total_discounts:  parseFloat(salesMonthR.rows[0].total_discounts),
        total_tax:        parseFloat(salesMonthR.rows[0].total_tax),
        net_sales:        parseFloat(salesMonthR.rows[0].net_sales),
        order_count:      parseInt(salesMonthR.rows[0].order_count, 10),
      },
      orders: orderCounts,
      inventory: {
        total_value:       parseFloat(inventoryR.rows[0].total_value),
        low_stock_count:   parseInt(inventoryR.rows[0].low_stock_count,    10),
        out_of_stock_count:parseInt(inventoryR.rows[0].out_of_stock_count, 10),
        total_products:    parseInt(inventoryR.rows[0].total_products,     10),
      },
      production: {
        batches_today: parseInt(productionR.rows[0].batches_today, 10),
        efficiency:    parseFloat(productionR.rows[0].avg_efficiency || 0),
      },
      top_products: topProductsR.rows,
    },
  };
}

// ── 2. Sales — Daily ──────────────────────────────────────────────────────────
async function getSalesDaily(opts = {}) {
  const {
    from  = toDateStr(new Date(Date.now() - 30 * 86400000)),
    to    = toDateStr(new Date()),
    page  = 1,
    limit = 31,
  } = opts;

  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM vw_sales_summary WHERE sale_date BETWEEN $1 AND $2`,
    [from, to]
  );
  const total  = parseInt(countRows[0].total, 10);
  const offset = (page - 1) * limit;

  const { rows } = await db.query(`
    SELECT
      sale_date,
      order_count,
      gross_sales,
      total_discounts,
      total_tax,
      net_sales
    FROM   vw_sales_summary
    WHERE  sale_date BETWEEN $1 AND $2
    ORDER  BY sale_date DESC
    LIMIT  $3 OFFSET $4
  `, [from, to, limit, offset]);

  return {
    success: true,
    data:    rows,
    summary: {
      order_count:     rows.reduce((s, r) => s + parseInt(r.order_count, 10), 0),
      gross_sales:     rows.reduce((s, r) => s + parseFloat(r.gross_sales), 0).toFixed(2),
      total_discounts: rows.reduce((s, r) => s + parseFloat(r.total_discounts), 0).toFixed(2),
      total_tax:       rows.reduce((s, r) => s + parseFloat(r.total_tax), 0).toFixed(2),
      net_sales:       rows.reduce((s, r) => s + parseFloat(r.net_sales), 0).toFixed(2),
    },
    meta: { ...pageMeta(total, page, limit), date_range: { from, to } },
  };
}

// ── 3. Sales — Weekly ─────────────────────────────────────────────────────────
async function getSalesWeekly(opts = {}) {
  const {
    from = toDateStr(new Date(Date.now() - 90 * 86400000)),
    to   = toDateStr(new Date()),
    year,
    page  = 1,
    limit = 20,
  } = opts;

  const params = [from, to];
  let yearFilter = '';
  if (year) { params.push(year); yearFilter = `AND EXTRACT(year FROM sale_date)=$${params.length}`; }

  const { rows: countRows } = await db.query(
    `SELECT COUNT(DISTINCT DATE_TRUNC('week', sale_date)) AS total
     FROM   vw_sales_summary
     WHERE  sale_date BETWEEN $1 AND $2 ${yearFilter}`,
    params
  );
  const total  = parseInt(countRows[0].total, 10);
  const offset = (page - 1) * limit;

  params.push(limit, offset);
  const { rows } = await db.query(`
    SELECT
      DATE_TRUNC('week', sale_date)::DATE            AS week_start,
      (DATE_TRUNC('week', sale_date) + INTERVAL '6 days')::DATE AS week_end,
      SUM(order_count)                               AS order_count,
      ROUND(SUM(gross_sales)::NUMERIC,  2)           AS gross_sales,
      ROUND(SUM(total_discounts)::NUMERIC, 2)        AS total_discounts,
      ROUND(SUM(total_tax)::NUMERIC,    2)           AS total_tax,
      ROUND(SUM(net_sales)::NUMERIC,    2)           AS net_sales
    FROM   vw_sales_summary
    WHERE  sale_date BETWEEN $1 AND $2 ${yearFilter}
    GROUP  BY DATE_TRUNC('week', sale_date)
    ORDER  BY week_start DESC
    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `, params);

  return {
    success: true,
    data:    rows,
    meta:    { ...pageMeta(total, page, limit), date_range: { from, to } },
  };
}

// ── 4. Sales — Monthly ────────────────────────────────────────────────────────
async function getSalesMonthly(opts = {}) {
  const {
    year  = new Date().getFullYear(),
    page  = 1,
    limit = 12,
  } = opts;

  const { rows: countRows } = await db.query(
    `SELECT COUNT(DISTINCT DATE_TRUNC('month', sale_date)) AS total
     FROM vw_sales_summary
     WHERE EXTRACT(year FROM sale_date) = $1`,
    [year]
  );
  const total  = parseInt(countRows[0].total, 10);
  const offset = (page - 1) * limit;

  const { rows } = await db.query(`
    SELECT
      TO_CHAR(DATE_TRUNC('month', sale_date), 'YYYY-MM')  AS month,
      TO_CHAR(DATE_TRUNC('month', sale_date), 'Mon YYYY') AS month_label,
      SUM(order_count)                                     AS order_count,
      ROUND(SUM(gross_sales)::NUMERIC,  2)                 AS gross_sales,
      ROUND(SUM(total_discounts)::NUMERIC, 2)              AS total_discounts,
      ROUND(SUM(total_tax)::NUMERIC,    2)                 AS total_tax,
      ROUND(SUM(net_sales)::NUMERIC,    2)                 AS net_sales
    FROM   vw_sales_summary
    WHERE  EXTRACT(year FROM sale_date) = $1
    GROUP  BY DATE_TRUNC('month', sale_date)
    ORDER  BY month DESC
    LIMIT  $2 OFFSET $3
  `, [year, limit, offset]);

  return {
    success: true,
    data:    rows,
    meta:    { ...pageMeta(total, page, limit), year },
  };
}

// ── 5. Inventory Valuation ────────────────────────────────────────────────────
async function getInventoryValue(opts = {}) {
  const {
    page         = 1,
    limit        = 50,
    category_id,
    stock_status = 'all',
  } = opts;

  const params = [];
  const where  = [];

  if (category_id) {
    params.push(category_id);
    where.push(`iv.product_id IN (
      SELECT id FROM products WHERE category_id = $${params.length})`);
  }
  if (stock_status !== 'all') {
    params.push(stock_status);
    where.push(`iv.stock_status = $${params.length}`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM vw_inventory_value iv ${whereClause}`, params
  );
  const total  = parseInt(countRows[0].total, 10);
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const { rows } = await db.query(`
    SELECT *
    FROM   vw_inventory_value iv
    ${whereClause}
    ORDER  BY stock_cost_value DESC, product_name ASC
    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `, params);

  // Totals across the FULL (non-paged) result set
  const { rows: totals } = await db.query(`
    SELECT
      COALESCE(SUM(stock_cost_value),   0) AS total_cost_value,
      COALESCE(SUM(stock_retail_value), 0) AS total_retail_value,
      COUNT(*)                             AS product_count
    FROM vw_inventory_value iv
    ${whereClause}
  `, params.slice(0, params.length - 2));

  return {
    success: true,
    data:    rows,
    summary: {
      total_cost_value:   parseFloat(totals[0].total_cost_value),
      total_retail_value: parseFloat(totals[0].total_retail_value),
      product_count:      parseInt(totals[0].product_count, 10),
    },
    meta: pageMeta(total, page, limit),
  };
}

// ── 6. Inventory Low Stock ────────────────────────────────────────────────────
async function getInventoryLowStock(opts = {}) {
  const { page = 1, limit = 50, category_id } = opts;

  const params = [];
  const where  = [`iv.stock_status IN ('low_stock','out_of_stock')`];

  if (category_id) {
    params.push(category_id);
    where.push(`iv.product_id IN (
      SELECT id FROM products WHERE category_id = $${params.length})`);
  }

  const whereClause = `WHERE ${where.join(' AND ')}`;

  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM vw_inventory_value iv ${whereClause}`, params
  );
  const total  = parseInt(countRows[0].total, 10);
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const { rows } = await db.query(`
    SELECT
      iv.product_id,
      iv.product_name,
      iv.unit,
      iv.category_name,
      iv.quantity_available,
      iv.reorder_level,
      iv.stock_status,
      -- shortage = units below reorder
      GREATEST(0, iv.reorder_level - iv.quantity_available) AS shortage,
      -- suggested restock = bring to 2× reorder level
      GREATEST(0, iv.reorder_level * 2 - iv.quantity_available) AS suggested_restock,
      iv.last_updated
    FROM   vw_inventory_value iv
    ${whereClause}
    ORDER  BY iv.quantity_available ASC, iv.product_name ASC
    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `, params);

  return {
    success: true,
    data:    rows,
    alert:   total > 0
      ? `${total} product(s) need restocking`
      : 'All stock levels are healthy',
    meta:    pageMeta(total, page, limit),
  };
}

// ── 7. Production Summary ─────────────────────────────────────────────────────
async function getProductionSummary(opts = {}) {
  const {
    from       = toDateStr(new Date(Date.now() - 30 * 86400000)),
    to         = toDateStr(new Date()),
    product_id,
    status     = 'all',
    page       = 1,
    limit      = 20,
  } = opts;

  const params = [from, to];
  const where  = ['pc.production_date BETWEEN $1 AND $2'];

  if (status !== 'all') { params.push(status); where.push(`pc.status = $${params.length}`); }
  if (product_id)       { params.push(product_id); where.push(`pc.product_id = $${params.length}`); }

  const whereClause = `WHERE ${where.join(' AND ')}`;

  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM vw_production_costs pc ${whereClause}`, params
  );
  const total  = parseInt(countRows[0].total, 10);
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const { rows } = await db.query(`
    SELECT
      pc.batch_id,
      pc.batch_number,
      pc.product_name,
      pc.status,
      pc.production_date,
      pc.quantity_planned,
      pc.quantity_actual,
      pc.wastage_qty,
      pc.yield_pct,
      pc.efficiency_pct,
      pc.wastage_pct,
      pc.ingredient_cost,
      pc.labour_cost,
      pc.total_cost,
      pc.cost_per_unit,
      pc.created_by_name
    FROM   vw_production_costs pc
    ${whereClause}
    ORDER  BY pc.production_date DESC, pc.batch_id DESC
    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `, params);

  // Aggregate summary across filtered set
  const { rows: aggRows } = await db.query(`
    SELECT
      COUNT(*)                                            AS batch_count,
      COALESCE(SUM(quantity_actual),   0)                AS total_units_produced,
      COALESCE(SUM(wastage_qty),       0)                AS total_wastage,
      COALESCE(SUM(ingredient_cost),   0)                AS total_ingredient_cost,
      COALESCE(SUM(labour_cost),       0)                AS total_labour_cost,
      COALESCE(SUM(total_cost),        0)                AS total_production_cost,
      COALESCE(AVG(efficiency_pct)
        FILTER (WHERE status='completed'), 0)            AS avg_efficiency_pct,
      COALESCE(AVG(wastage_pct)
        FILTER (WHERE status='completed'), 0)            AS avg_wastage_pct
    FROM vw_production_costs pc
    ${whereClause}
  `, params.slice(0, params.length - 2));

  const agg = aggRows[0];
  return {
    success: true,
    data:    rows,
    summary: {
      batch_count:            parseInt(agg.batch_count, 10),
      total_units_produced:   parseFloat(agg.total_units_produced),
      total_wastage:          parseFloat(agg.total_wastage),
      total_ingredient_cost:  parseFloat(agg.total_ingredient_cost),
      total_labour_cost:      parseFloat(agg.total_labour_cost),
      total_production_cost:  parseFloat(agg.total_production_cost),
      avg_efficiency_pct:     parseFloat(parseFloat(agg.avg_efficiency_pct).toFixed(2)),
      avg_wastage_pct:        parseFloat(parseFloat(agg.avg_wastage_pct).toFixed(2)),
    },
    meta: { ...pageMeta(total, page, limit), date_range: { from, to } },
  };
}

// ── 8. Production Efficiency ──────────────────────────────────────────────────
async function getProductionEfficiency(opts = {}) {
  const {
    from = toDateStr(new Date(Date.now() - 30 * 86400000)),
    to   = toDateStr(new Date()),
    year,
  } = opts;

  const params = [from, to];

  const { rows } = await db.query(`
    WITH daily AS (
      SELECT
        pc.production_date,
        pc.product_id,
        pc.product_name,
        COUNT(*)                      AS batch_count,
        SUM(pc.quantity_planned)      AS planned,
        SUM(COALESCE(pc.quantity_actual, pc.quantity_planned, 0)) AS actual,
        SUM(COALESCE(pc.wastage_qty, 0)) AS wastage,
        AVG(pc.efficiency_pct)        AS avg_efficiency,
        AVG(pc.wastage_pct)           AS avg_wastage,
        SUM(pc.total_cost)            AS total_cost
      FROM vw_production_costs pc
      WHERE pc.production_date BETWEEN $1 AND $2
        AND pc.status = 'completed'
      GROUP BY pc.production_date, pc.product_id, pc.product_name
    )
    SELECT
      daily.*,
      CASE WHEN planned > 0
        THEN ROUND((actual / planned) * 100, 2)
        ELSE 0
      END AS overall_efficiency_pct
    FROM daily
    ORDER BY production_date DESC, avg_efficiency ASC
  `, params);

  const { rows: summary } = await db.query(`
    SELECT
      ROUND(AVG(pc.efficiency_pct)::NUMERIC, 2) AS overall_avg_efficiency,
      ROUND(AVG(pc.wastage_pct)::NUMERIC,    2) AS overall_avg_wastage,
      COUNT(DISTINCT pc.product_id)              AS products_produced,
      SUM(pc.quantity_actual)                    AS total_units_produced
    FROM vw_production_costs pc
    WHERE pc.production_date BETWEEN $1 AND $2
      AND pc.status = 'completed'
  `, params);

  return {
    success:  true,
    data:     rows,
    summary:  summary[0],
    meta:     { date_range: { from, to } },
  };
}

// ── 9. Top Selling Products ───────────────────────────────────────────────────
async function getTopProducts(opts = {}) {
  const {
    limit       = 10,
    year        = new Date().getFullYear(),
    from,
    to,
    category_id,
  } = opts;

  // If explicit date range given, bypass the YTD view and query directly
  if (from && to) {
    const params = [from, to];
    const catFilter = category_id ? (() => { params.push(category_id); return `AND p.category_id = $${params.length}`; })() : '';
    params.push(limit);

    const { rows } = await db.query(`
      WITH order_rev AS (
        SELECT oi.product_id,
               SUM(oi.quantity)   AS units_sold,
               SUM(oi.line_total) AS revenue
        FROM   order_items oi
        JOIN   orders o ON o.id = oi.order_id
        WHERE  o.order_date BETWEEN $1 AND $2
          AND  o.status NOT IN ('draft','pending','cancelled','returned')
        GROUP BY oi.product_id
      ),
      legacy_rev AS (
        SELECT s.product_id,
               SUM(s.quantity_sold) AS units_sold,
               SUM(s.revenue)       AS revenue
        FROM   sales s
        WHERE  s.sale_date BETWEEN $1 AND $2
        GROUP BY s.product_id
      ),
      combined AS (
        SELECT
          COALESCE(o.product_id, l.product_id)        AS product_id,
          COALESCE(o.units_sold,0)+COALESCE(l.units_sold,0) AS units_sold,
          COALESCE(o.revenue,0)+COALESCE(l.revenue,0)       AS revenue
        FROM       order_rev  o
        FULL OUTER JOIN legacy_rev l ON l.product_id = o.product_id
      )
      SELECT
        RANK() OVER (ORDER BY c.revenue DESC) AS rank,
        p.id         AS product_id,
        p.name       AS product_name,
        p.unit,
        cat.name     AS category_name,
        COALESCE(c.units_sold, 0) AS units_sold,
        COALESCE(c.revenue,    0) AS revenue
      FROM products p
      JOIN combined    c   ON c.product_id = p.id
      LEFT JOIN categories cat ON cat.id  = p.category_id
      WHERE p.is_active = TRUE ${catFilter}
      ORDER BY revenue DESC
      LIMIT $${params.length}
    `, params);

    return { success: true, data: rows, meta: { date_range: { from, to }, limit } };
  }

  // Default: use YTD view
  const params = [year, limit];
  const catFilter = category_id
    ? (() => { params.push(category_id); return `AND tp.product_id IN (SELECT id FROM products WHERE category_id = $${params.length})`; })()
    : '';

  const { rows } = await db.query(`
    SELECT *
    FROM   vw_top_products tp
    WHERE  EXTRACT(year FROM NOW()) = $1
      ${catFilter}
    ORDER  BY rank
    LIMIT  $2
  `, params);

  return { success: true, data: rows, meta: { year, limit } };
}

// ── 10. Profit & Loss ─────────────────────────────────────────────────────────
async function getProfitLoss(opts = {}) {
  const {
    year  = new Date().getFullYear(),
    from,
    to,
  } = opts;

  // If date range specified: custom range P&L
  if (from && to) {
    const { rows } = await db.query(`
      WITH rev AS (
        SELECT COALESCE(SUM(net_sales), 0) AS revenue
        FROM vw_sales_summary
        WHERE sale_date BETWEEN $1 AND $2
      ),
      prod_cost AS (
        SELECT
          COALESCE(SUM(ingredient_cost), 0) AS ingredient_cost,
          COALESCE(SUM(labour_cost),     0) AS labour_cost,
          COALESCE(SUM(total_cost),      0) AS production_cost
        FROM production_batches
        WHERE status = 'completed'
          AND production_date BETWEEN $1 AND $2
      ),
      exp AS (
        SELECT COALESCE(SUM(amount), 0) AS total_expenses
        FROM expenses
        WHERE expense_date BETWEEN $1 AND $2
      )
      SELECT
        r.revenue,
        pc.ingredient_cost,
        pc.labour_cost,
        pc.production_cost,
        ex.total_expenses,
        r.revenue - pc.production_cost - ex.total_expenses AS gross_profit,
        CASE WHEN r.revenue > 0
          THEN ROUND(
            (r.revenue - pc.production_cost - ex.total_expenses) / r.revenue * 100, 2)
          ELSE 0
        END AS profit_margin_pct
      FROM rev r, prod_cost pc, exp ex
    `, [from, to]);

    return {
      success: true,
      data:    rows[0],
      meta:    { date_range: { from, to } },
    };
  }

  // Default: monthly breakdown for the year
  const { rows } = await db.query(
    `SELECT * FROM vw_profit_loss_monthly
     WHERE period LIKE $1
     ORDER BY period`,
    [`${year}-%`]
  );

  // Annual totals
  const annual = rows.reduce((acc, r) => ({
    revenue:          acc.revenue          + parseFloat(r.revenue),
    ingredient_cost:  acc.ingredient_cost  + parseFloat(r.ingredient_cost),
    labour_cost:      acc.labour_cost      + parseFloat(r.labour_cost),
    production_cost:  acc.production_cost  + parseFloat(r.production_cost),
    other_expenses:   acc.other_expenses   + parseFloat(r.other_expenses),
    gross_profit:     acc.gross_profit     + parseFloat(r.gross_profit),
  }), {
    revenue: 0, ingredient_cost: 0, labour_cost: 0,
    production_cost: 0, other_expenses: 0, gross_profit: 0,
  });

  annual.profit_margin_pct = annual.revenue > 0
    ? parseFloat((annual.gross_profit / annual.revenue * 100).toFixed(2))
    : 0;

  return {
    success:        true,
    data:           rows,
    annual_summary: annual,
    meta:           { year },
  };
}

module.exports = {
  getDashboard,
  getSalesDaily,
  getSalesWeekly,
  getSalesMonthly,
  getInventoryValue,
  getInventoryLowStock,
  getProductionSummary,
  getProductionEfficiency,
  getTopProducts,
  getProfitLoss,
};
