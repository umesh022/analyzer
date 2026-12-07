'use strict';
/**
 * ProductionService.js
 *
 * Implements the full production batch lifecycle:
 *
 *   CREATE  → batch row inserted, status = 'pending'
 *   START   → ingredients validated, reserved (ingredients.current_stock locked),
 *             stock decremented, batch → 'in_progress'
 *   COMPLETE→ actual yield recorded, finished goods added to inventory + ledger,
 *             reservations released, costs finalised, batch → 'completed'
 *   CANCEL  → reservations released (stock restored), batch → 'cancelled'
 *
 * Database tables touched:
 *   production_batches          — batch header
 *   production_reservations     — ingredient locks (pending → in_progress)
 *   production_ingredient_usage — actual consumption snapshot (on complete)
 *   ingredients                 — current_stock decremented on start,
 *                                 restored on cancel
 *   inventory                   — finished goods incremented on complete
 *   inventory_ledger             — every inventory change logged here
 *
 * Rules:
 *   • Every multi-row write is inside BEGIN / COMMIT with explicit
 *     FOR UPDATE row-level locks.
 *   • No string interpolation in SQL — $N parameters everywhere.
 *   • Ingredient stock cannot go negative.
 *   • Soft-deleted (is_active=FALSE) products cannot receive batches.
 */

const db = require('../db');

// ── Sort whitelist ────────────────────────────────────────────────────────────
const SORTABLE = new Set([
  'id', 'batch_number', 'production_date', 'quantity_planned',
  'quantity_actual', 'total_cost', 'yield_pct', 'created_at', 'status',
]);

// ── Internal helpers ──────────────────────────────────────────────────────────

/** Generate a human-readable batch number inside a transaction. */
async function _nextBatchNumber(client, year) {
  const { rows } = await client.query(
    `SELECT LPAD(NEXTVAL('seq_batch_number')::TEXT, 5, '0') AS seq`
  );
  return `BATCH-${year}-${rows[0].seq}`;
}

/**
 * Load the recipe for a product: returns ingredient rows with current stock.
 * Throws 404 if the product has no recipe items.
 */
async function _loadRecipe(client, productId) {
  const { rows } = await client.query(
    `SELECT
       r.ingredient_id,
       r.quantity_needed,
       r.unit,
       i.name           AS ingredient_name,
       i.current_stock,
       i.unit           AS ingredient_unit,
       -- Weighted average cost from last 90 days purchases
       COALESCE(
         (SELECT SUM(ip.total_cost) / NULLIF(SUM(ip.quantity), 0)
          FROM   ingredient_purchases ip
          WHERE  ip.ingredient_id = r.ingredient_id
          AND    ip.purchase_date >= CURRENT_DATE - INTERVAL '90 days'),
         0
       ) AS avg_cost
     FROM   recipes r
     JOIN   ingredients i ON i.id = r.ingredient_id
     WHERE  r.product_id = $1
     ORDER  BY r.ingredient_id
     FOR UPDATE OF i`,    -- lock ingredient rows to prevent concurrent over-use
    [productId]
  );

  if (rows.length === 0) {
    throw Object.assign(
      new Error(`No recipe found for product id ${productId}. Add recipe items first.`),
      { status: 422, code: 'NO_RECIPE' }
    );
  }
  return rows;
}

/**
 * Write one inventory_ledger row (finished-goods ledger).
 * Reuses the same schema as InventoryService._writeLedger.
 */
async function _writeLedger(client, {
  product_id, qty_change, balance_after,
  movement_type, reference_id = null,
  reference_table = null, notes = null, created_by = null,
}) {
  await client.query(
    `INSERT INTO inventory_ledger
       (product_id, qty_change, balance_after, movement_type,
        reference_id, reference_table, notes, created_by)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
    [product_id, qty_change, balance_after, movement_type,
     reference_id, reference_table, notes, created_by]
  );
}

// ── 1. list ───────────────────────────────────────────────────────────────────
async function list(opts = {}) {
  const {
    page       = 1,
    limit      = 20,
    sort       = 'created_at',
    order      = 'DESC',
    status,
    product_id,
    from,
    to,
  } = opts;

  const sortCol = SORTABLE.has(sort) ? sort : 'created_at';
  const sortDir = order === 'ASC' ? 'ASC' : 'DESC';

  const params = [];
  const where  = [];

  if (status && status !== 'all') {
    params.push(status);
    where.push(`pb.status = $${params.length}`);
  }
  if (product_id) {
    params.push(product_id);
    where.push(`pb.product_id = $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`pb.production_date >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`pb.production_date <= $${params.length}`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM production_batches pb ${whereClause}`, params
  );
  const total = parseInt(countRows[0].total, 10);

  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const { rows: data } = await db.query(`
    SELECT
      pb.id,
      pb.batch_number,
      pb.product_id,
      p.name             AS product_name,
      p.unit             AS product_unit,
      pb.status,
      pb.production_date,
      pb.quantity_planned,
      pb.quantity_produced,
      pb.quantity_actual,
      pb.wastage_qty,
      pb.yield_pct,
      pb.ingredient_cost,
      pb.labour_cost,
      pb.total_cost,
      pb.cost_per_unit,
      pb.started_at,
      pb.completed_at,
      pb.cancelled_at,
      pb.notes,
      u.name             AS created_by_name,
      pb.created_at,
      pb.updated_at
    FROM   production_batches pb
    JOIN   products            p  ON p.id = pb.product_id
    LEFT   JOIN users          u  ON u.id = pb.created_by
    ${whereClause}
    ORDER BY pb.${sortCol} ${sortDir}
    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `, params);

  return {
    data,
    meta: {
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
      has_next:    page * limit < total,
      has_prev:    page > 1,
      filters: { status: status ?? 'all', product_id: product_id ?? null, from: from ?? null, to: to ?? null },
    },
  };
}

// ── 2. getById ────────────────────────────────────────────────────────────────
async function getById(batchId) {
  const { rows: batches } = await db.query(`
    SELECT
      pb.*,
      p.name   AS product_name,
      p.unit   AS product_unit,
      p.selling_price,
      u.name   AS created_by_name
    FROM   production_batches pb
    JOIN   products            p ON p.id = pb.product_id
    LEFT   JOIN users          u ON u.id = pb.created_by
    WHERE  pb.id = $1
  `, [batchId]);

  if (!batches[0]) {
    throw Object.assign(new Error('Production batch not found'), { status: 404 });
  }

  // Ingredient usage (actual consumption)
  const { rows: usage } = await db.query(`
    SELECT
      piu.ingredient_id,
      i.name         AS ingredient_name,
      piu.quantity_used,
      piu.unit,
      piu.cost_at_time,
      ROUND(piu.quantity_used * piu.cost_at_time, 4) AS line_cost
    FROM   production_ingredient_usage piu
    JOIN   ingredients i ON i.id = piu.ingredient_id
    WHERE  piu.batch_id = $1
    ORDER  BY i.name
  `, [batchId]);

  // Reservations (pending/in-progress)
  const { rows: reservations } = await db.query(`
    SELECT
      pr.ingredient_id,
      i.name             AS ingredient_name,
      pr.quantity_reserved,
      pr.unit,
      pr.is_released
    FROM   production_reservations pr
    JOIN   ingredients i ON i.id = pr.ingredient_id
    WHERE  pr.batch_id = $1
    ORDER  BY i.name
  `, [batchId]);

  return {
    ...batches[0],
    ingredient_usage: usage,
    reservations,
  };
}

// ── 3. createBatch ────────────────────────────────────────────────────────────
/**
 * Creates a batch in 'pending' status.
 * Validates the product exists and has a recipe — but does NOT touch stock yet.
 * Stock is reserved only when the batch is started.
 */
async function createBatch(data, userId) {
  const {
    product_id,
    quantity_planned,
    production_date = new Date().toISOString().split('T')[0],
    labour_cost     = 0,
    notes           = null,
  } = data;

  // Verify product exists and is active
  const { rows: productRows } = await db.query(
    `SELECT id, name, is_active, unit FROM products WHERE id = $1`, [product_id]
  );
  if (!productRows[0]) {
    throw Object.assign(new Error('Product not found'), { status: 404 });
  }
  if (!productRows[0].is_active) {
    throw Object.assign(
      new Error(`Product '${productRows[0].name}' is inactive`),
      { status: 409, code: 'PRODUCT_INACTIVE' }
    );
  }

  // Verify recipe exists
  const { rows: recipeRows } = await db.query(
    `SELECT COUNT(*) AS cnt FROM recipes WHERE product_id = $1`, [product_id]
  );
  if (parseInt(recipeRows[0].cnt, 10) === 0) {
    throw Object.assign(
      new Error(`Product '${productRows[0].name}' has no recipe. Add recipe items first.`),
      { status: 422, code: 'NO_RECIPE' }
    );
  }

  // Preview ingredient requirements (for validation feedback, not reservation)
  const { rows: recipeItems } = await db.query(`
    SELECT
      r.ingredient_id,
      i.name           AS ingredient_name,
      r.quantity_needed,
      r.unit,
      i.current_stock,
      ROUND(r.quantity_needed * $1, 4) AS total_needed
    FROM   recipes r
    JOIN   ingredients i ON i.id = r.ingredient_id
    WHERE  r.product_id = $2
  `, [quantity_planned, product_id]);

  // Warn about shortfalls (not an error at create time)
  const shortfalls = recipeItems
    .filter(item => parseFloat(item.current_stock) < parseFloat(item.total_needed))
    .map(item => ({
      ingredient:  item.ingredient_name,
      available:   parseFloat(item.current_stock),
      required:    parseFloat(item.total_needed),
      shortage:    parseFloat((item.total_needed - item.current_stock).toFixed(4)),
      unit:        item.unit,
    }));

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const year        = new Date().getFullYear();
    const batchNumber = await _nextBatchNumber(client, year);

    const { rows } = await client.query(`
      INSERT INTO production_batches
        (batch_number, product_id, production_date, quantity_planned,
         quantity_produced, labour_cost, notes, status, created_by)
      VALUES ($1,$2,$3,$4,$5,$6,$7,'pending',$8)
      RETURNING *
    `, [batchNumber, product_id, production_date, quantity_planned,
        quantity_planned,  // quantity_produced mirrors planned at creation
        labour_cost, notes, userId]);

    await client.query('COMMIT');

    return {
      batch:       rows[0],
      recipe_preview: recipeItems,
      shortfalls,
      warning:     shortfalls.length > 0
        ? `${shortfalls.length} ingredient(s) have insufficient stock. Resolve before starting.`
        : null,
    };

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── 4. startBatch ─────────────────────────────────────────────────────────────
/**
 * Transitions batch: pending → in_progress
 *
 * Steps inside ONE transaction:
 *   a. Lock batch row (FOR UPDATE)
 *   b. Validate status = 'pending'
 *   c. Lock all ingredient rows (FOR UPDATE)
 *   d. Validate every ingredient has sufficient current_stock
 *   e. Decrement ingredients.current_stock
 *   f. Insert production_reservations rows
 *   g. Update batch → in_progress + started_at
 */
async function startBatch(batchId, data, userId) {
  const { labour_cost, notes } = data || {};

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Lock batch row
    const { rows: batchRows } = await client.query(
      `SELECT pb.*, p.name AS product_name, p.is_active
       FROM   production_batches pb
       JOIN   products            p ON p.id = pb.product_id
       WHERE  pb.id = $1
       FOR UPDATE OF pb`,
      [batchId]
    );
    if (!batchRows[0]) {
      throw Object.assign(new Error('Production batch not found'), { status: 404 });
    }

    const batch = batchRows[0];

    // FSM guard
    if (batch.status !== 'pending') {
      throw Object.assign(
        new Error(`Batch is '${batch.status}'. Only 'pending' batches can be started.`),
        { status: 409, code: 'INVALID_TRANSITION' }
      );
    }

    if (!batch.is_active) {
      throw Object.assign(
        new Error(`Product '${batch.product_name}' is inactive`),
        { status: 409, code: 'PRODUCT_INACTIVE' }
      );
    }

    // Load recipe with FOR UPDATE lock on ingredient rows
    const recipe = await _loadRecipe(client, batch.product_id);

    const qtyPlanned = parseFloat(batch.quantity_planned);

    // ── Validate ALL ingredients before touching ANY stock ─────────────────
    const shortfalls = [];
    for (const item of recipe) {
      const needed    = parseFloat(item.quantity_needed) * qtyPlanned;
      const available = parseFloat(item.current_stock);
      if (available < needed) {
        shortfalls.push({
          ingredient:  item.ingredient_name,
          needed:      parseFloat(needed.toFixed(4)),
          available:   parseFloat(available.toFixed(4)),
          shortage:    parseFloat((needed - available).toFixed(4)),
          unit:        item.unit,
        });
      }
    }

    if (shortfalls.length > 0) {
      throw Object.assign(
        new Error(`Cannot start batch: insufficient ingredients.`),
        { status: 409, code: 'INSUFFICIENT_INGREDIENTS', shortfalls }
      );
    }

    // ── Decrement ingredient stock + create reservations ───────────────────
    let ingredientCost = 0;

    for (const item of recipe) {
      const needed   = parseFloat(item.quantity_needed) * qtyPlanned;
      const lineCost = needed * parseFloat(item.avg_cost);
      ingredientCost += lineCost;

      // Decrement ingredients.current_stock
      await client.query(
        `UPDATE ingredients
         SET  current_stock = current_stock - $1,
              updated_at    = NOW()
         WHERE id = $2`,
        [needed, item.ingredient_id]
      );

      // Record reservation
      await client.query(`
        INSERT INTO production_reservations
          (batch_id, ingredient_id, quantity_reserved, unit)
        VALUES ($1,$2,$3,$4)
        ON CONFLICT (batch_id, ingredient_id)
        DO UPDATE SET quantity_reserved = $3, is_released = FALSE
      `, [batchId, item.ingredient_id, needed, item.unit]);
    }

    // Update labour_cost if supplied at start time
    const finalLabourCost  = labour_cost !== undefined
      ? parseFloat(labour_cost)
      : parseFloat(batch.labour_cost || 0);

    const totalCost   = ingredientCost + finalLabourCost;
    const costPerUnit = qtyPlanned > 0 ? totalCost / qtyPlanned : 0;

    // Update batch → in_progress
    const { rows: updated } = await client.query(`
      UPDATE production_batches
      SET  status          = 'in_progress',
           started_at      = NOW(),
           ingredient_cost = $1,
           labour_cost     = $2,
           total_cost      = $3,
           cost_per_unit   = $4,
           notes           = COALESCE($5, notes),
           updated_at      = NOW()
      WHERE id = $6
      RETURNING *
    `, [ingredientCost, finalLabourCost, totalCost, costPerUnit, notes || null, batchId]);

    await client.query('COMMIT');

    return {
      batch:              updated[0],
      ingredients_locked: recipe.map(item => ({
        ingredient_id:  item.ingredient_id,
        name:           item.ingredient_name,
        quantity_used:  parseFloat(item.quantity_needed) * qtyPlanned,
        unit:           item.unit,
        cost_at_time:   parseFloat(item.avg_cost),
      })),
      ingredient_cost: parseFloat(ingredientCost.toFixed(2)),
      labour_cost:     finalLabourCost,
      total_cost:      parseFloat(totalCost.toFixed(2)),
      message:         `Batch ${updated[0].batch_number} started. Ingredients reserved.`,
    };

  } catch (err) {
    await client.query('ROLLBACK');
    // Re-attach shortfalls to the error for the controller to forward
    if (err.code === 'INSUFFICIENT_INGREDIENTS') {
      err.shortfalls = err.shortfalls;
    }
    throw err;
  } finally {
    client.release();
  }
}

// ── 5. completeBatch ──────────────────────────────────────────────────────────
/**
 * Transitions batch: in_progress → completed
 *
 * Steps:
 *   a. Lock batch row
 *   b. Validate status = 'in_progress'
 *   c. Snapshot actual ingredient consumption into production_ingredient_usage
 *   d. Mark reservations as released
 *   e. Recalculate costs based on actual quantities
 *   f. Add finished goods to inventory + write inventory_ledger entry
 *   g. Update batch → completed
 */
async function completeBatch(batchId, data, userId) {
  const {
    quantity_actual,
    wastage_qty = 0,
    notes       = null,
  } = data;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Lock batch + product
    const { rows: batchRows } = await client.query(`
      SELECT pb.*, p.name AS product_name, p.unit AS product_unit, p.selling_price
      FROM   production_batches pb
      JOIN   products            p ON p.id = pb.product_id
      WHERE  pb.id = $1
      FOR UPDATE OF pb
    `, [batchId]);

    if (!batchRows[0]) {
      throw Object.assign(new Error('Production batch not found'), { status: 404 });
    }
    const batch = batchRows[0];

    // FSM guard
    if (batch.status !== 'in_progress') {
      throw Object.assign(
        new Error(`Batch is '${batch.status}'. Only 'in_progress' batches can be completed.`),
        { status: 409, code: 'INVALID_TRANSITION' }
      );
    }

    const qtyPlanned = parseFloat(batch.quantity_planned);
    const qtyActual  = parseFloat(quantity_actual);
    const qtyWastage = parseFloat(wastage_qty);

    // Yield % = (actual / planned) × 100
    const yieldPct = qtyPlanned > 0
      ? parseFloat(((qtyActual / qtyPlanned) * 100).toFixed(2))
      : 0;

    // Load reservations for cost + usage snapshot
    const { rows: reservations } = await client.query(`
      SELECT pr.*, i.name AS ingredient_name,
             COALESCE(
               (SELECT SUM(ip.total_cost) / NULLIF(SUM(ip.quantity), 0)
                FROM ingredient_purchases ip
                WHERE ip.ingredient_id = pr.ingredient_id
                AND   ip.purchase_date >= CURRENT_DATE - INTERVAL '90 days'),
               0
             ) AS avg_cost
      FROM   production_reservations pr
      JOIN   ingredients             i  ON i.id = pr.ingredient_id
      WHERE  pr.batch_id = $1 AND pr.is_released = FALSE
      FOR UPDATE OF pr
    `, [batchId]);

    // ── Write actual consumption to production_ingredient_usage ──────────────
    // Scale actual usage proportionally to yield
    const yieldRatio = qtyPlanned > 0 ? qtyActual / qtyPlanned : 1;
    let   ingredientCost = 0;

    for (const res of reservations) {
      const actualUsed = parseFloat(res.quantity_reserved) * yieldRatio;
      const avgCost    = parseFloat(res.avg_cost);
      ingredientCost  += actualUsed * avgCost;

      // If actual < reserved, restore the difference to ingredient stock
      const unused = parseFloat(res.quantity_reserved) - actualUsed;
      if (unused > 0.0001) {
        await client.query(
          `UPDATE ingredients
           SET  current_stock = current_stock + $1, updated_at = NOW()
           WHERE id = $2`,
          [unused, res.ingredient_id]
        );
      }

      // Insert usage snapshot
      await client.query(`
        INSERT INTO production_ingredient_usage
          (batch_id, ingredient_id, quantity_used, unit, cost_at_time)
        VALUES ($1,$2,$3,$4,$5)
        ON CONFLICT DO NOTHING
      `, [batchId, res.ingredient_id, actualUsed, res.unit, avgCost]);

      // Mark reservation released
      await client.query(
        `UPDATE production_reservations SET is_released = TRUE WHERE id = $1`,
        [res.id]
      );
    }

    // Final costs
    const labourCost  = parseFloat(batch.labour_cost || 0);
    const totalCost   = ingredientCost + labourCost;
    const costPerUnit = qtyActual > 0 ? totalCost / qtyActual : 0;

    // ── Add finished goods to inventory ────────────────────────────────────
    // Lock inventory row for the finished product
    const { rows: invRows } = await client.query(
      `SELECT inv.*, p.name AS product_name, p.is_active
       FROM   inventory inv
       JOIN   products   p ON p.id = inv.product_id
       WHERE  inv.product_id = $1
       FOR UPDATE`,
      [batch.product_id]
    );

    let newQty;
    if (invRows[0]) {
      newQty = parseFloat(invRows[0].quantity_available) + qtyActual;
      await client.query(
        `UPDATE inventory
         SET  quantity_available = $1,
              last_updated_by    = $2,
              updated_at         = NOW()
         WHERE product_id = $3`,
        [newQty, userId, batch.product_id]
      );
    } else {
      // Auto-create inventory row if it doesn't exist
      newQty = qtyActual;
      await client.query(
        `INSERT INTO inventory (product_id, quantity_available, reorder_level, last_updated_by)
         VALUES ($1,$2,10,$3)`,
        [batch.product_id, newQty, userId]
      );
    }

    // ── Write finished-goods ledger entry ──────────────────────────────────
    await _writeLedger(client, {
      product_id:     batch.product_id,
      qty_change:     qtyActual,
      balance_after:  newQty,
      movement_type:  'production',
      reference_id:   batchId,
      reference_table:'production_batches',
      notes:          `Batch ${batch.batch_number} completed. Yield: ${yieldPct}%`,
      created_by:     userId,
    });

    // ── If wastage > 0, write a wastage ledger entry (informational) ────────
    if (qtyWastage > 0) {
      await _writeLedger(client, {
        product_id:     batch.product_id,
        qty_change:     -qtyWastage,
        balance_after:  newQty - qtyWastage,  // informational only; not deducted from stock
        movement_type:  'wastage',
        reference_id:   batchId,
        reference_table:'production_batches',
        notes:          `Wastage from batch ${batch.batch_number}`,
        created_by:     userId,
      });
    }

    // ── Update batch → completed ──────────────────────────────────────────
    const { rows: completed } = await client.query(`
      UPDATE production_batches
      SET  status          = 'completed',
           completed_at    = NOW(),
           quantity_produced = $1,
           quantity_actual  = $1,
           wastage_qty      = $2,
           yield_pct        = $3,
           ingredient_cost  = $4,
           total_cost       = $5,
           cost_per_unit    = $6,
           notes            = COALESCE($7, notes),
           updated_at       = NOW()
      WHERE id = $8
      RETURNING *
    `, [qtyActual, qtyWastage, yieldPct, ingredientCost, totalCost, costPerUnit, notes, batchId]);

    await client.query('COMMIT');

    return {
      batch:               completed[0],
      quantity_actual:     qtyActual,
      quantity_planned:    qtyPlanned,
      wastage_qty:         qtyWastage,
      yield_pct:           yieldPct,
      ingredient_cost:     parseFloat(ingredientCost.toFixed(2)),
      labour_cost:         labourCost,
      total_cost:          parseFloat(totalCost.toFixed(2)),
      cost_per_unit:       parseFloat(costPerUnit.toFixed(4)),
      inventory_updated: {
        product_id:    batch.product_id,
        product_name:  batch.product_name,
        previous_qty:  invRows[0] ? parseFloat(invRows[0].quantity_available) : 0,
        added_qty:     qtyActual,
        new_qty:       newQty,
      },
      message: `Batch ${completed[0].batch_number} completed. ${qtyActual} ${batch.product_unit} added to inventory.`,
    };

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── 6. cancelBatch ────────────────────────────────────────────────────────────
/**
 * Transitions batch: pending | in_progress → cancelled
 *
 * Steps:
 *   a. Lock batch row
 *   b. Validate status is pending or in_progress
 *   c. If in_progress: restore reserved ingredient stock
 *   d. Mark reservations released
 *   e. Update batch → cancelled
 */
async function cancelBatch(batchId, data, userId) {
  const { reason } = data;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: batchRows } = await client.query(`
      SELECT pb.*, p.name AS product_name
      FROM   production_batches pb
      JOIN   products            p ON p.id = pb.product_id
      WHERE  pb.id = $1
      FOR UPDATE OF pb
    `, [batchId]);

    if (!batchRows[0]) {
      throw Object.assign(new Error('Production batch not found'), { status: 404 });
    }
    const batch = batchRows[0];

    // FSM guard: can only cancel pending or in_progress
    if (!['pending', 'in_progress'].includes(batch.status)) {
      throw Object.assign(
        new Error(`Batch is '${batch.status}'. Only 'pending' or 'in_progress' batches can be cancelled.`),
        { status: 409, code: 'INVALID_TRANSITION' }
      );
    }

    let restoredIngredients = [];

    // If in_progress: restore ingredient stock from reservations
    if (batch.status === 'in_progress') {
      const { rows: reservations } = await client.query(`
        SELECT pr.*, i.name AS ingredient_name
        FROM   production_reservations pr
        JOIN   ingredients             i ON i.id = pr.ingredient_id
        WHERE  pr.batch_id = $1 AND pr.is_released = FALSE
        FOR UPDATE OF pr
      `, [batchId]);

      for (const res of reservations) {
        // Restore stock
        await client.query(
          `UPDATE ingredients
           SET  current_stock = current_stock + $1, updated_at = NOW()
           WHERE id = $2`,
          [res.quantity_reserved, res.ingredient_id]
        );

        // Mark reservation released
        await client.query(
          `UPDATE production_reservations SET is_released = TRUE WHERE id = $1`,
          [res.id]
        );

        restoredIngredients.push({
          ingredient_id:   res.ingredient_id,
          name:            res.ingredient_name,
          quantity_restored: parseFloat(res.quantity_reserved),
          unit:            res.unit,
        });
      }
    }

    // Update batch → cancelled
    const { rows: cancelled } = await client.query(`
      UPDATE production_batches
      SET  status        = 'cancelled',
           cancelled_at  = NOW(),
           cancel_reason = $1,
           updated_at    = NOW()
      WHERE id = $2
      RETURNING *
    `, [reason, batchId]);

    await client.query('COMMIT');

    return {
      batch:                cancelled[0],
      restored_ingredients: restoredIngredients,
      message: `Batch ${cancelled[0].batch_number} cancelled.${
        restoredIngredients.length > 0
          ? ` ${restoredIngredients.length} ingredient reservation(s) restored.`
          : ''
      }`,
    };

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  list,
  getById,
  createBatch,
  startBatch,
  completeBatch,
  cancelBatch,
};
