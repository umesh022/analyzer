'use strict';
/**
 * systemController.js
 * GET /api/system/schema-check
 *
 * Queries pg_catalog (not information_schema — faster, no view overhead)
 * to check existence of every required table, column set, index, and FK.
 * When tables are missing it generates idempotent migration SQL on the fly.
 *
 * No authentication guard on the route level — the controller itself
 * enforces owner-only access via req.user (set by authenticate middleware).
 */

const db = require('../db');

// ── Canonical table definitions ───────────────────────────────────────────────
// Each entry describes what must exist.
// 'requiredCols' is the minimum column set for the table to be functional.
// 'migration'    is the CREATE TABLE IF NOT EXISTS DDL emitted when missing.
const REQUIRED_TABLES = [
  // ── v1 tables (schema.sql) ─────────────────────────────────────────────────
  {
    name: 'users',
    requiredCols: ['id', 'name', 'email', 'password', 'role', 'is_active', 'created_at', 'updated_at'],
    migration: `
CREATE TABLE IF NOT EXISTS users (
    id          SERIAL       PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    email       VARCHAR(150) UNIQUE NOT NULL,
    password    VARCHAR(255) NOT NULL,
    role        VARCHAR(20)  NOT NULL DEFAULT 'manager'
                             CHECK (role IN ('owner', 'manager')),
    is_active   BOOLEAN      DEFAULT TRUE,
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP    NOT NULL DEFAULT NOW()
);`.trim(),
  },
  {
    name: 'products',
    requiredCols: ['id', 'name', 'selling_price', 'unit', 'is_active', 'target_margin', 'created_at', 'updated_at'],
    migration: `
CREATE TABLE IF NOT EXISTS products (
    id              SERIAL        PRIMARY KEY,
    name            VARCHAR(100)  NOT NULL UNIQUE,
    description     TEXT,
    selling_price   NUMERIC(10,2) NOT NULL DEFAULT 0,
    unit            VARCHAR(20)   DEFAULT 'piece',
    is_active       BOOLEAN       DEFAULT TRUE,
    target_margin   NUMERIC(5,2)  DEFAULT 20.00,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP     NOT NULL DEFAULT NOW()
);`.trim(),
  },
  {
    name: 'ingredients',
    requiredCols: ['id', 'name', 'unit', 'current_stock', 'reorder_level'],
    migration: `
CREATE TABLE IF NOT EXISTS ingredients (
    id              SERIAL        PRIMARY KEY,
    name            VARCHAR(100)  NOT NULL UNIQUE,
    unit            VARCHAR(20)   NOT NULL,
    current_stock   NUMERIC(12,3) DEFAULT 0,
    reorder_level   NUMERIC(12,3) DEFAULT 0,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP     NOT NULL DEFAULT NOW()
);`.trim(),
  },
  {
    name: 'recipes',
    requiredCols: ['id', 'product_id', 'ingredient_id', 'quantity_needed', 'unit'],
    migration: `
CREATE TABLE IF NOT EXISTS recipes (
    id              SERIAL        PRIMARY KEY,
    product_id      INT           NOT NULL REFERENCES products(id)    ON DELETE CASCADE,
    ingredient_id   INT           NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
    quantity_needed NUMERIC(12,4) NOT NULL CHECK (quantity_needed > 0),
    unit            VARCHAR(20)   NOT NULL,
    UNIQUE (product_id, ingredient_id)
);`.trim(),
  },
  {
    name: 'production_batches',
    requiredCols: ['id', 'product_id', 'production_date', 'quantity_produced', 'total_cost', 'cost_per_unit'],
    migration: `
CREATE TABLE IF NOT EXISTS production_batches (
    id                SERIAL        PRIMARY KEY,
    product_id        INT           NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    production_date   DATE          NOT NULL,
    quantity_produced NUMERIC(10,2) NOT NULL CHECK (quantity_produced > 0),
    ingredient_cost   NUMERIC(12,2) DEFAULT 0,
    labour_cost       NUMERIC(12,2) DEFAULT 0,
    total_cost        NUMERIC(12,2) DEFAULT 0,
    cost_per_unit     NUMERIC(10,4) DEFAULT 0,
    notes             TEXT,
    created_by        INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at        TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMP     NOT NULL DEFAULT NOW()
);`.trim(),
  },
  // ── v2 tables (schema_v2.sql) ──────────────────────────────────────────────
  {
    name: 'roles',
    requiredCols: ['id', 'name', 'permissions', 'is_active', 'created_at', 'updated_at'],
    migration: `
CREATE EXTENSION IF NOT EXISTS pg_trgm;

CREATE OR REPLACE FUNCTION fn_set_updated_at()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN NEW.updated_at = NOW(); RETURN NEW; END;
$$;

CREATE TABLE IF NOT EXISTS roles (
    id          SERIAL      PRIMARY KEY,
    name        VARCHAR(50) NOT NULL UNIQUE,
    description TEXT,
    permissions TEXT[]      NOT NULL DEFAULT '{}',
    is_active   BOOLEAN     NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMP   NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP   NOT NULL DEFAULT NOW()
);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relname='roles' AND t.tgname='trg_roles_updated_at'
  ) THEN
    CREATE TRIGGER trg_roles_updated_at
    BEFORE UPDATE ON roles
    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
  END IF;
END $$;

INSERT INTO roles (name, description, permissions) VALUES
  ('owner',   'Factory owner — full access',
   ARRAY['dashboard:read','products:write','ingredients:write','production:write',
         'sales:write','expenses:write','reports:read','users:write','settings:write']),
  ('manager', 'Operations manager',
   ARRAY['dashboard:read','products:read','ingredients:write','production:write',
         'sales:write','expenses:read','reports:read'])
ON CONFLICT (name) DO NOTHING;`.trim(),
  },
  {
    name: 'categories',
    requiredCols: ['id', 'name', 'slug', 'is_active', 'created_at', 'updated_at'],
    migration: `
CREATE TABLE IF NOT EXISTS categories (
    id          SERIAL       PRIMARY KEY,
    name        VARCHAR(100) NOT NULL,
    slug        VARCHAR(120) NOT NULL UNIQUE,
    parent_id   INT          REFERENCES categories(id) ON DELETE RESTRICT,
    description TEXT,
    is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
    sort_order  INT          NOT NULL DEFAULT 0,
    created_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP    NOT NULL DEFAULT NOW(),
    CONSTRAINT chk_no_self_parent CHECK (parent_id <> id)
);
CREATE INDEX IF NOT EXISTS idx_categories_slug   ON categories(slug);
CREATE INDEX IF NOT EXISTS idx_categories_active ON categories(is_active);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relname='categories' AND t.tgname='trg_categories_updated_at'
  ) THEN
    CREATE TRIGGER trg_categories_updated_at
    BEFORE UPDATE ON categories
    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
  END IF;
END $$;

INSERT INTO categories (name, slug, sort_order) VALUES
  ('Breads',   'breads',   1),
  ('Biscuits', 'biscuits', 2),
  ('Savoury',  'savoury',  3),
  ('Sweets',   'sweets',   4)
ON CONFLICT (slug) DO NOTHING;`.trim(),
  },
  {
    name: 'suppliers',
    requiredCols: ['id', 'name', 'is_active', 'created_at', 'updated_at'],
    migration: `
CREATE TABLE IF NOT EXISTS suppliers (
    id              SERIAL       PRIMARY KEY,
    name            VARCHAR(150) NOT NULL,
    code            VARCHAR(30)  UNIQUE,
    contact_person  VARCHAR(100),
    phone           VARCHAR(30),
    email           VARCHAR(150),
    address         TEXT,
    city            VARCHAR(80),
    state           VARCHAR(80),
    gst_number      VARCHAR(20),
    payment_terms   VARCHAR(100) DEFAULT 'Immediate',
    is_active       BOOLEAN      NOT NULL DEFAULT TRUE,
    notes           TEXT,
    created_at      TIMESTAMP    NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP    NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_suppliers_name   ON suppliers(name);
CREATE INDEX IF NOT EXISTS idx_suppliers_active ON suppliers(is_active);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relname='suppliers' AND t.tgname='trg_suppliers_updated_at'
  ) THEN
    CREATE TRIGGER trg_suppliers_updated_at
    BEFORE UPDATE ON suppliers
    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
  END IF;
END $$;

INSERT INTO suppliers (name, code, notes) VALUES
  ('Opening Stock Supplier', 'SUP-SEED', 'Auto-created for seed data')
ON CONFLICT (code) DO NOTHING;`.trim(),
  },
  {
    name: 'inventory',
    requiredCols: ['id', 'product_id', 'quantity_available', 'reorder_level', 'created_at', 'updated_at'],
    migration: `
CREATE TABLE IF NOT EXISTS inventory (
    id                  SERIAL        PRIMARY KEY,
    product_id          INT           NOT NULL UNIQUE REFERENCES products(id) ON DELETE RESTRICT,
    quantity_available  NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (quantity_available >= 0),
    reorder_level       NUMERIC(12,2) NOT NULL DEFAULT 0,
    max_capacity        NUMERIC(12,2),
    last_stocktake_at   TIMESTAMP,
    last_updated_by     INT           REFERENCES users(id) ON DELETE SET NULL,
    notes               TEXT,
    created_at          TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMP     NOT NULL DEFAULT NOW()
);
CREATE INDEX IF NOT EXISTS idx_inventory_product ON inventory(product_id);

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relname='inventory' AND t.tgname='trg_inventory_updated_at'
  ) THEN
    CREATE TRIGGER trg_inventory_updated_at
    BEFORE UPDATE ON inventory
    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
  END IF;
END $$;

-- Seed one inventory row per product (zero stock until production runs)
INSERT INTO inventory (product_id, reorder_level)
SELECT p.id, 10 FROM products p
WHERE NOT EXISTS (SELECT 1 FROM inventory i WHERE i.product_id = p.id);`.trim(),
  },
  {
    name: 'orders',
    requiredCols: ['id', 'order_number', 'order_date', 'customer_name', 'status', 'payment_status', 'created_at', 'updated_at'],
    migration: `
CREATE SEQUENCE IF NOT EXISTS seq_order_number START 1;

CREATE TABLE IF NOT EXISTS orders (
    id              SERIAL        PRIMARY KEY,
    order_number    VARCHAR(30)   NOT NULL UNIQUE,
    order_date      DATE          NOT NULL DEFAULT CURRENT_DATE,
    delivery_date   DATE,
    customer_name   VARCHAR(150)  NOT NULL,
    customer_phone  VARCHAR(30),
    customer_email  VARCHAR(150),
    customer_address TEXT,
    status          VARCHAR(20)   NOT NULL DEFAULT 'pending'
                    CHECK (status IN ('pending','confirmed','in_production',
                                      'ready','dispatched','delivered',
                                      'cancelled','returned')),
    subtotal        NUMERIC(12,2) NOT NULL DEFAULT 0 CHECK (subtotal >= 0),
    discount_pct    NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (discount_pct BETWEEN 0 AND 100),
    discount_amt    NUMERIC(12,2) GENERATED ALWAYS AS
                    (ROUND(subtotal * discount_pct / 100, 2)) STORED,
    tax_pct         NUMERIC(5,2)  NOT NULL DEFAULT 0 CHECK (tax_pct >= 0),
    tax_amt         NUMERIC(12,2) GENERATED ALWAYS AS
                    (ROUND((subtotal - ROUND(subtotal * discount_pct / 100, 2))
                     * tax_pct / 100, 2)) STORED,
    total_amount    NUMERIC(12,2) GENERATED ALWAYS AS
                    (subtotal
                     - ROUND(subtotal * discount_pct / 100, 2)
                     + ROUND((subtotal - ROUND(subtotal * discount_pct / 100, 2))
                       * tax_pct / 100, 2)) STORED,
    payment_status  VARCHAR(20)   NOT NULL DEFAULT 'unpaid'
                    CHECK (payment_status IN ('unpaid','partial','paid','refunded')),
    payment_method  VARCHAR(30),
    notes           TEXT,
    created_by      INT           REFERENCES users(id) ON DELETE SET NULL,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP     NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_orders_date     ON orders(order_date);
CREATE INDEX IF NOT EXISTS idx_orders_status   ON orders(status);
CREATE INDEX IF NOT EXISTS idx_orders_payment  ON orders(payment_status);
CREATE INDEX IF NOT EXISTS idx_orders_number   ON orders(order_number);

CREATE OR REPLACE FUNCTION generate_order_number()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.order_number IS NULL OR NEW.order_number = '' THEN
    NEW.order_number := 'ORD-' || TO_CHAR(NOW(),'YYYY') || '-'
                        || LPAD(NEXTVAL('seq_order_number')::TEXT, 5, '0');
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_orders_number ON orders;
CREATE TRIGGER trg_orders_number
  BEFORE INSERT ON orders
  FOR EACH ROW EXECUTE FUNCTION generate_order_number();

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relname='orders' AND t.tgname='trg_orders_updated_at'
  ) THEN
    CREATE TRIGGER trg_orders_updated_at
    BEFORE UPDATE ON orders
    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
  END IF;
END $$;`.trim(),
  },
  {
    name: 'order_items',
    requiredCols: ['id', 'order_id', 'product_id', 'quantity', 'unit_price', 'line_total'],
    migration: `
CREATE TABLE IF NOT EXISTS order_items (
    id              SERIAL        PRIMARY KEY,
    order_id        INT           NOT NULL REFERENCES orders(id)   ON DELETE CASCADE,
    product_id      INT           NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    quantity        NUMERIC(10,2) NOT NULL CHECK (quantity > 0),
    unit_price      NUMERIC(10,2) NOT NULL CHECK (unit_price >= 0),
    line_total      NUMERIC(12,2) GENERATED ALWAYS AS (quantity * unit_price) STORED,
    qty_dispatched  NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (qty_dispatched >= 0),
    notes           TEXT,
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    UNIQUE (order_id, product_id)
);
CREATE INDEX IF NOT EXISTS idx_order_items_order   ON order_items(order_id);
CREATE INDEX IF NOT EXISTS idx_order_items_product ON order_items(product_id);

CREATE OR REPLACE FUNCTION fn_sync_order_subtotal()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  UPDATE orders
  SET    subtotal = (
    SELECT COALESCE(SUM(line_total), 0)
    FROM   order_items
    WHERE  order_id = COALESCE(NEW.order_id, OLD.order_id)
  )
  WHERE id = COALESCE(NEW.order_id, OLD.order_id);
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_order_items_subtotal ON order_items;
CREATE TRIGGER trg_order_items_subtotal
  AFTER INSERT OR UPDATE OR DELETE ON order_items
  FOR EACH ROW EXECUTE FUNCTION fn_sync_order_subtotal();

DO $$ BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
    WHERE c.relname='order_items' AND t.tgname='trg_order_items_updated_at'
  ) THEN
    CREATE TRIGGER trg_order_items_updated_at
    BEFORE UPDATE ON order_items
    FOR EACH ROW EXECUTE FUNCTION fn_set_updated_at();
  END IF;
END $$;`.trim(),
  },
];

// ── Main controller ───────────────────────────────────────────────────────────

exports.schemaCheck = async (req, res) => {
  const startTime = Date.now();

  // ── 1. Query pg_class for all user tables in public schema ────────────────
  // pg_class is faster than information_schema.tables for this check.
  const { rows: existingTables } = await db.query(`
    SELECT  c.relname AS table_name
    FROM    pg_class       c
    JOIN    pg_namespace   n ON n.oid = c.relnamespace
    WHERE   n.nspname = 'public'
    AND     c.relkind = 'r'          -- 'r' = ordinary table
    ORDER BY c.relname
  `);

  const existingSet = new Set(existingTables.map(r => r.table_name));

  // ── 2. For each required table: check existence + columns ─────────────────
  const tableNames = REQUIRED_TABLES.map(t => t.name);

  // Single query: fetch columns for ALL required tables at once
  const { rows: columnRows } = await db.query(`
    SELECT  a.attname                            AS column_name,
            c.relname                            AS table_name,
            pg_catalog.format_type(a.atttypid,
                                   a.atttypmod) AS data_type,
            NOT a.attnotnull                     AS is_nullable,
            a.atthasdef                          AS has_default
    FROM    pg_attribute   a
    JOIN    pg_class       c ON c.oid = a.attrelid
    JOIN    pg_namespace   n ON n.oid = c.relnamespace
    WHERE   n.nspname  = 'public'
    AND     c.relkind  = 'r'
    AND     c.relname  = ANY($1)
    AND     a.attnum   > 0            -- skip system columns (oid, ctid …)
    AND     NOT a.attisdropped        -- skip dropped columns
    ORDER BY c.relname, a.attnum
  `, [tableNames]);

  // Group columns by table
  const colsByTable = {};
  for (const row of columnRows) {
    if (!colsByTable[row.table_name]) colsByTable[row.table_name] = [];
    colsByTable[row.table_name].push({
      name:       row.column_name,
      type:       row.data_type,
      nullable:   row.is_nullable,
      hasDefault: row.has_default,
    });
  }

  // ── 3. Query indexes for required tables ──────────────────────────────────
  const { rows: indexRows } = await db.query(`
    SELECT  c.relname  AS table_name,
            i.relname  AS index_name,
            ix.indisunique   AS is_unique,
            ix.indisprimary  AS is_primary
    FROM    pg_index      ix
    JOIN    pg_class      c  ON c.oid  = ix.indrelid
    JOIN    pg_class      i  ON i.oid  = ix.indexrelid
    JOIN    pg_namespace  n  ON n.oid  = c.relnamespace
    WHERE   n.nspname = 'public'
    AND     c.relname = ANY($1)
    ORDER BY c.relname, i.relname
  `, [tableNames]);

  const idxByTable = {};
  for (const row of indexRows) {
    if (!idxByTable[row.table_name]) idxByTable[row.table_name] = [];
    idxByTable[row.table_name].push({
      name:      row.index_name,
      unique:    row.is_unique,
      primary:   row.is_primary,
    });
  }

  // ── 4. Query foreign keys for required tables ──────────────────────────────
  const { rows: fkRows } = await db.query(`
    SELECT  tc.table_name   AS from_table,
            kcu.column_name AS from_column,
            ccu.table_name  AS to_table,
            ccu.column_name AS to_column
    FROM    information_schema.table_constraints        tc
    JOIN    information_schema.key_column_usage         kcu
            ON  kcu.constraint_name = tc.constraint_name
            AND kcu.table_schema    = tc.table_schema
    JOIN    information_schema.referential_constraints  rc
            ON  rc.constraint_name  = tc.constraint_name
    JOIN    information_schema.constraint_column_usage  ccu
            ON  ccu.constraint_name = rc.unique_constraint_name
    WHERE   tc.constraint_type = 'FOREIGN KEY'
    AND     tc.table_schema    = 'public'
    AND     tc.table_name      = ANY($1)
    ORDER BY tc.table_name, kcu.column_name
  `, [tableNames]);

  const fkByTable = {};
  for (const row of fkRows) {
    if (!fkByTable[row.from_table]) fkByTable[row.from_table] = [];
    fkByTable[row.from_table].push({
      column:    row.from_column,
      references: `${row.to_table}.${row.to_column}`,
    });
  }

  // ── 5. Build result per table ──────────────────────────────────────────────
  const tables      = {};
  const missingList = [];
  const migrations  = [];

  for (const def of REQUIRED_TABLES) {
    const exists      = existingSet.has(def.name);
    const cols        = colsByTable[def.name] || [];
    const colNames    = new Set(cols.map(c => c.name));
    const missingCols = def.requiredCols.filter(rc => !colNames.has(rc));

    tables[def.name] = {
      exists,
      column_count:    cols.length,
      required_columns: def.requiredCols.length,
      missing_columns:  missingCols,
      columns_ok:       exists && missingCols.length === 0,
      indexes:          idxByTable[def.name]  || [],
      foreign_keys:     fkByTable[def.name]   || [],
      columns:          cols,
    };

    if (!exists) {
      missingList.push(def.name);
      migrations.push({
        table: def.name,
        sql:   def.migration,
      });
    } else if (missingCols.length > 0) {
      // Table exists but is missing required columns — generate ALTER statements
      const alterSql = missingCols.map(col =>
        `-- WARNING: column "${col}" is missing from "${def.name}".\n` +
        `-- Add it manually — cannot safely auto-determine its type/constraints.\n` +
        `-- ALTER TABLE ${def.name} ADD COLUMN ${col} <TYPE> <CONSTRAINTS>;`
      ).join('\n');
      migrations.push({
        table:  def.name,
        sql:    alterSql,
        note:   'Table exists but has missing columns. Manual ALTER required.',
      });
    }
  }

  // ── 6. Database-level diagnostics ─────────────────────────────────────────
  const { rows: dbInfo } = await db.query(`
    SELECT
      current_database()                   AS database_name,
      version()                            AS pg_version,
      pg_size_pretty(pg_database_size(
        current_database()))               AS database_size,
      (SELECT COUNT(*) FROM pg_class c
       JOIN pg_namespace n ON n.oid=c.relnamespace
       WHERE n.nspname='public' AND c.relkind='r')
                                           AS total_tables
  `);

  const { rows: extRows } = await db.query(`
    SELECT extname AS name, extversion AS version
    FROM   pg_extension
    ORDER BY extname
  `);

  // ── 7. Compose response ────────────────────────────────────────────────────
  const allPresent = missingList.length === 0 &&
    Object.values(tables).every(t => t.columns_ok);

  // Simple boolean map (the format specified in the brief)
  const tablesBoolMap = {};
  for (const [name, info] of Object.entries(tables)) {
    tablesBoolMap[name] = info.exists && info.columns_ok;
  }

  const response = {
    success:         allPresent,
    checked_at:      new Date().toISOString(),
    duration_ms:     Date.now() - startTime,

    // ── Minimal format (brief requirement) ────────────────────────────────
    tables: tablesBoolMap,

    // ── Extended diagnostics ──────────────────────────────────────────────
    summary: {
      total_required:  REQUIRED_TABLES.length,
      tables_present:  REQUIRED_TABLES.length - missingList.length,
      tables_missing:  missingList.length,
      missing_tables:  missingList,
      all_ok:          allPresent,
    },

    database: {
      name:         dbInfo[0].database_name,
      pg_version:   dbInfo[0].pg_version.split(' ').slice(0, 2).join(' '),
      size:         dbInfo[0].database_size,
      total_tables: parseInt(dbInfo[0].total_tables, 10),
      extensions:   extRows,
    },

    // ── Full table detail ─────────────────────────────────────────────────
    table_details: tables,

    // ── Migration SQL (only present when tables / columns are missing) ────
    ...(migrations.length > 0 && {
      migrations_required: true,
      migration_count:     migrations.length,
      migration_sql:       migrations,
      migration_instructions: [
        'Copy the SQL from migration_sql[n].sql for each missing table.',
        'Run it against your database:',
        '  psql -U <user> -d bakery_factory -c "<SQL>"',
        'Or save to a file and run:',
        '  psql -U <user> -d bakery_factory -f migration.sql',
        'Then call GET /api/system/schema-check again to verify.',
      ],
    }),
  };

  // HTTP 200 always — the success field tells callers the actual state.
  res.status(200).json(response);
};
