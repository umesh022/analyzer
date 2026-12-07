-- ============================================================
-- Bakery Factory ERP — Reporting Views
-- Idempotent: safe to run multiple times.
-- All views use CREATE OR REPLACE VIEW.
-- ============================================================

-- ══════════════════════════════════════════════════════════════
-- vw_sales_summary
-- Aggregates order-based sales by day.
-- Sources: orders + order_items (confirmed through delivered)
-- Also includes legacy sales table where it exists.
-- ══════════════════════════════════════════════════════════════
CREATE OR REPLACE VIEW vw_sales_summary AS
WITH order_sales AS (
  SELECT
    o.order_date                                    AS sale_date,
    COUNT(DISTINCT o.id)                            AS order_count,
    COALESCE(SUM(oi.quantity * oi.unit_price), 0)  AS gross_sales,
    COALESCE(SUM(o.discount_amt), 0)                AS total_discounts,
    COALESCE(SUM(o.tax_amt), 0)                     AS total_tax,
    COALESCE(SUM(o.total_amount), 0)                AS net_sales
  FROM   orders o
  JOIN   order_items oi ON oi.order_id = o.id
  WHERE  o.status NOT IN ('draft','pending','cancelled','returned')
  GROUP  BY o.order_date
),
legacy_sales AS (
  -- Covers direct sales recorded outside the orders table
  SELECT
    s.sale_date,
    COUNT(*)               AS order_count,
    COALESCE(SUM(revenue),0) AS gross_sales,
    0                      AS total_discounts,
    0                      AS total_tax,
    COALESCE(SUM(revenue),0) AS net_sales
  FROM sales s
  GROUP BY s.sale_date
)
SELECT
  COALESCE(os.sale_date, ls.sale_date)             AS sale_date,
  COALESCE(os.order_count,  0) + COALESCE(ls.order_count,  0) AS order_count,
  COALESCE(os.gross_sales,  0) + COALESCE(ls.gross_sales,  0) AS gross_sales,
  COALESCE(os.total_discounts, 0)                             AS total_discounts,
  COALESCE(os.total_tax, 0)                                   AS total_tax,
  COALESCE(os.net_sales, 0) + COALESCE(ls.net_sales, 0)      AS net_sales
FROM       order_sales os
FULL OUTER JOIN legacy_sales ls ON ls.sale_date = os.sale_date;

-- ══════════════════════════════════════════════════════════════
-- vw_inventory_value
-- Current finished-goods inventory with WAVG cost and valuation.
-- Sources: inventory, products, production_batches (last 90 days)
-- ══════════════════════════════════════════════════════════════
CREATE OR REPLACE VIEW vw_inventory_value AS
SELECT
  p.id                                               AS product_id,
  p.name                                             AS product_name,
  p.unit,
  p.selling_price,
  c.name                                             AS category_name,
  inv.quantity_available,
  inv.reorder_level,

  -- Weighted Average Cost from recent production batches
  COALESCE(
    SUM(pb.ingredient_cost) / NULLIF(SUM(pb.quantity_produced), 0),
    0
  )                                                  AS avg_cost_per_unit,

  -- Stock value = qty × avg_cost
  ROUND(
    inv.quantity_available *
    COALESCE(SUM(pb.ingredient_cost) / NULLIF(SUM(pb.quantity_produced), 0), 0),
    2
  )                                                  AS stock_cost_value,

  -- Potential revenue at current selling price
  ROUND(inv.quantity_available * p.selling_price, 2) AS stock_retail_value,

  CASE
    WHEN inv.quantity_available = 0                  THEN 'out_of_stock'
    WHEN inv.quantity_available <= inv.reorder_level THEN 'low_stock'
    ELSE 'healthy'
  END                                                AS stock_status,

  inv.updated_at                                     AS last_updated

FROM inventory inv
JOIN products   p  ON p.id  = inv.product_id
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN production_batches pb
       ON pb.product_id = p.id
      AND pb.status     = 'completed'
      AND pb.production_date >= CURRENT_DATE - INTERVAL '90 days'
WHERE p.is_active = TRUE
GROUP BY
  p.id, p.name, p.unit, p.selling_price,
  c.name,
  inv.quantity_available, inv.reorder_level,
  inv.updated_at;

-- ══════════════════════════════════════════════════════════════
-- vw_production_costs
-- Per-batch and aggregated production cost analysis.
-- Sources: production_batches, products
-- ══════════════════════════════════════════════════════════════
CREATE OR REPLACE VIEW vw_production_costs AS
SELECT
  pb.id                                               AS batch_id,
  pb.batch_number,
  p.id                                                AS product_id,
  p.name                                              AS product_name,
  pb.status,
  pb.production_date,
  pb.quantity_planned,
  pb.quantity_actual,
  pb.wastage_qty,
  pb.yield_pct,
  pb.ingredient_cost,
  pb.labour_cost,
  pb.total_cost,
  pb.cost_per_unit,

  -- Efficiency = (actual / planned) * 100
  CASE
    WHEN COALESCE(pb.quantity_planned, 0) > 0
    THEN ROUND((COALESCE(pb.quantity_actual, pb.quantity_produced, 0) /
                pb.quantity_planned) * 100, 2)
    ELSE 0
  END                                                 AS efficiency_pct,

  -- Wastage %
  CASE
    WHEN COALESCE(pb.quantity_planned, 0) > 0
    THEN ROUND((COALESCE(pb.wastage_qty, 0) / pb.quantity_planned) * 100, 2)
    ELSE 0
  END                                                 AS wastage_pct,

  pb.created_at,
  u.name                                              AS created_by_name

FROM production_batches pb
JOIN products p ON p.id = pb.product_id
LEFT JOIN users u ON u.id = pb.created_by;

-- ══════════════════════════════════════════════════════════════
-- vw_top_products
-- Product revenue and unit ranking (year-to-date).
-- Sources: orders, order_items, products + legacy sales table
-- ══════════════════════════════════════════════════════════════
CREATE OR REPLACE VIEW vw_top_products AS
WITH order_revenue AS (
  SELECT
    oi.product_id,
    SUM(oi.quantity)              AS units_sold,
    SUM(oi.line_total)            AS revenue
  FROM order_items oi
  JOIN orders o ON o.id = oi.order_id
  WHERE o.status NOT IN ('draft','pending','cancelled','returned')
    AND EXTRACT(year FROM o.order_date) = EXTRACT(year FROM NOW())
  GROUP BY oi.product_id
),
legacy_revenue AS (
  SELECT
    s.product_id,
    SUM(s.quantity_sold)  AS units_sold,
    SUM(s.revenue)        AS revenue
  FROM sales s
  WHERE EXTRACT(year FROM s.sale_date) = EXTRACT(year FROM NOW())
  GROUP BY s.product_id
),
combined AS (
  SELECT
    COALESCE(o.product_id, l.product_id)        AS product_id,
    COALESCE(o.units_sold, 0) + COALESCE(l.units_sold, 0) AS units_sold,
    COALESCE(o.revenue,    0) + COALESCE(l.revenue,    0) AS revenue
  FROM       order_revenue  o
  FULL OUTER JOIN legacy_revenue l ON l.product_id = o.product_id
)
SELECT
  RANK() OVER (ORDER BY c.revenue DESC) AS rank,
  p.id                                   AS product_id,
  p.name                                 AS product_name,
  p.unit,
  cat.name                               AS category_name,
  COALESCE(c.units_sold, 0)              AS units_sold,
  COALESCE(c.revenue, 0)                 AS revenue,
  p.selling_price
FROM products p
LEFT JOIN combined    c   ON c.product_id = p.id
LEFT JOIN categories  cat ON cat.id       = p.category_id
WHERE p.is_active = TRUE
ORDER BY revenue DESC;

-- ══════════════════════════════════════════════════════════════
-- vw_expense_summary
-- Expense totals by category and date.
-- ══════════════════════════════════════════════════════════════
CREATE OR REPLACE VIEW vw_expense_summary AS
SELECT
  e.expense_date,
  ec.name                             AS category_name,
  ec.type                             AS category_type,
  SUM(e.amount)                       AS total_amount,
  COUNT(*)                            AS entry_count,
  EXTRACT(year  FROM e.expense_date)  AS year,
  EXTRACT(month FROM e.expense_date)  AS month,
  EXTRACT(week  FROM e.expense_date)  AS week
FROM expenses e
JOIN expense_categories ec ON ec.id = e.category_id
GROUP BY e.expense_date, ec.name, ec.type;

-- ══════════════════════════════════════════════════════════════
-- vw_profit_loss_monthly
-- Monthly P&L combining revenue, production costs, and expenses.
-- ══════════════════════════════════════════════════════════════
CREATE OR REPLACE VIEW vw_profit_loss_monthly AS
WITH monthly_revenue AS (
  SELECT
    DATE_TRUNC('month', sale_date)   AS period,
    COALESCE(SUM(net_sales), 0)      AS revenue
  FROM vw_sales_summary
  GROUP BY DATE_TRUNC('month', sale_date)
),
monthly_production_cost AS (
  SELECT
    DATE_TRUNC('month', production_date) AS period,
    COALESCE(SUM(ingredient_cost), 0)    AS ingredient_cost,
    COALESCE(SUM(labour_cost), 0)        AS labour_cost,
    COALESCE(SUM(total_cost), 0)         AS total_production_cost
  FROM production_batches
  WHERE status = 'completed'
  GROUP BY DATE_TRUNC('month', production_date)
),
monthly_expenses AS (
  SELECT
    DATE_TRUNC('month', expense_date) AS period,
    COALESCE(SUM(amount), 0)          AS total_expenses
  FROM expenses
  GROUP BY DATE_TRUNC('month', expense_date)
)
SELECT
  TO_CHAR(COALESCE(r.period, pc.period, ex.period), 'YYYY-MM') AS period,
  COALESCE(r.revenue,                    0)  AS revenue,
  COALESCE(pc.ingredient_cost,           0)  AS ingredient_cost,
  COALESCE(pc.labour_cost,               0)  AS labour_cost,
  COALESCE(pc.total_production_cost,     0)  AS production_cost,
  COALESCE(ex.total_expenses,            0)  AS other_expenses,
  COALESCE(r.revenue, 0)
    - COALESCE(pc.total_production_cost, 0)
    - COALESCE(ex.total_expenses, 0)         AS gross_profit,
  CASE
    WHEN COALESCE(r.revenue, 0) > 0
    THEN ROUND(
      (COALESCE(r.revenue,0) - COALESCE(pc.total_production_cost,0) - COALESCE(ex.total_expenses,0))
      / r.revenue * 100, 2)
    ELSE 0
  END                                        AS profit_margin_pct
FROM monthly_revenue r
FULL OUTER JOIN monthly_production_cost pc ON pc.period = r.period
FULL OUTER JOIN monthly_expenses        ex ON ex.period = COALESCE(r.period, pc.period)
ORDER BY period DESC;

-- ══════════════════════════════════════════════════════════════
-- Indexes to support report query performance
-- ══════════════════════════════════════════════════════════════
CREATE INDEX IF NOT EXISTS idx_orders_order_date
    ON orders(order_date);
CREATE INDEX IF NOT EXISTS idx_sales_sale_date
    ON sales(sale_date);
CREATE INDEX IF NOT EXISTS idx_production_date_status
    ON production_batches(production_date, status);
CREATE INDEX IF NOT EXISTS idx_expenses_date_cat
    ON expenses(expense_date, category_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product
    ON order_items(product_id);

\echo 'report_views.sql applied successfully.'
