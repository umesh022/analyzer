-- ============================================================
-- Bakery Factory Management System — PostgreSQL Schema
-- IDEMPOTENT: safe to run multiple times on the same database.
--
-- Changes from original:
--  1. All CREATE TABLE  → CREATE TABLE IF NOT EXISTS
--  2. All CREATE INDEX  → CREATE INDEX IF NOT EXISTS
--  3. All CREATE VIEW   → CREATE OR REPLACE VIEW
--  4. expense_categories INSERTs use ON CONFLICT DO NOTHING
--  5. labour_config INSERT uses ON CONFLICT DO NOTHING
--  6. seasonal_months INSERTs rewritten with a subquery so that
--     generate_series() is a proper FROM source (fixes the
--     "argument of AND must not return a set" error in CASE WHEN).
-- ============================================================

-- Extension (already idempotent)
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- ─────────────────────────────────────────────────────────────
-- TABLE: users
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS users (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(100)  NOT NULL,
    email       VARCHAR(150)  UNIQUE NOT NULL,
    password    VARCHAR(255)  NOT NULL,
    role        VARCHAR(20)   NOT NULL DEFAULT 'manager'
                              CHECK (role IN ('owner', 'manager')),
    is_active   BOOLEAN       DEFAULT TRUE,
    created_at  TIMESTAMP     DEFAULT NOW(),
    updated_at  TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: products
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS products (
    id              SERIAL PRIMARY KEY,
    name            VARCHAR(100)  NOT NULL UNIQUE,
    description     TEXT,
    selling_price   NUMERIC(10,2) NOT NULL DEFAULT 0,
    unit            VARCHAR(20)   DEFAULT 'piece',
    is_active       BOOLEAN       DEFAULT TRUE,
    target_margin   NUMERIC(5,2)  DEFAULT 20.00,
    created_at      TIMESTAMP     DEFAULT NOW(),
    updated_at      TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: ingredients
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ingredients (
    id              SERIAL PRIMARY KEY,
    name            VARCHAR(100)  NOT NULL UNIQUE,
    unit            VARCHAR(20)   NOT NULL,
    current_stock   NUMERIC(12,3) DEFAULT 0,
    reorder_level   NUMERIC(12,3) DEFAULT 0,
    created_at      TIMESTAMP     DEFAULT NOW(),
    updated_at      TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: ingredient_purchases
-- Fix #1 – added IF NOT EXISTS
-- Note: GENERATED ALWAYS AS … STORED requires PostgreSQL ≥ 12
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS ingredient_purchases (
    id              SERIAL PRIMARY KEY,
    ingredient_id   INT           NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
    supplier_name   VARCHAR(150),
    purchase_date   DATE          NOT NULL,
    quantity        NUMERIC(12,3) NOT NULL CHECK (quantity > 0),
    unit            VARCHAR(20)   NOT NULL,
    rate_per_unit   NUMERIC(10,4) NOT NULL CHECK (rate_per_unit >= 0),
    total_cost      NUMERIC(12,2) GENERATED ALWAYS AS (quantity * rate_per_unit) STORED,
    invoice_no      VARCHAR(100),
    notes           TEXT,
    created_at      TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: recipes
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS recipes (
    id              SERIAL PRIMARY KEY,
    product_id      INT           NOT NULL REFERENCES products(id)    ON DELETE CASCADE,
    ingredient_id   INT           NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
    quantity_needed NUMERIC(12,4) NOT NULL CHECK (quantity_needed > 0),
    unit            VARCHAR(20)   NOT NULL,
    UNIQUE (product_id, ingredient_id)
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: production_batches
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS production_batches (
    id                SERIAL PRIMARY KEY,
    product_id        INT           NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    production_date   DATE          NOT NULL,
    quantity_produced NUMERIC(10,2) NOT NULL CHECK (quantity_produced > 0),
    ingredient_cost   NUMERIC(12,2) DEFAULT 0,
    labour_cost       NUMERIC(12,2) DEFAULT 0,
    total_cost        NUMERIC(12,2) DEFAULT 0,
    cost_per_unit     NUMERIC(10,4) DEFAULT 0,
    notes             TEXT,
    created_by        INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: production_ingredient_usage
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS production_ingredient_usage (
    id              SERIAL PRIMARY KEY,
    batch_id        INT           NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
    ingredient_id   INT           NOT NULL REFERENCES ingredients(id)        ON DELETE RESTRICT,
    quantity_used   NUMERIC(12,4) NOT NULL CHECK (quantity_used > 0),
    unit            VARCHAR(20)   NOT NULL,
    cost_at_time    NUMERIC(10,4) NOT NULL CHECK (cost_at_time >= 0)
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: sales
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS sales (
    id              SERIAL PRIMARY KEY,
    sale_date       DATE          NOT NULL,
    product_id      INT           NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity_sold   NUMERIC(10,2) NOT NULL CHECK (quantity_sold > 0),
    selling_price   NUMERIC(10,2) NOT NULL CHECK (selling_price >= 0),
    revenue         NUMERIC(12,2) GENERATED ALWAYS AS (quantity_sold * selling_price) STORED,
    customer_name   VARCHAR(150),
    invoice_no      VARCHAR(100),
    notes           TEXT,
    created_by      INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: product_returns
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS product_returns (
    id                SERIAL PRIMARY KEY,
    return_date       DATE          NOT NULL,
    sale_id           INT           REFERENCES sales(id)    ON DELETE SET NULL,
    product_id        INT           NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity_returned NUMERIC(10,2) NOT NULL CHECK (quantity_returned > 0),
    selling_price     NUMERIC(10,2) NOT NULL CHECK (selling_price >= 0),
    refund_amount     NUMERIC(12,2) GENERATED ALWAYS AS (quantity_returned * selling_price) STORED,
    reason            VARCHAR(255),
    notes             TEXT,
    created_by        INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: expense_categories
-- Fix #1 – added IF NOT EXISTS
-- Fix #4 – INSERT uses ON CONFLICT DO NOTHING (idempotent)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS expense_categories (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(100) NOT NULL UNIQUE,
    type        VARCHAR(20)  NOT NULL CHECK (type IN ('fixed', 'variable')),
    description TEXT
);

-- Seed reference data — ON CONFLICT DO NOTHING makes this safe to re-run
-- Fix #4: duplicate key on re-run now skipped instead of erroring
INSERT INTO expense_categories (name, type, description) VALUES
  ('Labour',         'fixed',    'Skilled worker wages ₹7,000/day'),
  ('Rent',           'fixed',    'Factory / shop rent'),
  ('Electricity',    'fixed',    'Power bill'),
  ('Ingredients',    'variable', 'Raw material purchases'),
  ('Maintenance',    'variable', 'Equipment maintenance'),
  ('Vehicle',        'variable', 'Delivery and transport'),
  ('Packaging',      'variable', 'Packaging materials'),
  ('Transportation', 'variable', 'Raw material transport'),
  ('Other',          'variable', 'Miscellaneous expenses')
ON CONFLICT (name) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- TABLE: expenses
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS expenses (
    id              SERIAL PRIMARY KEY,
    expense_date    DATE          NOT NULL,
    category_id     INT           NOT NULL REFERENCES expense_categories(id) ON DELETE RESTRICT,
    amount          NUMERIC(12,2) NOT NULL CHECK (amount >= 0),
    description     VARCHAR(255),
    is_auto         BOOLEAN       DEFAULT FALSE,
    created_by      INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMP     DEFAULT NOW()
);

-- ─────────────────────────────────────────────────────────────
-- TABLE: labour_config
-- Fix #1 – added IF NOT EXISTS
-- Fix #5 – INSERT uses ON CONFLICT DO NOTHING
--          (conflict target: effective_from which must be unique
--           for the guard to work — added UNIQUE constraint)
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS labour_config (
    id              SERIAL PRIMARY KEY,
    daily_rate      NUMERIC(10,2) NOT NULL DEFAULT 7000 CHECK (daily_rate > 0),
    effective_from  DATE          NOT NULL UNIQUE,   -- UNIQUE added for ON CONFLICT target
    effective_to    DATE,
    notes           TEXT,
    created_at      TIMESTAMP     DEFAULT NOW()
);

-- Fix #5: ON CONFLICT (effective_from) DO NOTHING makes re-runs safe
INSERT INTO labour_config (daily_rate, effective_from, notes)
VALUES (7000.00, '2024-01-01', 'Initial labour rate')
ON CONFLICT (effective_from) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- TABLE: seasonal_months
-- Fix #1 – added IF NOT EXISTS
-- ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS seasonal_months (
    id          SERIAL PRIMARY KEY,
    year        INT     NOT NULL,
    month       INT     NOT NULL CHECK (month BETWEEN 1 AND 12),
    is_active   BOOLEAN DEFAULT TRUE,
    UNIQUE (year, month)
);

-- ─────────────────────────────────────────────────────────────
-- Seed seasonal months for 2024 and 2025.
--
-- Fix #6 — THE CORE BUG:
--   Original broken code:
--     INSERT INTO seasonal_months (year, month, is_active)
--     SELECT 2024, generate_series(1,12),
--            CASE WHEN generate_series(1,12) BETWEEN 1 AND 5
--                 THEN TRUE ELSE FALSE END;
--
--   PostgreSQL error: "argument of AND must not return a set"
--   Root cause: generate_series() is a set-returning function (SRF).
--   When used TWICE in the same SELECT list, PostgreSQL tries to
--   evaluate it as a scalar inside the CASE expression — which is
--   illegal because BETWEEN internally uses AND, and AND cannot
--   accept a set on either side.
--
--   Fix: call generate_series() exactly ONCE as a proper FROM
--   source (using the alias syntax), then reference the alias
--   as a plain scalar column everywhere else.
-- ─────────────────────────────────────────────────────────────

-- 2024 seasonal config (months 1–5 = active, 6–12 = idle)
INSERT INTO seasonal_months (year, month, is_active)
SELECT
    2024,
    month_num,
    CASE WHEN month_num BETWEEN 1 AND 5 THEN TRUE ELSE FALSE END
FROM generate_series(1, 12) AS month_num
ON CONFLICT (year, month) DO NOTHING;

-- 2025 seasonal config
INSERT INTO seasonal_months (year, month, is_active)
SELECT
    2025,
    month_num,
    CASE WHEN month_num BETWEEN 1 AND 5 THEN TRUE ELSE FALSE END
FROM generate_series(1, 12) AS month_num
ON CONFLICT (year, month) DO NOTHING;

-- 2026 seasonal config
INSERT INTO seasonal_months (year, month, is_active)
SELECT
    2026,
    month_num,
    CASE WHEN month_num BETWEEN 1 AND 5 THEN TRUE ELSE FALSE END
FROM generate_series(1, 12) AS month_num
ON CONFLICT (year, month) DO NOTHING;

-- ─────────────────────────────────────────────────────────────
-- VIEWS
-- Fix #2 – CREATE OR REPLACE VIEW (idempotent)
-- ─────────────────────────────────────────────────────────────

-- Inventory dashboard view
CREATE OR REPLACE VIEW inventory_status AS
SELECT
    i.id,
    i.name,
    i.unit,
    i.current_stock,
    i.reorder_level,
    COALESCE(
        SUM(ip.total_cost) / NULLIF(SUM(ip.quantity), 0),
        0
    )                                                          AS avg_rate,
    CASE
        WHEN i.current_stock <= i.reorder_level THEN TRUE
        ELSE FALSE
    END                                                        AS needs_reorder
FROM ingredients i
LEFT JOIN ingredient_purchases ip ON ip.ingredient_id = i.id
GROUP BY i.id, i.name, i.unit, i.current_stock, i.reorder_level;

-- Monthly revenue summary view
CREATE OR REPLACE VIEW monthly_summary AS
SELECT
    DATE_TRUNC('month', sale_date) AS month,
    SUM(revenue)                   AS total_revenue
FROM sales
GROUP BY DATE_TRUNC('month', sale_date);

-- ─────────────────────────────────────────────────────────────
-- INDEXES
-- Fix #3 – CREATE INDEX IF NOT EXISTS (idempotent)
-- ─────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_sales_date
    ON sales(sale_date);

CREATE INDEX IF NOT EXISTS idx_sales_product
    ON sales(product_id);

CREATE INDEX IF NOT EXISTS idx_production_date
    ON production_batches(production_date);

CREATE INDEX IF NOT EXISTS idx_production_product
    ON production_batches(product_id);

CREATE INDEX IF NOT EXISTS idx_expenses_date
    ON expenses(expense_date);

CREATE INDEX IF NOT EXISTS idx_purchases_date
    ON ingredient_purchases(purchase_date);

CREATE INDEX IF NOT EXISTS idx_purchases_ingredient
    ON ingredient_purchases(ingredient_id);

CREATE INDEX IF NOT EXISTS idx_returns_date
    ON product_returns(return_date);

CREATE INDEX IF NOT EXISTS idx_returns_product
    ON product_returns(product_id);

CREATE INDEX IF NOT EXISTS idx_seasonal_year
    ON seasonal_months(year);
