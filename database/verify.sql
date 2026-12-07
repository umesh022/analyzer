-- ============================================================
-- Bakery Factory Management System
-- Verification Queries — run after schema.sql, schema_v2.sql,
-- seed.sql, and seed_v2.sql to confirm everything is correct.
-- ============================================================

\echo ''
\echo '══════════════════════════════════════════════════════'
\echo ' BAKERY FACTORY — DATABASE VERIFICATION REPORT'
\echo '══════════════════════════════════════════════════════'

-- ─────────────────────────────────────────────────────────────
-- 1. TABLE INVENTORY: all expected tables present
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 1. TABLES ────────────────────────────────────────────'
SELECT
    table_name,
    CASE WHEN table_name IN (
        'users','roles','categories','products','ingredients',
        'ingredient_purchases','recipes','production_batches',
        'production_ingredient_usage','sales','product_returns',
        'expense_categories','expenses','labour_config',
        'seasonal_months','suppliers','inventory',
        'inventory_ledger','orders','order_items'
    ) THEN '✓ expected' ELSE '  extra' END AS status
FROM information_schema.tables
WHERE table_schema = 'public'
AND   table_type   = 'BASE TABLE'
ORDER BY table_name;

-- ─────────────────────────────────────────────────────────────
-- 2. ROW COUNTS: seed data loaded correctly
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 2. ROW COUNTS ────────────────────────────────────────'
SELECT 'users'                    AS tbl, COUNT(*) AS rows FROM users
UNION ALL
SELECT 'roles',                            COUNT(*) FROM roles
UNION ALL
SELECT 'categories',                       COUNT(*) FROM categories
UNION ALL
SELECT 'products',                         COUNT(*) FROM products
UNION ALL
SELECT 'ingredients',                      COUNT(*) FROM ingredients
UNION ALL
SELECT 'ingredient_purchases',             COUNT(*) FROM ingredient_purchases
UNION ALL
SELECT 'recipes',                          COUNT(*) FROM recipes
UNION ALL
SELECT 'suppliers',                        COUNT(*) FROM suppliers
UNION ALL
SELECT 'inventory',                        COUNT(*) FROM inventory
UNION ALL
SELECT 'inventory_ledger',                 COUNT(*) FROM inventory_ledger
UNION ALL
SELECT 'orders',                           COUNT(*) FROM orders
UNION ALL
SELECT 'order_items',                      COUNT(*) FROM order_items
UNION ALL
SELECT 'seasonal_months',                  COUNT(*) FROM seasonal_months
UNION ALL
SELECT 'labour_config',                    COUNT(*) FROM labour_config
UNION ALL
SELECT 'expense_categories',               COUNT(*) FROM expense_categories
ORDER BY tbl;

-- ─────────────────────────────────────────────────────────────
-- 3. FOREIGN KEYS: all FK constraints present
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 3. FOREIGN KEY CONSTRAINTS ───────────────────────────'
SELECT
    tc.table_name   AS from_table,
    kcu.column_name AS from_column,
    ccu.table_name  AS to_table,
    ccu.column_name AS to_column,
    rc.delete_rule
FROM information_schema.table_constraints  tc
JOIN information_schema.key_column_usage   kcu
     ON kcu.constraint_name = tc.constraint_name
     AND kcu.table_schema   = tc.table_schema
JOIN information_schema.referential_constraints rc
     ON rc.constraint_name  = tc.constraint_name
JOIN information_schema.constraint_column_usage ccu
     ON ccu.constraint_name = rc.unique_constraint_name
WHERE tc.constraint_type = 'FOREIGN KEY'
AND   tc.table_schema    = 'public'
ORDER BY from_table, from_column;

-- ─────────────────────────────────────────────────────────────
-- 4. INDEXES: all performance indexes present
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 4. INDEXES ───────────────────────────────────────────'
SELECT
    t.relname  AS table_name,
    i.relname  AS index_name,
    ix.indisunique AS is_unique,
    ix.indisprimary AS is_primary,
    array_agg(a.attname ORDER BY a.attnum) AS columns
FROM pg_index ix
JOIN pg_class t ON t.oid = ix.indrelid
JOIN pg_class i ON i.oid = ix.indexrelid
JOIN pg_attribute a ON a.attrelid = t.oid AND a.attnum = ANY(ix.indkey)
JOIN pg_namespace n ON n.oid = t.relnamespace
WHERE n.nspname = 'public'
AND   t.relkind = 'r'
GROUP BY t.relname, i.relname, ix.indisunique, ix.indisprimary
ORDER BY t.relname, i.relname;

-- ─────────────────────────────────────────────────────────────
-- 5. TRIGGERS: updated_at triggers attached
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 5. TRIGGERS ──────────────────────────────────────────'
SELECT
    t.tgname                        AS trigger_name,
    c.relname                       AS table_name,
    CASE t.tgtype & 2 WHEN 2 THEN 'BEFORE' ELSE 'AFTER' END AS timing,
    p.proname                       AS function_name
FROM pg_trigger t
JOIN pg_class   c ON c.oid = t.tgrelid
JOIN pg_proc    p ON p.oid = t.tgfoid
JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname  = 'public'
AND   NOT t.tgisinternal
ORDER BY c.relname, t.tgname;

-- ─────────────────────────────────────────────────────────────
-- 6. VIEWS: all views accessible
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 6. VIEWS ─────────────────────────────────────────────'
SELECT table_name AS view_name
FROM information_schema.views
WHERE table_schema = 'public'
ORDER BY table_name;

-- ─────────────────────────────────────────────────────────────
-- 7. CONSTRAINTS: check constraints are active
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 7. CHECK CONSTRAINTS ─────────────────────────────────'
SELECT
    tc.table_name,
    tc.constraint_name,
    cc.check_clause
FROM information_schema.table_constraints tc
JOIN information_schema.check_constraints cc
     ON cc.constraint_name = tc.constraint_name
WHERE tc.table_schema = 'public'
AND   tc.constraint_type = 'CHECK'
ORDER BY tc.table_name, tc.constraint_name;

-- ─────────────────────────────────────────────────────────────
-- 8. FUNCTIONAL TESTS: data integrity checks
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 8. FUNCTIONAL TESTS ──────────────────────────────────'

-- Test 8a: Every product has a recipe
\echo '  8a. Products with recipes:'
SELECT
    p.name,
    COUNT(r.id) AS recipe_ingredients,
    CASE WHEN COUNT(r.id) > 0 THEN '✓' ELSE '✗ MISSING RECIPE' END AS status
FROM products p
LEFT JOIN recipes r ON r.product_id = p.id
WHERE p.is_active = TRUE
GROUP BY p.name
ORDER BY p.name;

-- Test 8b: Every user has a role_id assigned
\echo '  8b. Users with role_id:'
SELECT
    name, email, role,
    CASE WHEN role_id IS NOT NULL THEN '✓' ELSE '✗ NULL role_id' END AS status
FROM users;

-- Test 8c: Every product has an inventory row
\echo '  8c. Products with inventory rows:'
SELECT
    p.name,
    COALESCE(i.quantity_available, -1) AS stock,
    CASE WHEN i.id IS NOT NULL THEN '✓' ELSE '✗ MISSING INVENTORY ROW' END AS status
FROM products p
LEFT JOIN inventory i ON i.product_id = p.id
WHERE p.is_active = TRUE
ORDER BY p.name;

-- Test 8d: Every product has a category
\echo '  8d. Products with categories:'
SELECT
    p.name,
    c.name AS category,
    CASE WHEN c.id IS NOT NULL THEN '✓' ELSE '✗ NULL category' END AS status
FROM products p
LEFT JOIN categories c ON c.id = p.category_id
WHERE p.is_active = TRUE
ORDER BY p.name;

-- Test 8e: Order subtotals are correct (trigger verification)
\echo '  8e. Order subtotal integrity:'
SELECT
    o.order_number,
    o.subtotal                                        AS stored_subtotal,
    COALESCE(SUM(oi.line_total), 0)                   AS calculated_subtotal,
    CASE WHEN ABS(o.subtotal - COALESCE(SUM(oi.line_total),0)) < 0.01
         THEN '✓ match' ELSE '✗ MISMATCH' END         AS status
FROM orders o
LEFT JOIN order_items oi ON oi.order_id = o.id
GROUP BY o.id, o.order_number, o.subtotal
ORDER BY o.order_number;

-- Test 8f: Ingredient stock matches purchases
\echo '  8f. Ingredient stock vs purchases:'
SELECT
    i.name,
    i.current_stock                               AS recorded_stock,
    COALESCE(SUM(ip.quantity), 0)                 AS total_purchased,
    CASE WHEN ABS(i.current_stock - COALESCE(SUM(ip.quantity),0)) < 0.001
         THEN '✓ match' ELSE '⚠ diverged (stock was consumed)' END AS status
FROM ingredients i
LEFT JOIN ingredient_purchases ip ON ip.ingredient_id = i.id
GROUP BY i.id, i.name, i.current_stock
ORDER BY i.name;

-- ─────────────────────────────────────────────────────────────
-- 9. BUSINESS VIEWS smoke test
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 9. VIEWS SMOKE TEST ──────────────────────────────────'

\echo '  v_inventory_status:'
SELECT product_name, quantity_available, stock_status FROM v_inventory_status;

\echo '  v_order_summary:'
SELECT order_number, customer_name, status, total_amount FROM v_order_summary;

\echo '  v_product_profitability:'
SELECT product_name, category, selling_price, avg_cost_per_unit, current_margin_pct
FROM   v_product_profitability;

-- ─────────────────────────────────────────────────────────────
-- 10. SEQUENCE HEALTH
-- ─────────────────────────────────────────────────────────────
\echo ''
\echo '── 10. SEQUENCE NEXT VALUES ─────────────────────────────'
SELECT
    sequence_name,
    start_value,
    last_value,
    increment_by
FROM information_schema.sequences
WHERE sequence_schema = 'public'
ORDER BY sequence_name;

\echo ''
\echo '══════════════════════════════════════════════════════'
\echo ' VERIFICATION COMPLETE'
\echo '══════════════════════════════════════════════════════'
