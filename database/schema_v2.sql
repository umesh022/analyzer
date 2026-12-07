-- ============================================================
-- Bakery Factory Management System
-- Schema v2 — Production-Ready Extended Database Layer
-- PostgreSQL ≥ 14
--
-- This file is ADDITIVE: it extends schema.sql (v1) with:
--   • roles            — normalised role definitions
--   • categories       — product categories
--   • suppliers        — supplier master (replaces free-text supplier_name)
--   • inventory        — finished-goods stock per product
--   • orders           — customer / wholesale orders
--   • order_items      — line items for each order
--
-- v1 tables (users, products, ingredients, recipes,
--   production_batches, sales, expenses, etc.) are modified
--   only by adding FK columns or constraints; no v1 data is lost.
--
-- IDEMPOTENT: safe to run multiple times.
-- ============================================================

-- ─────────────────────────────────────────────────────────────
-- EXTENSION
-- ─────────────────────────────────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS pg_trgm;   -- trigram index for name searches

-- ─────────────────────────────────────────────────────────────
-- SHARED TRIGGER FUNCTION
-- Automatically sets updated_at = NOW() on every UPDATE.
-- Applied to every table that has an updated_at column.
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION fn_set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;

-- ─────────────────────────────────────────────────────────────
-- HELPER: attach the updated_at trigger to a table if it does
-- not already exist (idempotent trigger creation).
-- Usage: SELECT add_updated_at_trigger('table_name');
-- ─────────────────────────────────────────────────────────────
CREATE OR REPLACE FUNCTION add_updated_at_trigger(tbl TEXT)
RETURNS VOID LANGUAGE plpgsql AS $$
DECLARE
    trig_name TEXT := 'trg_' || tbl || '_updated_at';
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_trigger t
        JOIN   pg_class c ON c.oid = t.tgrelid
        WHERE  c.relname = tbl
        AND    t.tgname  = trig_name
    ) THEN
        EXECUTE format(
            'CREATE TRIGGER %I
             BEFORE UPDATE ON %I
             FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at()',
            trig_name, tbl
        );
    END IF;
END;
$$;


-- ══════════════════════════════════════════════════════════════
-- 1. ROLES
-- Normalised role definitions referenced by users.role_id.
-- Keeps the legacy users.role VARCHAR column for backward
-- compatibility with existing Node.js code; role_id is additive.
-- ══════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS roles (
    id          SERIAL       PRIMARY KEY,
    name        VARCHAR(50)  NOT NULL UNIQUE,
    description TEXT,
    -- Permissions stored as a string array for simplicity;
    -- replace with a permissions table for fine-grained RBAC.
    permissions TEXT[]       NOT NULL DEFAULT '{}',
    is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP    NOT NULL DEFAULT NOW()
);

SELECT add_updated_at_trigger('roles');

-- Seed built-in roles (idempotent)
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
     'Finance — read-only on most modules, full access to expenses/reports',
     ARRAY['dashboard:read','expenses:write','reports:read','sales:read',
           'inventory:read']),
    ('operator',
     'Production floor — production and inventory only',
     ARRAY['production:write','inventory:write'])
ON CONFLICT (name) DO UPDATE
    SET description = EXCLUDED.description,
        permissions = EXCLUDED.permissions;

-- Add role_id FK column to users (additive — does not remove role VARCHAR)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE  table_name = 'users' AND column_name = 'role_id'
    ) THEN
        ALTER TABLE users ADD COLUMN role_id INT REFERENCES roles(id) ON DELETE RESTRICT;

        -- Back-fill role_id from the existing role VARCHAR
        UPDATE users u
        SET    role_id = r.id
        FROM   roles r
        WHERE  r.name = u.role;
    END IF;
END;
$$;

-- Index
CREATE INDEX IF NOT EXISTS idx_users_role_id ON users(role_id);


-- ══════════════════════════════════════════════════════════════
-- 2. CATEGORIES
-- Hierarchical product categories (supports one level of
-- parent/child nesting via parent_id self-reference).
-- ══════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS categories (
    id          SERIAL        PRIMARY KEY,
    name        VARCHAR(100)  NOT NULL,
    slug        VARCHAR(120)  NOT NULL UNIQUE,   -- URL-safe identifier
    parent_id   INT           REFERENCES categories(id) ON DELETE RESTRICT,
    description TEXT,
    is_active   BOOLEAN       NOT NULL DEFAULT TRUE,
    sort_order  INT           NOT NULL DEFAULT 0,
    created_at  TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP     NOT NULL DEFAULT NOW(),
    CONSTRAINT  chk_no_self_parent CHECK (parent_id <> id)
);

SELECT add_updated_at_trigger('categories');

-- Seed bakery product categories
INSERT INTO categories (name, slug, description) VALUES
    ('Breads',    'breads',    'All bread varieties — loaves, rolls, buns'),
    ('Biscuits',  'biscuits',  'Baked biscuits and cookies'),
    ('Savoury',   'savoury',   'Savoury baked goods — pav, khari, etc.'),
    ('Sweets',    'sweets',    'Sweet baked items — cakes, pastries'),
    ('Packaging', 'packaging', 'Packaging and consumable materials')
ON CONFLICT (slug) DO UPDATE
    SET name        = EXCLUDED.name,
        description = EXCLUDED.description;

-- Indexes
CREATE INDEX IF NOT EXISTS idx_categories_parent    ON categories(parent_id);
CREATE INDEX IF NOT EXISTS idx_categories_slug      ON categories(slug);
CREATE INDEX IF NOT EXISTS idx_categories_active    ON categories(is_active);

-- Add category_id FK to products (additive)
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE  table_name = 'products' AND column_name = 'category_id'
    ) THEN
        ALTER TABLE products ADD COLUMN category_id INT REFERENCES categories(id) ON DELETE SET NULL;
    END IF;
END;
$$;

-- Back-fill category_id for the four seed products
UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'breads')
WHERE  name IN ('Bread', 'Bun', 'Pav') AND category_id IS NULL;

UPDATE products SET category_id = (SELECT id FROM categories WHERE slug = 'biscuits')
WHERE  name = 'Biscuit' AND category_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_products_category ON products(category_id);


-- ══════════════════════════════════════════════════════════════
-- 3. SUPPLIERS
-- Supplier master — replaces the free-text supplier_name column
-- on ingredient_purchases with a proper FK reference.
-- ══════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS suppliers (
    id              SERIAL        PRIMARY KEY,
    name            VARCHAR(150)  NOT NULL,
    code            VARCHAR(30)   UNIQUE,          -- internal supplier code
    contact_person  VARCHAR(100),
    phone           VARCHAR(30),
    email           VARCHAR(150),
    address         TEXT,
    city            VARCHAR(80),
    state           VARCHAR(80),
    pincode         VARCHAR(10),
    gst_number      VARCHAR(20),                   -- GST/tax registration
    payment_terms   VARCHAR(100)  DEFAULT 'Immediate',
    is_active       BOOLEAN       NOT NULL DEFAULT TRUE,
    notes           TEXT,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP     NOT NULL DEFAULT NOW()
);

SELECT add_updated_at_trigger('suppliers');

-- Indexes
CREATE INDEX IF NOT EXISTS idx_suppliers_name     ON suppliers(name);
CREATE INDEX IF NOT EXISTS idx_suppliers_code     ON suppliers(code);
CREATE INDEX IF NOT EXISTS idx_suppliers_active   ON suppliers(is_active);
-- Trigram index for fuzzy name searches
CREATE INDEX IF NOT EXISTS idx_suppliers_name_trgm
    ON suppliers USING gin(name gin_trgm_ops);

-- Seed a default supplier to satisfy the FK on existing purchase rows
INSERT INTO suppliers (name, code, notes) VALUES
    ('Opening Stock Supplier', 'SUP-SEED', 'Auto-created for seed data')
ON CONFLICT (code) DO NOTHING;

-- Add supplier_id FK to ingredient_purchases (additive)
-- supplier_name VARCHAR is kept for backward compat but FK is preferred.
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE  table_name = 'ingredient_purchases' AND column_name = 'supplier_id'
    ) THEN
        ALTER TABLE ingredient_purchases
            ADD COLUMN supplier_id INT REFERENCES suppliers(id) ON DELETE RESTRICT;
    END IF;
END;
$$;

-- Back-fill supplier_id for existing rows that matched the seed supplier
UPDATE ingredient_purchases ip
SET    supplier_id = s.id
FROM   suppliers s
WHERE  s.name = ip.supplier_name
AND    ip.supplier_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_purchases_supplier ON ingredient_purchases(supplier_id);


-- ══════════════════════════════════════════════════════════════
-- 4. INVENTORY  (finished-goods stock)
-- Tracks the quantity of finished products currently available
-- for sale. Distinct from ingredients (raw material stock).
-- Updated by production (+) and sales/order fulfilment (-).
-- ══════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS inventory (
    id                  SERIAL        PRIMARY KEY,
    product_id          INT           NOT NULL UNIQUE REFERENCES products(id) ON DELETE RESTRICT,
    -- Current available quantity
    quantity_available  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (quantity_available >= 0),
    -- Minimum stock level before alert is raised
    reorder_level       NUMERIC(12,2) NOT NULL DEFAULT 0,
    -- Maximum stock the factory can hold (capacity cap)
    max_capacity        NUMERIC(12,2),
    -- Last time stock was physically counted (stocktake)
    last_stocktake_at   TIMESTAMP,
    last_updated_by     INT           REFERENCES users(id) ON DELETE SET NULL,
    notes               TEXT,
    created_at          TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMP     NOT NULL DEFAULT NOW()
);

SELECT add_updated_at_trigger('inventory');

-- ── Inventory Ledger: every stock movement is recorded ──────────────────────
-- Provides a full audit trail: production in, sales out, adjustments.
CREATE TABLE IF NOT EXISTS inventory_ledger (
    id              SERIAL        PRIMARY KEY,
    product_id      INT           NOT NULL REFERENCES products(id)   ON DELETE RESTRICT,
    -- Positive = stock in, Negative = stock out
    qty_change      NUMERIC(12,2) NOT NULL,
    balance_after   NUMERIC(12,2) NOT NULL,
    movement_type   VARCHAR(30)   NOT NULL
                    CHECK (movement_type IN (
                        'production',    -- batch produced
                        'sale',          -- sold via sales table
                        'order_dispatch',-- dispatched on an order
                        'return_in',     -- customer return adds stock back
                        'adjustment',    -- manual stocktake correction
                        'wastage'        -- spoilage / damaged goods
                    )),
    reference_id    INT,           -- FK to production_batches / sales / orders id
    reference_table VARCHAR(50),   -- name of the referenced table
    notes           TEXT,
    created_by      INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW()
    -- No updated_at: ledger rows are immutable once written
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_inventory_product     ON inventory(product_id);
CREATE INDEX IF NOT EXISTS idx_inventory_reorder     ON inventory(quantity_available) WHERE quantity_available <= reorder_level;
CREATE INDEX IF NOT EXISTS idx_inv_ledger_product    ON inventory_ledger(product_id);
CREATE INDEX IF NOT EXISTS idx_inv_ledger_type       ON inventory_ledger(movement_type);
CREATE INDEX IF NOT EXISTS idx_inv_ledger_created    ON inventory_ledger(created_at);
CREATE INDEX IF NOT EXISTS idx_inv_ledger_ref        ON inventory_ledger(reference_table, reference_id);

-- Seed inventory rows for the four products (qty = 0 until production runs)
INSERT INTO inventory (product_id, reorder_level)
SELECT p.id, 10
FROM   products p
WHERE  NOT EXISTS (SELECT 1 FROM inventory i WHERE i.product_id = p.id);


-- ══════════════════════════════════════════════════════════════
-- 5. ORDERS  (customer / wholesale purchase orders)
-- Represents an order placed by a customer or wholesale buyer.
-- Line items are stored in order_items.
-- ══════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS orders (
    id              SERIAL        PRIMARY KEY,
    order_number    VARCHAR(30)   NOT NULL UNIQUE,   -- human-readable ORD-2024-00001
    order_date      DATE          NOT NULL DEFAULT CURRENT_DATE,
    -- Delivery / required-by date
    delivery_date   DATE,

    -- Customer information (denormalised for speed; no customer table required)
    customer_name   VARCHAR(150)  NOT NULL,
    customer_phone  VARCHAR(30),
    customer_email  VARCHAR(150),
    customer_address TEXT,

    -- Order lifecycle
    status          VARCHAR(20)   NOT NULL DEFAULT 'pending'
                    CHECK (status IN (
                        'pending',      -- received, not confirmed
                        'confirmed',    -- accepted by factory
                        'in_production',-- being manufactured
                        'ready',        -- packed, awaiting dispatch
                        'dispatched',   -- sent to customer
                        'delivered',    -- confirmed delivered
                        'cancelled',    -- cancelled before dispatch
                        'returned'      -- returned after delivery
                    )),

    -- Financials
    subtotal        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount_pct    NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
    discount_amt    NUMERIC(12,2) GENERATED ALWAYS AS
                    (ROUND(subtotal * discount_pct / 100, 2)) STORED,
    tax_pct         NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (tax_pct >= 0),
    tax_amt         NUMERIC(12,2) GENERATED ALWAYS AS
                    (ROUND((subtotal - ROUND(subtotal * discount_pct / 100, 2)) * tax_pct / 100, 2)) STORED,
    total_amount    NUMERIC(12,2) GENERATED ALWAYS AS
                    (subtotal
                     - ROUND(subtotal * discount_pct / 100, 2)
                     + ROUND((subtotal - ROUND(subtotal * discount_pct / 100, 2)) * tax_pct / 100, 2)
                    ) STORED,

    payment_status  VARCHAR(20)   NOT NULL DEFAULT 'unpaid'
                    CHECK (payment_status IN ('unpaid','partial','paid','refunded')),
    payment_method  VARCHAR(30),   -- cash, upi, bank_transfer, credit

    notes           TEXT,
    created_by      INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP     NOT NULL DEFAULT NOW()
);

SELECT add_updated_at_trigger('orders');

-- Indexes
CREATE INDEX IF NOT EXISTS idx_orders_date          ON orders(order_date);
CREATE INDEX IF NOT EXISTS idx_orders_status        ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_payment       ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_delivery      ON orders(delivery_date);
CREATE INDEX IF NOT EXISTS idx_orders_customer_name ON orders USING gin(customer_name gin_trgm_ops);
CREATE INDEX IF NOT EXISTS idx_orders_number        ON orders(order_number);

-- ── Order number sequence generator ──────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS seq_order_number START 1;

CREATE OR REPLACE FUNCTION generate_order_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.order_number IS NULL OR NEW.order_number = '' THEN
        NEW.order_number := 'ORD-' || TO_CHAR(NOW(), 'YYYY') || '-'
                            || LPAD(NEXTVAL('seq_order_number')::TEXT, 5, '0');
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_number ON orders;
CREATE TRIGGER trg_orders_number
    BEFORE INSERT ON orders
    FOR EACH ROW EXECUTE FUNCTION generate_order_number();


-- ══════════════════════════════════════════════════════════════
-- 6. ORDER ITEMS  (line items for each order)
-- One row per product per order.
-- ══════════════════════════════════════════════════════════════
CREATE TABLE IF NOT EXISTS order_items (
    id              SERIAL        PRIMARY KEY,
    order_id        INT           NOT NULL REFERENCES orders(id)   ON DELETE CASCADE,
    product_id      INT           NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity        NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
    unit_price      NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
    -- Stored computed columns: locked in at order time
    line_total      NUMERIC(12,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
    -- Quantity fulfilled so far (can be less than quantity if partial dispatch)
    qty_dispatched  NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (qty_dispatched >= 0),
    notes           TEXT,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    UNIQUE (order_id, product_id)
);

SELECT add_updated_at_trigger('order_items');

-- Indexes
CREATE INDEX IF NOT EXISTS idx_order_items_order   ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);

-- ── Trigger: recalculate orders.subtotal when items change ───────────────────
CREATE OR REPLACE FUNCTION fn_sync_order_subtotal()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
    UPDATE orders
    SET    subtotal = (
               SELECT COALESCE(SUM(line_total), 0)
               FROM   order_items
               WHERE  order_id = COALESCE(NEW.order_id, OLD.order_id)
           )
    WHERE  id = COALESCE(NEW.order_id, OLD.order_id);
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_items_subtotal ON order_items;
CREATE TRIGGER trg_order_items_subtotal
    AFTER INSERT OR UPDATE OR DELETE ON order_items
    FOR EACH ROW EXECUTE FUNCTION fn_sync_order_subtotal();


-- ══════════════════════════════════════════════════════════════
-- PRODUCTION BATCHES — add updated_at (was missing in v1)
-- ══════════════════════════════════════════════════════════════
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE  table_name = 'production_batches' AND column_name = 'updated_at'
    ) THEN
        ALTER TABLE production_batches
            ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT NOW();
    END IF;
END;
$$;
SELECT add_updated_at_trigger('production_batches');


-- ══════════════════════════════════════════════════════════════
-- ATTACH updated_at TRIGGERS TO EXISTING V1 TABLES
-- ══════════════════════════════════════════════════════════════
SELECT add_updated_at_trigger('users');
SELECT add_updated_at_trigger('products');
SELECT add_updated_at_trigger('ingredients');


-- ══════════════════════════════════════════════════════════════
-- VIEWS
-- ══════════════════════════════════════════════════════════════

-- v2 inventory view — finished-goods stock with reorder status
CREATE OR REPLACE VIEW v_inventory_status AS
SELECT
    i.product_id,
    p.name                                                AS product_name,
    p.unit,
    i.quantity_available,
    i.reorder_level,
    i.max_capacity,
    CASE
        WHEN i.quantity_available = 0                    THEN 'out_of_stock'
        WHEN i.quantity_available <= i.reorder_level     THEN 'low_stock'
        WHEN i.max_capacity IS NOT NULL
         AND i.quantity_available >= i.max_capacity * 0.9 THEN 'near_capacity'
        ELSE 'healthy'
    END                                                   AS stock_status,
    i.last_stocktake_at,
    i.updated_at                                          AS last_updated
FROM inventory i
JOIN products p ON p.id = i.product_id;

-- v2 order summary view
CREATE OR REPLACE VIEW v_order_summary AS
SELECT
    o.id,
    o.order_number,
    o.order_date,
    o.delivery_date,
    o.customer_name,
    o.status,
    o.payment_status,
    o.total_amount,
    COUNT(oi.id)        AS total_line_items,
    SUM(oi.quantity)    AS total_units_ordered,
    SUM(oi.qty_dispatched) AS total_units_dispatched,
    u.name              AS created_by_name
FROM orders o
LEFT JOIN order_items oi ON oi.order_id = o.id
LEFT JOIN users u        ON u.id        = o.created_by
GROUP BY o.id, o.order_number, o.order_date, o.delivery_date,
         o.customer_name, o.status, o.payment_status,
         o.total_amount, u.name;

-- v2 product profitability view
CREATE OR REPLACE VIEW v_product_profitability AS
SELECT
    p.id                                                  AS product_id,
    p.name                                                AS product_name,
    c.name                                                AS category,
    p.selling_price,
    p.target_margin,
    COALESCE(AVG(pb.cost_per_unit), 0)                   AS avg_cost_per_unit,
    CASE
        WHEN COALESCE(AVG(pb.cost_per_unit), 0) > 0
        THEN ROUND(
              (p.selling_price - AVG(pb.cost_per_unit)) / p.selling_price * 100,
              2)
        ELSE 0
    END                                                   AS current_margin_pct,
    COALESCE(SUM(s.revenue), 0)                           AS ytd_revenue,
    inv.quantity_available                                AS stock_available
FROM products p
LEFT JOIN categories c ON c.id = p.category_id
LEFT JOIN production_batches pb ON pb.product_id = p.id
    AND EXTRACT(year FROM pb.production_date) = EXTRACT(year FROM NOW())
LEFT JOIN sales s ON s.product_id = p.id
    AND EXTRACT(year FROM s.sale_date) = EXTRACT(year FROM NOW())
LEFT JOIN inventory inv ON inv.product_id = p.id
WHERE p.is_active = TRUE
GROUP BY p.id, p.name, c.name, p.selling_price,
         p.target_margin, inv.quantity_available;
