# PostgreSQL Schema — Bugs Found & Fixed

## Summary of All Bugs

| # | Error message | Location | Fix applied |
|---|--------------|----------|-------------|
| 1 | `relation "users" already exists` | All `CREATE TABLE` statements | Added `IF NOT EXISTS` |
| 2 | `relation "inventory_status" already exists` | Both `CREATE VIEW` statements | Changed to `CREATE OR REPLACE VIEW` |
| 3 | `relation "idx_sales_date" already exists` | All `CREATE INDEX` statements | Added `IF NOT EXISTS` |
| 4 | `argument of AND must not return a set` | `seasonal_months` INSERT | Rewrote with `FROM generate_series()` as alias |
| 5 | `duplicate key value` on `expense_categories` | INSERT in schema.sql | Added `ON CONFLICT (name) DO NOTHING` |
| 6 | `duplicate key value` on `labour_config` | INSERT in schema.sql | Added `UNIQUE` on `effective_from` + `ON CONFLICT DO NOTHING` |
| 7 | `duplicate key value` on `seasonal_months` | INSERT SELECT in schema.sql | Already had `UNIQUE(year,month)` — added `ON CONFLICT DO NOTHING` |

---

## Detailed Root Cause Analysis

### Bug 1 — `CREATE TABLE` without `IF NOT EXISTS`
**Error:** `ERROR: relation "users" already exists`  
**Root cause:** `CREATE TABLE` unconditionally fails if the table exists. Running the script a second time (e.g., after a partial failure) raises this error for every table.  
**Fix:** Replace every `CREATE TABLE name` with `CREATE TABLE IF NOT EXISTS name`.  
This is a PostgreSQL best practice for migration scripts.

---

### Bug 2 — `CREATE VIEW` instead of `CREATE OR REPLACE VIEW`
**Error:** `ERROR: relation "inventory_status" already exists`  
**Root cause:** `CREATE VIEW` fails if the view already exists, identical to the table problem above.  
**Fix:** Use `CREATE OR REPLACE VIEW` which updates an existing view's definition in place without error.

---

### Bug 3 — `CREATE INDEX` without `IF NOT EXISTS`
**Error:** `ERROR: relation "idx_sales_date" already exists`  
**Root cause:** `CREATE INDEX` fails on re-run when the index already exists.  
**Fix:** Add `IF NOT EXISTS` to every `CREATE INDEX` statement (supported from PostgreSQL 9.5+).

---

### Bug 4 — `generate_series()` used as scalar inside `CASE WHEN … BETWEEN`
**Error:** `ERROR: argument of AND must not return a set`  
**Root cause:** This is the most subtle bug. The original code was:

```sql
-- BROKEN
INSERT INTO seasonal_months (year, month, is_active)
SELECT 2024,
       generate_series(1,12),
       CASE WHEN generate_series(1,12) BETWEEN 1 AND 5
            THEN TRUE ELSE FALSE END;
```

`generate_series()` is a **Set-Returning Function (SRF)**. When called twice in the same
SELECT list, PostgreSQL evaluates each call independently. The second call inside
`CASE WHEN … BETWEEN` is expanded internally as:

```sql
CASE WHEN generate_series(1,12) >= 1 AND generate_series(1,12) <= 5 …
```

The `AND` here is PostgreSQL's boolean AND operator. Its operands must be scalar
expressions — not sets. Passing a SRF as an operand of `AND` triggers:
`"argument of AND must not return a set"`.

**Fix:** Call `generate_series()` exactly **once** as a `FROM` source and alias it:

```sql
-- FIXED
INSERT INTO seasonal_months (year, month, is_active)
SELECT
    2024,
    month_num,
    CASE WHEN month_num BETWEEN 1 AND 5 THEN TRUE ELSE FALSE END
FROM generate_series(1, 12) AS month_num
ON CONFLICT (year, month) DO NOTHING;
```

Now `month_num` is a plain scalar column reference — valid in a `CASE WHEN … BETWEEN`.

---

### Bug 5 — Duplicate INSERT into `expense_categories`
**Error:** `ERROR: duplicate key value violates unique constraint "expense_categories_name_key"`  
**Root cause:** The schema seeded `expense_categories` with a plain `INSERT … VALUES` block.  
On second run, the `UNIQUE (name)` constraint rejects re-insertion.  
**Fix:** Append `ON CONFLICT (name) DO NOTHING` to the INSERT.

---

### Bug 6 — Duplicate INSERT into `labour_config`
**Error:** `ERROR: duplicate key value violates unique constraint`  
**Root cause:** `labour_config` had no `UNIQUE` constraint on any column, so there was
no conflict target available to use `ON CONFLICT`. On re-run the `INSERT` would create
a duplicate row; with a `UNIQUE` constraint added it errors.  
**Fix:**
1. Add `UNIQUE` constraint to `effective_from` (logically correct — only one rate per start date).
2. Use `ON CONFLICT (effective_from) DO NOTHING`.

---

### Bug 7 — Duplicate INSERT into `seasonal_months`
**Error:** `ERROR: duplicate key value violates unique constraint "seasonal_months_year_month_key"`  
**Root cause:** Table already had `UNIQUE(year, month)` but the INSERT had no conflict guard.  
**Fix:** Add `ON CONFLICT (year, month) DO NOTHING` to all seasonal INSERT statements.

---

## Additional Improvements (best-practice)

| Improvement | Reason |
|-------------|--------|
| Added `CHECK (quantity > 0)` on `ingredient_purchases` | Prevents zero/negative quantity purchases |
| Added `CHECK (quantity_produced > 0)` on `production_batches` | Prevents zero-quantity batches |
| Added `CHECK (amount >= 0)` on `expenses` | Prevents negative expense entries |
| Added `ON DELETE CASCADE` on `recipes → products` | Deleting a product removes its recipe |
| Added `ON DELETE CASCADE` on `production_ingredient_usage → batches` | Deleting a batch removes its usage detail |
| Added `ON DELETE SET NULL` on `created_by` FK columns | Deleting a user doesn't cascade-delete their records |
| Added `ON DELETE RESTRICT` on critical FKs | Prevents orphaned financial records |
| Added 4 extra indexes | `idx_purchases_ingredient`, `idx_returns_date`, `idx_returns_product`, `idx_seasonal_year` |
| Added 'Ingredients' to `expense_categories` | Required by `ingredientController.js` for auto-expense entries |

---

## Commands to Recreate from Scratch

```bash
# Linux / macOS
sudo -u postgres dropdb  bakery_factory
sudo -u postgres createdb bakery_factory
psql -U postgres -d bakery_factory -f database/schema.sql
psql -U postgres -d bakery_factory -f database/seed.sql

# Windows (run as Administrator)
psql -U postgres -c "DROP DATABASE IF EXISTS bakery_factory;"
psql -U postgres -c "CREATE DATABASE bakery_factory;"
psql -U postgres -d bakery_factory -f database/schema.sql
psql -U postgres -d bakery_factory -f database/seed.sql
```

**Default login after seed:** `owner@bakery.com` / `admin123`
