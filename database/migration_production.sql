-- ============================================================
-- Production Batch Lifecycle Migration
-- Adds: status, batch_number, quantity_actual, wastage,
--       yield_pct, started_at, completed_at, cancelled_at
--       + ingredient reservation table
-- Idempotent: safe to run multiple times.
-- ============================================================

-- ── 1. Add lifecycle columns to production_batches ────────────────────────────
DO $$
BEGIN
    -- status: drives the FSM (pending → in_progress → completed | cancelled)
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='status'
    ) THEN
        ALTER TABLE production_batches
            ADD COLUMN status VARCHAR(20) NOT NULL DEFAULT 'pending'
            CHECK (status IN ('pending','in_progress','completed','cancelled'));
    END IF;

    -- Human-readable batch number  e.g. BATCH-2024-00042
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='batch_number'
    ) THEN
        ALTER TABLE production_batches ADD COLUMN batch_number VARCHAR(30) UNIQUE;
    END IF;

    -- Planned vs actual quantities
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='quantity_planned'
    ) THEN
        ALTER TABLE production_batches
            ADD COLUMN quantity_planned NUMERIC(10,2);
        -- Back-fill: planned = produced for existing rows
        UPDATE production_batches SET quantity_planned = quantity_produced
        WHERE  quantity_planned IS NULL;
    END IF;

    -- Actual quantity produced (may differ from planned due to yield loss)
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='quantity_actual'
    ) THEN
        ALTER TABLE production_batches ADD COLUMN quantity_actual NUMERIC(10,2) DEFAULT 0;
    END IF;

    -- Wastage quantity (failed units, spoilage)
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='wastage_qty'
    ) THEN
        ALTER TABLE production_batches ADD COLUMN wastage_qty NUMERIC(10,2) DEFAULT 0;
    END IF;

    -- Yield % = (actual / planned) × 100
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='yield_pct'
    ) THEN
        ALTER TABLE production_batches ADD COLUMN yield_pct NUMERIC(5,2) DEFAULT 0;
    END IF;

    -- Timestamps for state transitions
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='started_at'
    ) THEN
        ALTER TABLE production_batches ADD COLUMN started_at  TIMESTAMP;
        ALTER TABLE production_batches ADD COLUMN completed_at TIMESTAMP;
        ALTER TABLE production_batches ADD COLUMN cancelled_at TIMESTAMP;
        ALTER TABLE production_batches ADD COLUMN cancel_reason TEXT;
    END IF;

    -- updated_at (may already exist from schema_v2 migration)
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name='production_batches' AND column_name='updated_at'
    ) THEN
        ALTER TABLE production_batches
            ADD COLUMN updated_at TIMESTAMP NOT NULL DEFAULT NOW();
    END IF;
END;
$$;

-- ── 2. Batch number sequence ──────────────────────────────────────────────────
CREATE SEQUENCE IF NOT EXISTS seq_batch_number START 1;

-- ── 3. Auto-assign batch numbers to existing rows missing one ─────────────────
UPDATE production_batches
SET    batch_number = 'BATCH-' || TO_CHAR(created_at, 'YYYY') || '-'
                      || LPAD(id::TEXT, 5, '0')
WHERE  batch_number IS NULL;

-- ── 4. Ingredient reservations table ─────────────────────────────────────────
-- Records how much of each ingredient is reserved for a pending/in-progress
-- batch. Released on completion (ingredient_usage covers actuals) or on cancel.
CREATE TABLE IF NOT EXISTS production_reservations (
    id              SERIAL        PRIMARY KEY,
    batch_id        INT           NOT NULL REFERENCES production_batches(id) ON DELETE CASCADE,
    ingredient_id   INT           NOT NULL REFERENCES ingredients(id) ON DELETE RESTRICT,
    quantity_reserved NUMERIC(12,4) NOT NULL CHECK (quantity_reserved > 0),
    unit            VARCHAR(20)   NOT NULL,
    is_released     BOOLEAN       NOT NULL DEFAULT FALSE,  -- TRUE once consumed or restored
    created_at      TIMESTAMP     NOT NULL DEFAULT NOW(),
    UNIQUE (batch_id, ingredient_id)
);

CREATE INDEX IF NOT EXISTS idx_reservations_batch
    ON production_reservations(batch_id);
CREATE INDEX IF NOT EXISTS idx_reservations_ingredient
    ON production_reservations(ingredient_id);
CREATE INDEX IF NOT EXISTS idx_reservations_released
    ON production_reservations(is_released) WHERE is_released = FALSE;

-- ── 5. Indexes ────────────────────────────────────────────────────────────────
CREATE INDEX IF NOT EXISTS idx_production_status
    ON production_batches(status);
CREATE INDEX IF NOT EXISTS idx_production_batch_number
    ON production_batches(batch_number);
CREATE INDEX IF NOT EXISTS idx_production_created_by
    ON production_batches(created_by);
