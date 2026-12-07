-- ============================================================
-- Reports Module — Verification Queries
-- Run after report_views.sql to confirm all views are correct.
-- ============================================================

\echo ''
\echo '── 1. Views exist ───────────────────────────────────────'
SELECT viewname, schemaname
FROM   pg_views
WHERE  viewname IN (
  'vw_sales_summary',
  'vw_inventory_value',
  'vw_production_costs',
  'vw_top_products',
  'vw_expense_summary',
  'vw_profit_loss_monthly'
)
ORDER BY viewname;

\echo ''
\echo '── 2. vw_sales_summary — spot check ─────────────────────'
SELECT
  sale_date,
  order_count,
  ROUND(gross_sales::NUMERIC, 2)  AS gross_sales,
  ROUND(net_sales::NUMERIC, 2)    AS net_sales
FROM vw_sales_summary
ORDER BY sale_date DESC
LIMIT 7;

\echo ''
\echo '── 3. vw_inventory_value — totals ───────────────────────'
SELECT
  COUNT(*)                           AS product_count,
  ROUND(SUM(stock_cost_value)::NUMERIC,   2) AS total_cost_value,
  ROUND(SUM(stock_retail_value)::NUMERIC, 2) AS total_retail_value,
  COUNT(*) FILTER (WHERE stock_status='low_stock')    AS low_stock,
  COUNT(*) FILTER (WHERE stock_status='out_of_stock') AS out_of_stock
FROM vw_inventory_value;

\echo ''
\echo '── 4. vw_production_costs — efficiency range ────────────'
SELECT
  MIN(efficiency_pct)  AS min_efficiency,
  MAX(efficiency_pct)  AS max_efficiency,
  ROUND(AVG(efficiency_pct)::NUMERIC, 2) AS avg_efficiency,
  COUNT(*)             AS batch_count
FROM vw_production_costs
WHERE status = 'completed';

\echo ''
\echo '── 5. vw_top_products — top 5 ───────────────────────────'
SELECT rank, product_name, units_sold, ROUND(revenue::NUMERIC, 2) AS revenue
FROM vw_top_products
ORDER BY rank
LIMIT 5;

\echo ''
\echo '── 6. vw_profit_loss_monthly — latest 3 months ──────────'
SELECT
  period,
  ROUND(revenue::NUMERIC,          2) AS revenue,
  ROUND(production_cost::NUMERIC,  2) AS production_cost,
  ROUND(other_expenses::NUMERIC,   2) AS other_expenses,
  ROUND(gross_profit::NUMERIC,     2) AS gross_profit,
  profit_margin_pct
FROM vw_profit_loss_monthly
ORDER BY period DESC
LIMIT 3;

\echo ''
\echo '── 7. Edge: empty tables — views should return zeros/nulls'
-- If the database is freshly seeded, all these should return 0, not error.
SELECT
  COALESCE((SELECT SUM(net_sales) FROM vw_sales_summary),  0) AS total_sales,
  COALESCE((SELECT SUM(stock_cost_value) FROM vw_inventory_value), 0) AS inv_value,
  COALESCE((SELECT COUNT(*) FROM vw_production_costs WHERE status='completed'), 0) AS completed_batches;

\echo ''
\echo '── 8. RBAC check — reports:read in roles ────────────────'
SELECT name, 'reports:read' = ANY(permissions) AS has_reports_read
FROM   roles
ORDER BY name;

\echo ''
\echo '── 9. Index presence ────────────────────────────────────'
SELECT indexname, tablename
FROM   pg_indexes
WHERE  indexname IN (
  'idx_orders_order_date',
  'idx_sales_sale_date',
  'idx_production_date_status',
  'idx_expenses_date_cat',
  'idx_order_items_product'
)
ORDER BY tablename, indexname;

\echo ''
\echo '── 10. Performance: dashboard query plan ────────────────'
EXPLAIN (ANALYZE false, BUFFERS false, FORMAT TEXT)
SELECT SUM(net_sales), SUM(order_count)
FROM   vw_sales_summary
WHERE  sale_date = CURRENT_DATE;

\echo ''
\echo '── VERIFICATION COMPLETE ─────────────────────────────────'
