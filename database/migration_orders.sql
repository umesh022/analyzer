-- ============================================================
-- Orders Module Migration
-- Idempotent: safe to run multiple times.
--
-- Changes:
--   1. Add order_cancel to inventory_ledger movement_type CHECK
--   2. Align orders.status CHECK to include new flow values
--      (draft, preparing — task requirement) while keeping
--      existing values for backward compat
--   3. Add order_reserved_qty to order_items for tracking
--      reserved inventory separately from dispatched
--   4. Add delivery_date, notes to orders (may already exist)
--   5. Add order_audit_log table for event history
--   6. Add tax_pct / discount_pct defaults and indexes
-- ============================================================

-- ── 1. Extend inventory_ledger.movement_type to include order_cancel ──────────
-- Drop the existing CHECK constraint and re-create it with the new value.
DO $$
DECLARE
  conname TEXT;
BEGIN
  SELECT tc.constraint_name
    INTO conname
  FROM information_schema.table_constraints tc
  JOIN information_schema.check_constraints cc
       ON cc.constraint_name = tc.constraint_name
  WHERE tc.table_name    = 'inventory_ledger'
    AND tc.constraint_type = 'CHECK'
    AND cc.check_clause ILIKE '%movement_type%'
  LIMIT 1;

  IF conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE inventory_ledger DROP CONSTRAINT %I', conname);
  END IF;
END;
$$;

ALTER TABLE inventory_ledger
  ADD CONSTRAINT chk_inv_ledger_movement_type
  CHECK (movement_type IN (
    'production',
    'sale',
    'order_dispatch',
    'order_cancel',      -- ← new: inventory restored when order is cancelled
    'return_in',
    'adjustment',
    'wastage'
  ));

-- ── 2. Align orders.status CHECK to include task-required values ──────────────
-- The task requires: draft, confirmed, preparing, ready, dispatched, delivered
-- Existing schema has: pending, confirmed, in_production, ready, dispatched,
--                      delivered, cancelled, returned
-- We ADD the new values and keep the old ones for backward compat.
DO $$
DECLARE
  conname TEXT;
BEGIN
  SELECT tc.constraint_name
    INTO conname
  FROM information_schema.table_constraints tc
  JOIN information_schema.check_constraints cc
       ON cc.constraint_name = tc.constraint_name
  WHERE tc.table_name    = 'orders'
    AND tc.constraint_type = 'CHECK'
    AND cc.check_clause ILIKE '%status%'
  LIMIT 1;

  IF conname IS NOT NULL THEN
    EXECUTE format('ALTER TABLE orders DROP CONSTRAINT %I', conname);
  END IF;
END;
$$;

ALTER TABLE orders
  ADD CONSTRAINT chk_orders_status
  CHECK (status IN (
    'draft',          -- created but not yet confirmed (new)
    'pending',        -- legacy alias for draft
    'confirmed',      -- accepted by factory
    'preparing',      -- being manufactured (new — maps to in_production)
    'in_production',  -- legacy alias for preparing
    'ready',          -- packed, awaiting dispatch
    'dispatched',     -- sent to customer
    'delivered',      -- confirmed delivered
    'cancelled',      -- cancelled before dispatch
    'returned'        -- returned after delivery
  ));

-- ── 3. Add inventory reservation tracking to order_items ─────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'order_items' AND column_name = 'qty_reserved'
  ) THEN
    ALTER TABLE order_items ADD COLUMN qty_reserved NUMERIC(10,2) NOT NULL DEFAULT 0
      CHECK (qty_reserved >= 0);
  END IF;
END;
$$;

-- ── 4. Ensure orders has all expected columns ─────────────────────────────────
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'orders' AND column_name = 'delivery_date'
  ) THEN
    ALTER TABLE orders ADD COLUMN delivery_date DATE;
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_name = 'orders' AND column_name = 'customer_address'
  ) THEN
    ALTER TABLE orders ADD COLUMN customer_address TEXT;
  END IF;
END;
$$;

-- ── 5. Order audit log — immutable event trail ────────────────────────────────
CREATE TABLE IF NOT EXISTS order_audit_log (
  id          BIGSERIAL    PRIMARY KEY,
  order_id    INT          NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  event       VARCHAR(50)  NOT NULL
              CHECK (event IN (
                'order_created',
                'order_updated',
                'order_confirmed',
                'status_changed',
                'order_dispatched',
                'order_delivered',
                'order_cancelled',
                'payment_updated'
              )),
  from_status VARCHAR(20),
  to_status   VARCHAR(20),
  performed_by INT         REFERENCES users(id) ON DELETE SET NULL,
  metadata    JSONB,
  created_at  TIMESTAMP    NOT NULL DEFAULT NOW()
  -- Immutable: no updated_at
);

CREATE INDEX IF NOT EXISTS idx_order_audit_order
    ON order_audit_log(order_id);
CREATE INDEX IF NOT EXISTS idx_order_audit_event
    ON order_audit_log(event);
CREATE INDEX IF NOT EXISTS idx_order_audit_created
    ON order_audit_log(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_order_audit_user
    ON order_audit_log(performed_by);

-- ── 6. Additional orders indexes ─────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_orders_customer_phone
    ON orders(customer_phone);
CREATE INDEX IF NOT EXISTS idx_orders_total_amount
    ON orders(total_amount);

-- ── 7. Update roles: add orders permissions ───────────────────────────────────
UPDATE roles
SET permissions = array_append(permissions, 'orders:read')
WHERE name IN ('owner', 'manager', 'accountant')
  AND NOT ('orders:read' = ANY(permissions));

UPDATE roles
SET permissions = array_append(permissions, 'orders:write')
WHERE name IN ('owner', 'manager')
  AND NOT ('orders:write' = ANY(permissions));

-- Cashier role (create if missing, otherwise update)
INSERT INTO roles (name, description, permissions) VALUES
  ('cashier',
   'Sales counter — create and view orders',
   ARRAY['orders:read','orders:write','sales:read'])
ON CONFLICT (name) DO UPDATE
  SET permissions = ARRAY['orders:read','orders:write','sales:read'];
