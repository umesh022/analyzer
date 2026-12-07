'use strict';
/**
 * DashboardService.js
 *
 * Frontend-optimised dashboard data layer.
 *
 * Design decisions:
 *   • All queries run in parallel (Promise.all) — single API call, minimal latency.
 *   • Chart data is formatted for React Chart.js (labels[] + datasets[]) inline.
 *   • CacheAdapter is a Redis-ready stub — swap .get/.set/.del for ioredis calls
 *     without changing any business logic.
 *   • Views from report_views.sql (vw_sales_summary, vw_inventory_value,
 *     vw_production_costs, vw_top_products, vw_profit_loss_monthly) are used
 *     wherever possible — single definition, no duplicate SQL.
 *   • No N+1 queries — every endpoint is one or two SQL statements.
 */

const db = require('../db');

// ── Helpers ───────────────────────────────────────────────────────────────────

function toDateStr(v) {
  if (!v) return null;
  if (v instanceof Date) return v.toISOString().split('T')[0];
  return String(v).split('T')[0];
}

function f(v, decimals = 2) {
  return parseFloat(parseFloat(v || 0).toFixed(decimals));
}

function i(v) {
  return parseInt(v || 0, 10);
}

/** Last N days starting from today. */
function lastNDays(n) {
  return toDateStr(new Date(Date.now() - n * 86_400_000));
}

/** First day of current month. */
function monthStart() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

// ── Cache abstraction (Redis-ready stub) ──────────────────────────────────────
/**
 * Drop-in Redis cache adapter.
 * To use Redis, replace the internals with:
 *   const redis = require('ioredis');
 *   const client = new redis(process.env.REDIS_URL);
 *   CacheAdapter.get  = (k)       => client.get(k).then(v => v ? JSON.parse(v) : null);
 *   CacheAdapter.set  = (k, v, s) => client.setex(k, s, JSON.stringify(v));
 *   CacheAdapter.del  = (k)       => client.del(k);
 *   CacheAdapter.flush = ()       => client.flushdb();
 */
const _memCache = new Map();

const CacheAdapter = {
  async get(key) {
    const entry = _memCache.get(key);
    if (!entry) return null;
    if (entry.expiresAt < Date.now()) { _memCache.delete(key); return null; }
    return entry.value;
  },
  async set(key, value, ttlSeconds = 60) {
    _memCache.set(key, { value, expiresAt: Date.now() + ttlSeconds * 1000 });
  },
  async del(key) { _memCache.delete(key); },
  async flush()  { _memCache.clear(); },
};

// ── 1. Overview ───────────────────────────────────────────────────────────────
/**
 * GET /api/dashboard/overview
 *
 * Single-request KPI snapshot for the ERP home page.
 * TTL: 60 s (auto-refreshes each minute).
 */
async function getOverview() {
  const CACHE_KEY = 'dashboard:overview';
  const cached    = await CacheAdapter.get(CACHE_KEY);
  if (cached) return cached;

  const today = toDateStr(new Date());
  const mStart = monthStart();

  const [
    salesToday,
    ordersToday,
    productionToday,
    inventoryVal,
    profitToday,
    topProduct,
  ] = await Promise.all([

    // Sales today (from unified view)
    db.query(`
      SELECT
        COALESCE(SUM(net_sales),   0) AS net_sales,
        COALESCE(SUM(order_count), 0) AS order_count,
        COALESCE(SUM(gross_sales), 0) AS gross_sales
      FROM vw_sales_summary
      WHERE sale_date = $1
    `, [today]),

    // Orders today by status
    db.query(`
      SELECT
        COUNT(*)                                                      AS total,
        COUNT(*) FILTER (WHERE status = 'confirmed')                  AS confirmed,
        COUNT(*) FILTER (WHERE status IN ('preparing','in_production')) AS preparing,
        COUNT(*) FILTER (WHERE status = 'ready')                      AS ready,
        COUNT(*) FILTER (WHERE status = 'dispatched')                 AS dispatched
      FROM orders
      WHERE order_date = $1
    `, [today]),

    // Production today
    db.query(`
      SELECT
        COUNT(*)                                                            AS total_batches,
        COUNT(*) FILTER (WHERE status = 'completed')                        AS completed,
        COUNT(*) FILTER (WHERE status = 'in_progress')                      AS in_progress,
        COALESCE(SUM(quantity_actual) FILTER (WHERE status='completed'), 0) AS units_produced,
        COALESCE(AVG(yield_pct)       FILTER (WHERE status='completed'), 0) AS avg_yield
      FROM production_batches
      WHERE production_date = $1
    `, [today]),

    // Inventory valuation total
    db.query(`
      SELECT
        COALESCE(SUM(stock_cost_value),   0) AS total_cost_value,
        COALESCE(SUM(stock_retail_value), 0) AS total_retail_value,
        COUNT(*) FILTER (WHERE stock_status IN ('low_stock','out_of_stock')) AS alert_count
      FROM vw_inventory_value
    `),

    // Profit today (revenue - production cost - expenses)
    db.query(`
      WITH rev AS (
        SELECT COALESCE(SUM(net_sales), 0) AS revenue
        FROM vw_sales_summary WHERE sale_date = $1
      ),
      costs AS (
        SELECT COALESCE(SUM(total_cost), 0) AS prod_cost
        FROM production_batches
        WHERE production_date = $1 AND status = 'completed'
      ),
      exp AS (
        SELECT COALESCE(SUM(amount), 0) AS expenses
        FROM expenses WHERE expense_date = $1
      )
      SELECT
        r.revenue,
        c.prod_cost,
        ex.expenses,
        r.revenue - c.prod_cost - ex.expenses AS gross_profit,
        CASE WHEN r.revenue > 0
          THEN ROUND((r.revenue - c.prod_cost - ex.expenses) / r.revenue * 100, 2)
          ELSE 0
        END AS profit_margin_pct
      FROM rev r, costs c, exp ex
    `, [today]),

    // #1 top product today
    db.query(`
      SELECT
        p.name     AS product_name,
        SUM(oi.quantity)   AS units_sold,
        SUM(oi.line_total) AS revenue
      FROM order_items oi
      JOIN orders o ON o.id = oi.order_id
      JOIN products p ON p.id = oi.product_id
      WHERE o.order_date = $1
        AND o.status NOT IN ('draft','cancelled')
      GROUP BY p.name
      ORDER BY revenue DESC
      LIMIT 1
    `, [today]),
  ]);

  const st  = salesToday.rows[0];
  const ot  = ordersToday.rows[0];
  const pt  = productionToday.rows[0];
  const inv = inventoryVal.rows[0];
  const prf = profitToday.rows[0];
  const top = topProduct.rows[0] || null;

  const result = {
    success: true,
    data: {
      generated_at: new Date().toISOString(),
      sales_today: {
        net_sales:   f(st.net_sales),
        gross_sales: f(st.gross_sales),
        order_count: i(st.order_count),
      },
      orders_today: {
        total:       i(ot.total),
        confirmed:   i(ot.confirmed),
        preparing:   i(ot.preparing),
        ready:       i(ot.ready),
        dispatched:  i(ot.dispatched),
      },
      production_today: {
        total_batches: i(pt.total_batches),
        completed:     i(pt.completed),
        in_progress:   i(pt.in_progress),
        units_produced:f(pt.units_produced),
        avg_yield:     f(pt.avg_yield),
      },
      inventory_value: {
        total_cost_value:   f(inv.total_cost_value),
        total_retail_value: f(inv.total_retail_value),
        alert_count:        i(inv.alert_count),
      },
      profit_today: {
        revenue:           f(prf.revenue),
        prod_cost:         f(prf.prod_cost),
        expenses:          f(prf.expenses),
        gross_profit:      f(prf.gross_profit),
        profit_margin_pct: f(prf.profit_margin_pct),
      },
      top_product: top
        ? { product_name: top.product_name, units_sold: f(top.units_sold), revenue: f(top.revenue) }
        : null,
    },
  };

  await CacheAdapter.set(CACHE_KEY, result, 60);
  return result;
}

// ── 2. Sales Chart ────────────────────────────────────────────────────────────
/**
 * GET /api/dashboard/charts/sales
 *
 * Last 30 days daily sales — Chart.js format.
 * TTL: 5 min.
 */
async function getSalesChart(opts = {}) {
  const { days = 30 } = opts;
  const CACHE_KEY = `dashboard:chart:sales:${days}`;
  const cached    = await CacheAdapter.get(CACHE_KEY);
  if (cached) return cached;

  const from = lastNDays(days);
  const to   = toDateStr(new Date());

  // Generate full date series so gaps (zero-sale days) show as 0, not missing
  const { rows } = await db.query(`
    WITH date_series AS (
      SELECT generate_series($1::date, $2::date, '1 day'::interval)::date AS sale_date
    )
    SELECT
      ds.sale_date,
      COALESCE(vs.gross_sales, 0) AS gross_sales,
      COALESCE(vs.net_sales,   0) AS net_sales,
      COALESCE(vs.order_count, 0) AS order_count
    FROM date_series ds
    LEFT JOIN vw_sales_summary vs ON vs.sale_date = ds.sale_date
    ORDER BY ds.sale_date ASC
  `, [from, to]);

  const result = {
    success: true,
    data: {
      labels: rows.map(r => r.sale_date.toISOString
        ? r.sale_date.toISOString().split('T')[0]
        : String(r.sale_date)),
      datasets: [
        {
          label:           'Gross Sales (₹)',
          data:            rows.map(r => f(r.gross_sales)),
          backgroundColor: 'rgba(59,130,246,0.15)',
          borderColor:     '#3b82f6',
          borderWidth:     2,
          fill:            true,
          tension:         0.4,
        },
        {
          label:           'Net Sales (₹)',
          data:            rows.map(r => f(r.net_sales)),
          backgroundColor: 'rgba(34,197,94,0.15)',
          borderColor:     '#22c55e',
          borderWidth:     2,
          fill:            true,
          tension:         0.4,
        },
      ],
      order_counts: rows.map(r => i(r.order_count)),
    },
    meta: { date_range: { from, to }, days },
  };

  await CacheAdapter.set(CACHE_KEY, result, 300);
  return result;
}

// ── 3. Production Chart ───────────────────────────────────────────────────────
/**
 * GET /api/dashboard/charts/production
 *
 * Last 30 days production efficiency & units — Chart.js format.
 * TTL: 5 min.
 */
async function getProductionChart(opts = {}) {
  const { days = 30 } = opts;
  const CACHE_KEY = `dashboard:chart:production:${days}`;
  const cached    = await CacheAdapter.get(CACHE_KEY);
  if (cached) return cached;

  const from = lastNDays(days);
  const to   = toDateStr(new Date());

  const { rows } = await db.query(`
    WITH date_series AS (
      SELECT generate_series($1::date, $2::date, '1 day'::interval)::date AS pdate
    ),
    daily_production AS (
      SELECT
        production_date,
        SUM(COALESCE(quantity_actual, quantity_produced, 0)) AS units_produced,
        SUM(COALESCE(wastage_qty, 0))                        AS wastage,
        COALESCE(AVG(yield_pct) FILTER (WHERE status='completed'), 0) AS avg_yield,
        COUNT(*) FILTER (WHERE status = 'completed')         AS completed_batches,
        COUNT(*) FILTER (WHERE status = 'cancelled')         AS cancelled_batches
      FROM production_batches
      WHERE production_date BETWEEN $1 AND $2
      GROUP BY production_date
    )
    SELECT
      ds.pdate                                   AS production_date,
      COALESCE(dp.units_produced, 0)             AS units_produced,
      COALESCE(dp.wastage,        0)             AS wastage,
      COALESCE(dp.avg_yield,      0)             AS avg_yield,
      COALESCE(dp.completed_batches, 0)          AS completed_batches,
      COALESCE(dp.cancelled_batches, 0)          AS cancelled_batches
    FROM date_series ds
    LEFT JOIN daily_production dp ON dp.production_date = ds.pdate
    ORDER BY ds.pdate ASC
  `, [from, to]);

  const result = {
    success: true,
    data: {
      labels: rows.map(r => String(r.production_date).split('T')[0]),
      datasets: [
        {
          label:           'Units Produced',
          data:            rows.map(r => f(r.units_produced)),
          backgroundColor: 'rgba(139,92,246,0.15)',
          borderColor:     '#8b5cf6',
          borderWidth:     2,
          fill:            true,
          tension:         0.4,
          yAxisID:         'y',
        },
        {
          label:           'Avg Yield %',
          data:            rows.map(r => f(r.avg_yield)),
          backgroundColor: 'rgba(34,197,94,0.1)',
          borderColor:     '#22c55e',
          borderWidth:     2,
          fill:            false,
          tension:         0.4,
          yAxisID:         'y1',
        },
        {
          label:           'Wastage',
          data:            rows.map(r => f(r.wastage)),
          backgroundColor: 'rgba(239,68,68,0.15)',
          borderColor:     '#ef4444',
          borderWidth:     1,
          fill:            false,
          type:            'bar',
          yAxisID:         'y',
        },
      ],
    },
    meta: { date_range: { from, to }, days },
  };

  await CacheAdapter.set(CACHE_KEY, result, 300);
  return result;
}

// ── 4. Inventory Chart ────────────────────────────────────────────────────────
/**
 * GET /api/dashboard/charts/inventory
 *
 * Current stock snapshot per product — Chart.js bar chart format.
 * TTL: 2 min (stock changes more frequently).
 */
async function getInventoryChart() {
  const CACHE_KEY = 'dashboard:chart:inventory';
  const cached    = await CacheAdapter.get(CACHE_KEY);
  if (cached) return cached;

  const { rows } = await db.query(`
    SELECT
      product_name,
      quantity_available,
      reorder_level,
      ROUND(stock_cost_value::NUMERIC,   2) AS stock_cost_value,
      ROUND(stock_retail_value::NUMERIC, 2) AS stock_retail_value,
      stock_status
    FROM vw_inventory_value
    ORDER BY quantity_available DESC
    LIMIT 20
  `);

  // Map status to Chart.js background colour
  const statusColor = {
    healthy:      'rgba(34,197,94,0.7)',
    low_stock:    'rgba(245,158,11,0.7)',
    out_of_stock: 'rgba(239,68,68,0.7)',
    near_capacity:'rgba(59,130,246,0.7)',
  };

  const result = {
    success: true,
    data: {
      labels: rows.map(r => r.product_name),
      datasets: [
        {
          label:           'Available Stock',
          data:            rows.map(r => f(r.quantity_available)),
          backgroundColor: rows.map(r => statusColor[r.stock_status] || 'rgba(148,163,184,0.5)'),
          borderColor:     rows.map(r => (statusColor[r.stock_status] || 'rgba(148,163,184,0.5)').replace('0.7', '1')),
          borderWidth:     1,
        },
        {
          label:           'Reorder Level',
          data:            rows.map(r => f(r.reorder_level)),
          backgroundColor: 'rgba(0,0,0,0)',
          borderColor:     '#f59e0b',
          borderWidth:     2,
          borderDash:      [5, 5],
          type:            'line',
          pointStyle:      'line',
        },
      ],
      stock_values: rows.map(r => ({
        product:      r.product_name,
        cost_value:   f(r.stock_cost_value),
        retail_value: f(r.stock_retail_value),
        status:       r.stock_status,
      })),
    },
    meta: { generated_at: new Date().toISOString() },
  };

  await CacheAdapter.set(CACHE_KEY, result, 120);
  return result;
}

// ── 5. Profit Chart ───────────────────────────────────────────────────────────
/**
 * GET /api/dashboard/charts/profit
 *
 * Last 12 months P&L trend — Chart.js format.
 * TTL: 10 min (financial data changes less frequently during the day).
 */
async function getProfitChart(opts = {}) {
  const { year = new Date().getFullYear() } = opts;
  const CACHE_KEY = `dashboard:chart:profit:${year}`;
  const cached    = await CacheAdapter.get(CACHE_KEY);
  if (cached) return cached;

  const { rows } = await db.query(`
    SELECT
      period,
      ROUND(revenue::NUMERIC,          2) AS revenue,
      ROUND(production_cost::NUMERIC,  2) AS production_cost,
      ROUND(other_expenses::NUMERIC,   2) AS other_expenses,
      ROUND(gross_profit::NUMERIC,     2) AS gross_profit,
      profit_margin_pct
    FROM vw_profit_loss_monthly
    WHERE period LIKE $1
    ORDER BY period ASC
  `, [`${year}-%`]);

  const result = {
    success: true,
    data: {
      labels: rows.map(r => {
        // Convert '2024-03' → 'Mar'
        const [y, m] = r.period.split('-');
        return new Date(parseInt(y), parseInt(m) - 1, 1)
          .toLocaleString('en', { month: 'short' });
      }),
      datasets: [
        {
          label:           'Revenue (₹)',
          data:            rows.map(r => f(r.revenue)),
          backgroundColor: 'rgba(59,130,246,0.15)',
          borderColor:     '#3b82f6',
          borderWidth:     2,
          fill:            true,
          tension:         0.4,
        },
        {
          label:           'Production Cost (₹)',
          data:            rows.map(r => f(r.production_cost)),
          backgroundColor: 'rgba(239,68,68,0.15)',
          borderColor:     '#ef4444',
          borderWidth:     2,
          fill:            false,
          tension:         0.4,
        },
        {
          label:           'Gross Profit (₹)',
          data:            rows.map(r => f(r.gross_profit)),
          backgroundColor: rows.map(r => r.gross_profit >= 0
            ? 'rgba(34,197,94,0.3)'
            : 'rgba(239,68,68,0.3)'),
          borderColor:     rows.map(r => r.gross_profit >= 0 ? '#22c55e' : '#ef4444'),
          borderWidth:     2,
          fill:            false,
          tension:         0.4,
          type:            'bar',
        },
      ],
      profit_margins: rows.map(r => f(r.profit_margin_pct)),
    },
    meta: { year },
  };

  await CacheAdapter.set(CACHE_KEY, result, 600);
  return result;
}

// ── 6. Activity Feed ──────────────────────────────────────────────────────────
/**
 * GET /api/dashboard/activities
 *
 * Latest 50 events across orders, production, and inventory.
 * TTL: 30 s (near real-time feed).
 */
async function getActivities(opts = {}) {
  const { page = 1, limit = 50 } = opts;
  const CACHE_KEY = `dashboard:activities:${page}:${limit}`;
  // Activities TTL is short — real-time feel
  const cached = await CacheAdapter.get(CACHE_KEY);
  if (cached) return cached;

  const offset = (page - 1) * limit;

  const { rows } = await db.query(`
    WITH activity AS (

      -- Orders
      SELECT
        'order'                        AS source,
        o.id                           AS ref_id,
        CASE o.status
          WHEN 'draft'      THEN 'order_created'
          WHEN 'confirmed'  THEN 'order_confirmed'
          WHEN 'dispatched' THEN 'order_dispatched'
          WHEN 'delivered'  THEN 'order_delivered'
          WHEN 'cancelled'  THEN 'order_cancelled'
          ELSE 'status_changed'
        END                            AS type,
        CONCAT(
          'Order ', o.order_number,
          ' — ', o.customer_name,
          ' (', o.status, ')'
        )                              AS message,
        o.total_amount                 AS amount,
        o.updated_at                   AS created_at,
        u.name                         AS actor
      FROM   orders o
      LEFT   JOIN users u ON u.id = o.created_by

      UNION ALL

      -- Production batches
      SELECT
        'production'                   AS source,
        pb.id                          AS ref_id,
        CASE pb.status
          WHEN 'pending'     THEN 'batch_created'
          WHEN 'in_progress' THEN 'batch_started'
          WHEN 'completed'   THEN 'batch_completed'
          WHEN 'cancelled'   THEN 'batch_cancelled'
          ELSE 'batch_updated'
        END                            AS type,
        CONCAT(
          'Batch ', pb.batch_number,
          ' — ', p.name,
          ': ', COALESCE(pb.quantity_actual, pb.quantity_produced, 0)::TEXT, ' ', p.unit,
          ' (', pb.status, ')'
        )                              AS message,
        pb.total_cost                  AS amount,
        COALESCE(pb.updated_at, pb.created_at) AS created_at,
        u.name                         AS actor
      FROM   production_batches pb
      JOIN   products p ON p.id = pb.product_id
      LEFT   JOIN users u ON u.id = pb.created_by

      UNION ALL

      -- Inventory ledger (significant movements only: not adjustments)
      SELECT
        'inventory'                    AS source,
        il.id                          AS ref_id,
        il.movement_type               AS type,
        CONCAT(
          CASE WHEN il.qty_change >= 0 THEN 'Stock IN: +' ELSE 'Stock OUT: ' END,
          ABS(il.qty_change)::TEXT, ' ', p.unit,
          ' of ', p.name,
          ' (', il.movement_type, ')'
        )                              AS message,
        ROUND(ABS(il.qty_change) * p.selling_price, 2) AS amount,
        il.created_at,
        u.name                         AS actor
      FROM   inventory_ledger il
      JOIN   products         p  ON p.id = il.product_id
      LEFT   JOIN users       u  ON u.id = il.created_by
      WHERE  il.movement_type IN ('order_dispatch','production','order_cancel','return_in')

    )
    SELECT   *
    FROM     activity
    ORDER BY created_at DESC
    LIMIT    $1
    OFFSET   $2
  `, [limit, offset]);

  // Count total (expensive but needed for pagination; cache mitigates cost)
  const { rows: countRows } = await db.query(`
    SELECT
      (SELECT COUNT(*) FROM orders) +
      (SELECT COUNT(*) FROM production_batches) +
      (SELECT COUNT(*) FROM inventory_ledger
       WHERE movement_type IN ('order_dispatch','production','order_cancel','return_in'))
    AS total
  `);

  const result = {
    success: true,
    data: rows.map(r => ({
      source:     r.source,
      ref_id:     r.ref_id,
      type:       r.type,
      message:    r.message,
      amount:     r.amount ? f(r.amount) : null,
      actor:      r.actor || null,
      created_at: r.created_at,
    })),
    meta: {
      total:      i(countRows[0].total),
      page,
      limit,
      total_pages: Math.ceil(i(countRows[0].total) / limit),
      has_next:    page * limit < i(countRows[0].total),
      has_prev:    page > 1,
    },
  };

  await CacheAdapter.set(CACHE_KEY, result, 30);
  return result;
}

// ── 7. Alerts ─────────────────────────────────────────────────────────────────
/**
 * GET /api/dashboard/alerts
 *
 * Active alerts across: low stock, production failures,
 * unconfirmed orders, high wastage.
 * TTL: 60 s.
 */
async function getAlerts() {
  const CACHE_KEY = 'dashboard:alerts';
  const cached    = await CacheAdapter.get(CACHE_KEY);
  if (cached) return cached;

  const [
    lowStockR,
    prodFailR,
    unconfirmedR,
    wastageR,
  ] = await Promise.all([

    // Low / out of stock products
    db.query(`
      SELECT
        product_id,
        product_name,
        quantity_available,
        reorder_level,
        stock_status,
        GREATEST(0, reorder_level - quantity_available) AS shortage
      FROM vw_inventory_value
      WHERE stock_status IN ('low_stock','out_of_stock')
      ORDER BY quantity_available ASC
      LIMIT 10
    `),

    // Production failures: cancelled batches in last 7 days
    db.query(`
      SELECT
        pb.id          AS batch_id,
        pb.batch_number,
        p.name         AS product_name,
        pb.cancelled_at,
        pb.cancel_reason
      FROM production_batches pb
      JOIN products p ON p.id = pb.product_id
      WHERE pb.status        = 'cancelled'
        AND pb.cancelled_at >= NOW() - INTERVAL '7 days'
      ORDER BY pb.cancelled_at DESC
      LIMIT 10
    `),

    // Unconfirmed orders older than 24 h
    db.query(`
      SELECT
        id,
        order_number,
        customer_name,
        total_amount,
        created_at,
        EXTRACT(EPOCH FROM (NOW() - created_at)) / 3600 AS hours_pending
      FROM orders
      WHERE status IN ('draft','pending')
        AND created_at < NOW() - INTERVAL '24 hours'
      ORDER BY created_at ASC
      LIMIT 10
    `),

    // High wastage batches (>10 %) in last 30 days
    db.query(`
      SELECT
        pc.batch_id,
        pc.batch_number,
        pc.product_name,
        pc.wastage_pct,
        pc.wastage_qty,
        pc.production_date
      FROM vw_production_costs pc
      WHERE pc.status      = 'completed'
        AND pc.wastage_pct > 10
        AND pc.production_date >= CURRENT_DATE - INTERVAL '30 days'
      ORDER BY pc.wastage_pct DESC
      LIMIT 10
    `),
  ]);

  const totalAlerts =
    lowStockR.rows.length +
    prodFailR.rows.length +
    unconfirmedR.rows.length +
    wastageR.rows.length;

  const result = {
    success:      true,
    alert_count:  totalAlerts,
    has_critical: lowStockR.rows.some(r => r.stock_status === 'out_of_stock')
                  || unconfirmedR.rows.length > 0,
    data: {
      low_stock: {
        count: lowStockR.rows.length,
        items: lowStockR.rows,
      },
      production_failures: {
        count: prodFailR.rows.length,
        items: prodFailR.rows.map(r => ({
          batch_id:     r.batch_id,
          batch_number: r.batch_number,
          product_name: r.product_name,
          cancelled_at: r.cancelled_at,
          reason:       r.cancel_reason,
        })),
      },
      unconfirmed_orders: {
        count: unconfirmedR.rows.length,
        items: unconfirmedR.rows.map(r => ({
          order_id:      r.id,
          order_number:  r.order_number,
          customer_name: r.customer_name,
          total_amount:  f(r.total_amount),
          hours_pending: f(r.hours_pending, 1),
          created_at:    r.created_at,
        })),
      },
      high_wastage: {
        count: wastageR.rows.length,
        items: wastageR.rows.map(r => ({
          batch_id:        r.batch_id,
          batch_number:    r.batch_number,
          product_name:    r.product_name,
          wastage_pct:     f(r.wastage_pct),
          wastage_qty:     f(r.wastage_qty),
          production_date: r.production_date,
        })),
      },
    },
  };

  await CacheAdapter.set(CACHE_KEY, result, 60);
  return result;
}

// ── Invalidate all dashboard caches (call after significant data changes) ─────
async function invalidateCache() {
  await CacheAdapter.flush();
}

module.exports = {
  getOverview,
  getSalesChart,
  getProductionChart,
  getInventoryChart,
  getProfitChart,
  getActivities,
  getAlerts,
  invalidateCache,
  CacheAdapter,   // exported for tests / Redis swap
};
