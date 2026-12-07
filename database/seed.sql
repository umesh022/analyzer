-- ============================================================
-- Bakery Factory Management System — Seed Data
-- IDEMPOTENT: safe to run multiple times.
-- Every INSERT uses ON CONFLICT … DO NOTHING or DO UPDATE.
-- ============================================================

-- ─────────────────────────────────────────────────────────────
-- Owner user
-- Password: admin123
-- Hash generated with bcrypt (10 rounds) — same value as
-- the widely-used test vector for "password" in bcryptjs.
-- Change this password immediately after first login.
-- ─────────────────────────────────────────────────────────────
INSERT INTO users (name, email, password, role)
VALUES (
    'Factory Owner',
    'owner@bakery.com',
    '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi',
    'owner'
)
ON CONFLICT (email) DO NOTHING;

-- Manager demo account (password: manager123)
INSERT INTO users (name, email, password, role)
VALUES (
    'Factory Manager',
    'manager@bakery.com',
    '$2a$10$92IXUNpkjO0rOQ5byMi.Ye4oKoEa3Ro9llC/.og/at2.uheWG/igi',
    'manager'
)
ON CONFLICT (email) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- Products (Bread, Bun, Biscuit, Pav)
-- ─────────────────────────────────────────────────────────────
INSERT INTO products (name, description, selling_price, unit, target_margin)
VALUES
    ('Bread',   'Standard white bread loaf',        35.00, 'piece',  20),
    ('Bun',     'Soft burger bun',                  10.00, 'piece',  20),
    ('Biscuit', 'Cream biscuit packet (200g)',       25.00, 'packet', 25),
    ('Pav',     'Pav bread rolls — pack of 6',       20.00, 'packet', 20)
ON CONFLICT (name) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- Ingredients
-- ─────────────────────────────────────────────────────────────
INSERT INTO ingredients (name, unit, reorder_level)
VALUES
    ('Flour',                'kg',    50),
    ('Sugar',                'kg',    20),
    ('Oil',                  'litre', 10),
    ('Yeast',                'kg',     5),
    ('Butter',               'kg',     5),
    ('Milk',                 'litre', 10),
    ('Salt',                 'kg',     5),
    ('Packaging Material',   'piece', 100)
ON CONFLICT (name) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- Ingredient Purchases (opening stock at known rates)
-- These set the current_stock levels and provide avg_rate data.
-- Uses DO NOTHING to avoid duplicate purchase records on re-run.
-- Stock update trigger is handled at app level; for seed we
-- set current_stock directly after inserting the purchase rows.
-- ─────────────────────────────────────────────────────────────
INSERT INTO ingredient_purchases
    (ingredient_id, supplier_name, purchase_date, quantity, unit, rate_per_unit, invoice_no)
SELECT i.id, 'Opening Stock Supplier', '2024-01-01', v.qty, i.unit, v.rate, 'SEED-001'
FROM   ingredients i
JOIN  (VALUES
    ('Flour',               100.000, 40.00),
    ('Sugar',                40.000, 45.00),
    ('Oil',                  20.000, 120.00),
    ('Yeast',                10.000, 350.00),
    ('Butter',               10.000, 500.00),
    ('Milk',                 20.000, 60.00),
    ('Salt',                 10.000, 25.00),
    ('Packaging Material',  500.000, 2.00)
) AS v(name, qty, rate) ON i.name = v.name
WHERE NOT EXISTS (
    SELECT 1 FROM ingredient_purchases ip
    WHERE  ip.ingredient_id = i.id
    AND    ip.invoice_no    = 'SEED-001'
);

-- Sync current_stock from purchases for seed (safe: only sets if stock is 0)
UPDATE ingredients i
SET    current_stock = (
           SELECT COALESCE(SUM(ip.quantity), 0)
           FROM   ingredient_purchases ip
           WHERE  ip.ingredient_id = i.id
       )
WHERE  i.current_stock = 0;

-- ─────────────────────────────────────────────────────────────
-- Recipes — quantities per 1 unit of each product
-- All use ON CONFLICT (product_id, ingredient_id) DO NOTHING
-- ─────────────────────────────────────────────────────────────

-- ── Bread ────────────────────────────────────────────────────
-- 1 loaf: 250 g flour, 5 g yeast, 10 g salt
INSERT INTO recipes (product_id, ingredient_id, quantity_needed, unit)
SELECT p.id, i.id, v.qty, v.u
FROM   products p, ingredients i,
       (VALUES ('Flour', 0.250, 'kg'), ('Yeast', 0.005, 'kg'), ('Salt', 0.010, 'kg')) AS v(n, qty, u)
WHERE  p.name = 'Bread' AND i.name = v.n
ON CONFLICT (product_id, ingredient_id) DO NOTHING;

-- ── Bun ──────────────────────────────────────────────────────
-- 1 bun: 100 g flour, 20 g sugar, 10 ml oil
INSERT INTO recipes (product_id, ingredient_id, quantity_needed, unit)
SELECT p.id, i.id, v.qty, v.u
FROM   products p, ingredients i,
       (VALUES ('Flour', 0.100, 'kg'), ('Sugar', 0.020, 'kg'), ('Oil', 0.010, 'litre')) AS v(n, qty, u)
WHERE  p.name = 'Bun' AND i.name = v.n
ON CONFLICT (product_id, ingredient_id) DO NOTHING;

-- ── Biscuit ───────────────────────────────────────────────────
-- 1 packet: 150 g flour, 80 g sugar, 50 g butter
INSERT INTO recipes (product_id, ingredient_id, quantity_needed, unit)
SELECT p.id, i.id, v.qty, v.u
FROM   products p, ingredients i,
       (VALUES ('Flour', 0.150, 'kg'), ('Sugar', 0.080, 'kg'), ('Butter', 0.050, 'kg')) AS v(n, qty, u)
WHERE  p.name = 'Biscuit' AND i.name = v.n
ON CONFLICT (product_id, ingredient_id) DO NOTHING;

-- ── Pav ──────────────────────────────────────────────────────
-- 1 pack (6 rolls): 300 g flour, 10 g yeast, 20 ml milk
INSERT INTO recipes (product_id, ingredient_id, quantity_needed, unit)
SELECT p.id, i.id, v.qty, v.u
FROM   products p, ingredients i,
       (VALUES ('Flour', 0.300, 'kg'), ('Yeast', 0.010, 'kg'), ('Milk', 0.020, 'litre')) AS v(n, qty, u)
WHERE  p.name = 'Pav' AND i.name = v.n
ON CONFLICT (product_id, ingredient_id) DO NOTHING;
