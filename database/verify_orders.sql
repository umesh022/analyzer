-- ============================================================
-- Orders Module — Verification Queries
-- Run after migration_orders.sql to confirm everything is correct.
-- ============================================================

\echo ''
\echo '── 1. Orders table structure ────────────────────────────'
SELECT column_name, data_type, is_nullable, column_default
FROM   information_schema.columns
WHERE  table_name = 'orders'
ORDER BY ordinal_position;

\echo ''
\echo '── 2. order_items table structure ───────────────────────'
SELECT column_name, data_type, is_nullable
FROM   information_schema.columns
WHERE  table_name = 'order_items'
ORDER BY ordinal_position;

\echo ''
\echo '── 3. CHECK constraints on orders and inventory_ledger ──'
SELECT tc.table_name, tc.constraint_name, cc.check_clause
FROM   information_schema.table_constraints tc
JOIN   information_schema.check_constraints cc
       ON cc.constraint_name = tc.constraint_name
WHERE  tc.table_name IN ('orders','inventory_ledger','order_items')
  AND  tc.constraint_type = 'CHECK'
ORDER BY tc.table_name, tc.constraint_name;

\echo ''
\echo '── 4. order_audit_log table present ─────────────────────'
SELECT COUNT(*) AS rows FROM order_audit_log;

\echo ''
\echo '── 5. orders permissions in roles ───────────────────────'
SELECT name, permissions FROM roles ORDER BY name;

\echo ''
\echo '── 6. FSM integrity — no invalid transitions in audit log'
SELECT from_status, to_status, COUNT(*) AS occurrences
FROM   order_audit_log
WHERE  event = 'status_changed'
GROUP BY from_status, to_status
ORDER BY from_status, to_status;

\echo ''
\echo '── 7. Inventory reservation consistency check ───────────'
-- qty_reserved in order_items should match inventory deductions
-- for confirmed/preparing/ready orders.
SELECT
  o.id              AS order_id,
  o.order_number,
  o.status,
  oi.product_id,
  p.name            AS product_name,
  oi.qty_reserved,
  inv.quantity_available
FROM   orders      o
JOIN   order_items oi  ON oi.order_id = o.id
JOIN   products    p   ON p.id = oi.product_id
JOIN   inventory   inv ON inv.product_id = oi.product_id
WHERE  o.status IN ('confirmed','preparing','in_production','ready')
ORDER BY o.id, oi.product_id;

\echo ''
\echo '── 8. Inventory ledger order entries ────────────────────'
SELECT
  il.id,
  il.movement_type,
  p.name     AS product_name,
  il.qty_change,
  il.balance_after,
  il.notes,
  il.created_at
FROM   inventory_ledger il
JOIN   products         p ON p.id = il.product_id
WHERE  il.movement_type IN ('order_dispatch','order_cancel')
ORDER BY il.created_at DESC
LIMIT  20;

\echo ''
\echo '── 9. Order subtotal trigger verification ───────────────'
-- Verify that orders.subtotal matches SUM of order_items.line_total
SELECT
  o.id,
  o.order_number,
  o.subtotal                         AS stored_subtotal,
  COALESCE(SUM(oi.line_total), 0)    AS calculated_subtotal,
  ABS(o.subtotal - COALESCE(SUM(oi.line_total),0)) < 0.01
                                     AS subtotals_match
FROM   orders o
LEFT   JOIN order_items oi ON oi.order_id = o.id
GROUP  BY o.id, o.order_number, o.subtotal
ORDER  BY o.id;

\echo ''
\echo '── 10. Edge case: orders with 0 items (should not exist) '
SELECT o.id, o.order_number, o.status
FROM   orders o
WHERE  NOT EXISTS (SELECT 1 FROM order_items oi WHERE oi.order_id = o.id);

\echo ''
\echo '── 11. Price integrity — unit_price must equal selling_price at order time'
-- After create: unit_price should match current product selling_price.
-- Note: legitimate divergence if selling_price was later updated.
SELECT
  oi.id,
  o.order_number,
  p.name             AS product_name,
  oi.unit_price      AS order_price,
  p.selling_price    AS current_price,
  oi.unit_price = p.selling_price AS prices_match
FROM   order_items oi
JOIN   orders      o ON o.id = oi.order_id
JOIN   products    p ON p.id = oi.product_id
ORDER  BY o.created_at DESC
LIMIT  20;

\echo ''
\echo '── VERIFICATION COMPLETE ─────────────────────────────────'
