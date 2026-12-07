-- ============================================================
-- Bakery Factory Management System
-- Seed Data v2 — Extended tables
-- IDEMPOTENT: safe to run multiple times.
-- Run AFTER schema.sql AND schema_v2.sql.
-- ============================================================

-- ─────────────────────────────────────────────────────────────
-- 1. ROLES (already seeded in schema_v2.sql, repeated here
--    with DO UPDATE in case descriptions need refreshing)
-- ─────────────────────────────────────────────────────────────
INSERT INTO roles (name, description, permissions) VALUES
    ('owner',
     'Factory owner — full access to all modules',
     ARRAY['dashboard:read','products:write','ingredients:write',
           'production:write','sales:write','expenses:write',
           'inventory:write','reports:read','users:write','settings:write']),
    ('manager',
     'Operations manager — read/write on operational modules',
     ARRAY['dashboard:read','products:read','ingredients:write',
           'production:write','sales:write','expenses:read',
           'inventory:write','reports:read']),
    ('accountant',
     'Finance — full access to expenses and reports',
     ARRAY['dashboard:read','expenses:write','reports:read','sales:read',
           'inventory:read']),
    ('operator',
     'Production floor operator',
     ARRAY['production:write','inventory:write'])
ON CONFLICT (name) DO UPDATE
    SET description = EXCLUDED.description,
        permissions = EXCLUDED.permissions;

-- Backfill role_id for the two seed users (owner + manager)
UPDATE users u
SET    role_id = r.id
FROM   roles r
WHERE  r.name = u.role
AND    u.role_id IS NULL;

-- ─────────────────────────────────────────────────────────────
-- 2. CATEGORIES
-- ─────────────────────────────────────────────────────────────
INSERT INTO categories (name, slug, description, sort_order) VALUES
    ('Breads',    'breads',    'All bread varieties — loaves, rolls, buns', 1),
    ('Biscuits',  'biscuits',  'Baked biscuits and cookies',                2),
    ('Savoury',   'savoury',   'Savoury baked goods — pav, khari, etc.',    3),
    ('Sweets',    'sweets',    'Sweet baked items — cakes, pastries',        4),
    ('Packaging', 'packaging', 'Packaging and consumable materials',         5)
ON CONFLICT (slug) DO UPDATE
    SET name        = EXCLUDED.name,
        description = EXCLUDED.description,
        sort_order  = EXCLUDED.sort_order;

-- Assign categories to products
UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'breads')
WHERE  name IN ('Bread', 'Bun', 'Pav') AND category_id IS NULL;

UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'biscuits')
WHERE  name = 'Biscuit' AND category_id IS NULL;

-- ─────────────────────────────────────────────────────────────
-- 3. SUPPLIERS
-- ─────────────────────────────────────────────────────────────
INSERT INTO suppliers
    (name, code, contact_person, phone, email, city, state, payment_terms, notes)
VALUES
    ('Annapurna Flour Mills',
     'SUP-001',
     'Ramesh Joshi',
     '+91-98765-11111',
     'sales@annapurnaflour.com',
     'Pune', 'Maharashtra',
     'Net 30',
     'Primary flour and grain supplier'),

    ('Sahyadri Dairy Pvt Ltd',
     'SUP-002',
     'Suresh Patil',
     '+91-98765-22222',
     'orders@sahyadridairy.com',
     'Nashik', 'Maharashtra',
     'Net 15',
     'Milk, butter, cream supplier'),

    ('Sunrise Edible Oils',
     'SUP-003',
     'Vinod Shah',
     '+91-98765-33333',
     'vinod@sunriseoils.com',
     'Mumbai', 'Maharashtra',
     'Immediate',
     'Refined sunflower and palm oil'),

    ('Sachin Spices & Supplies',
     'SUP-004',
     'Sachin Kulkarni',
     '+91-98765-44444',
     NULL,
     'Pune', 'Maharashtra',
     'Immediate',
     'Salt, yeast, baking powder, miscellaneous'),

    ('Pooja Packaging Solutions',
     'SUP-005',
     'Pooja Desai',
     '+91-98765-55555',
     'pooja@poojapack.com',
     'Pune', 'Maharashtra',
     'Net 7',
     'Bread bags, biscuit boxes, labelling material'),

    ('Opening Stock Supplier',
     'SUP-SEED',
     NULL, NULL, NULL,
     NULL, NULL,
     'Immediate',
     'Auto-created for seed data')
ON CONFLICT (code) DO UPDATE
    SET name           = EXCLUDED.name,
        contact_person = EXCLUDED.contact_person,
        phone          = EXCLUDED.phone,
        email          = EXCLUDED.email,
        city           = EXCLUDED.city,
        state          = EXCLUDED.state,
        payment_terms  = EXCLUDED.payment_terms,
        notes          = EXCLUDED.notes;

-- Link existing purchases to the seed supplier
UPDATE ingredient_purchases ip
SET    supplier_id = s.id
FROM   suppliers s
WHERE  s.code = 'SUP-SEED'
AND    ip.supplier_id IS NULL;

-- ─────────────────────────────────────────────────────────────
-- 4. INVENTORY — ensure a row exists for every product
-- ─────────────────────────────────────────────────────────────
INSERT INTO inventory (product_id, reorder_level, max_capacity)
SELECT p.id, 10, 500
FROM   products p
WHERE  NOT EXISTS (
    SELECT 1 FROM inventory i WHERE i.product_id = p.id
);

-- Set seed quantities to reflect a small opening stock
-- (safe: only updates if still at 0)
UPDATE inventory inv
SET    quantity_available = v.qty
FROM  (VALUES
    ('Bread',   50.0),
    ('Bun',    200.0),
    ('Biscuit', 80.0),
    ('Pav',    150.0)
) AS v(pname, qty)
JOIN products p ON p.name = v.pname
WHERE  inv.product_id = p.id
AND    inv.quantity_available = 0;

-- Seed ledger entries for the opening stock
INSERT INTO inventory_ledger
    (product_id, qty_change, balance_after, movement_type, notes, created_at)
SELECT
    inv.product_id,
    inv.quantity_available,
    inv.quantity_available,
    'adjustment',
    'Opening stock — seed data',
    NOW()
FROM inventory inv
WHERE inv.quantity_available > 0
AND NOT EXISTS (
    SELECT 1 FROM inventory_ledger il
    WHERE  il.product_id      = inv.product_id
    AND    il.movement_type   = 'adjustment'
    AND    il.notes           = 'Opening stock — seed data'
);

-- ─────────────────────────────────────────────────────────────
-- 5. ORDERS — two sample orders for testing
-- ─────────────────────────────────────────────────────────────
-- Demo wholesale order (pending)
INSERT INTO orders
    (customer_name, customer_phone, customer_email,
     order_date, delivery_date, status, payment_status, payment_method, notes,
     created_by)
SELECT
    'Krishna Supermarket',
    '+91-98765-66666',
    'purchase@krishnamarket.com',
    CURRENT_DATE,
    CURRENT_DATE + 2,
    'confirmed',
    'unpaid',
    'bank_transfer',
    'Weekly wholesale order — regular customer',
    u.id
FROM users u
WHERE u.role = 'owner'
AND NOT EXISTS (
    SELECT 1 FROM orders WHERE customer_name = 'Krishna Supermarket'
    AND order_date = CURRENT_DATE
)
LIMIT 1;

-- Demo retail order (ready for dispatch)
INSERT INTO orders
    (customer_name, customer_phone,
     order_date, delivery_date, status, payment_status, payment_method, notes,
     created_by)
SELECT
    'Shivam Caterers',
    '+91-98765-77777',
    CURRENT_DATE,
    CURRENT_DATE + 1,
    'ready',
    'paid',
    'upi',
    'Catering order for event on ' || (CURRENT_DATE + 1)::TEXT,
    u.id
FROM users u
WHERE u.role = 'manager'
AND NOT EXISTS (
    SELECT 1 FROM orders WHERE customer_name = 'Shivam Caterers'
    AND order_date = CURRENT_DATE
)
LIMIT 1;

-- ─────────────────────────────────────────────────────────────
-- 6. ORDER ITEMS — line items for the two sample orders
-- ─────────────────────────────────────────────────────────────
-- Krishna Supermarket order items
INSERT INTO order_items (order_id, product_id, quantity, unit_price)
SELECT o.id, p.id, v.qty, v.price
FROM   orders o, products p,
       (VALUES
           ('Bread',    100, 32.00),
           ('Bun',      200, 9.00),
           ('Pav',       50, 18.00)
       ) AS v(pname, qty, price)
WHERE  o.customer_name = 'Krishna Supermarket'
AND    p.name          = v.pname
ON CONFLICT (order_id, product_id) DO NOTHING;

-- Shivam Caterers order items
INSERT INTO order_items (order_id, product_id, quantity, unit_price)
SELECT o.id, p.id, v.qty, v.price
FROM   orders o, products p,
       (VALUES
           ('Bread',    30, 33.00),
           ('Biscuit',  40, 23.00)
       ) AS v(pname, qty, price)
WHERE  o.customer_name = 'Shivam Caterers'
AND    p.name          = v.pname
ON CONFLICT (order_id, product_id) DO NOTHING;
