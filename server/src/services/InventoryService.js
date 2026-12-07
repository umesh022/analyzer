'use strict';
/**
 * InventoryService.js
 *
 * All database interactions for:
 *   inventory          — current stock levels per product
 *   inventory_ledger   — immutable movement audit trail
 *
 * Business rules enforced here (not in controllers):
 *   1. Stock cannot go negative — every stock-out checks BEFORE updating.
 *   2. Every movement (in / out / adjust) writes an inventory_ledger row.
 *   3. Soft-deleted products (is_active = FALSE) cannot receive movements.
 *   4. All multi-step writes run inside a PostgreSQL transaction.
 *   5. Inventory valuation uses WAVG (Weighted Average Cost).
 *
 * Zero SQL interpolation — every value passed as a $N parameter.
 */

const db = require('../db');

// ── Whitelists ────────────────────────────────────────────────────────────────
const SORTABLE_INVENTORY = new Set([
  'product_name', 'quantity_available', 'reorder_level',
  'stock_value',  'updated_at',
]);

const SORTABLE_LEDGER = new Set([
  'created_at', 'product_name', 'movement_type', 'qty_change', 'balance_after',
]);

// ── Internal helpers ──────────────────────────────────────────────────────────

/**
 * Fetch the inventory row for a product and lock it for update.
 * Must be called inside an active transaction client.
 * Throws 404 if the product does not exist in the inventory table.
 */
async function _lockInventoryRow(client, productId) {
  const { rows } = await client.query(
    `SELECT inv.*, p.name AS product_name, p.is_active, p.unit, p.selling_price
     FROM   inventory inv
     JOIN   products  p  ON p.id = inv.product_id
     WHERE  inv.product_id = $1
     FOR UPDATE`,
    [productId]
  );

  if (!rows[0]) {
    throw Object.assign(
      new Error(`No inventory record found for product id ${productId}`),
      { status: 404, code: 'INVENTORY_NOT_FOUND' }
    );
  }
  return rows[0];
}

/**
 * Write one inventory_ledger row.
 * Must be called inside an active transaction client.
 */
async function _writeLedger(client, {
  product_id,
  qty_change,
  balance_after,
  movement_type,
  reference_id    = null,
  reference_table = null,
  notes           = null,
  created_by      = null,
}) {
  await client.query(
    `INSERT INTO inventory_ledger
       (product_id, qty_change, balance_after, movement_type,
        reference_id, reference_table, notes, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      product_id, qty_change, balance_after, movement_type,
      reference_id, reference_table, notes, created_by,
    ]
  );
}

// ── 1. list — paginated inventory with valuation ──────────────────────────────
/**
 * @param {{
 *   page, limit, sort, order, search,
 *   category_id, stock_status
 * }} opts
 */
async function list(opts = {}) {
  const {
    page         = 1,
    limit        = 20,
    sort         = 'product_name',
    order        = 'ASC',
    search       = '',
    category_id,
    stock_status = 'all',
  } = opts;

  const sortCol = SORTABLE_INVENTORY.has(sort) ? sort : 'product_name';
  const sortDir = order === 'DESC' ? 'DESC' : 'ASC';

  const params = [];
  const where  = ['p.is_active = TRUE'];   // always filter to active products

  if (category_id) {
    params.push(category_id);
    where.push(`p.category_id = $${params.length}`);
  }

  if (search) {
    params.push(`%${search}%`);
    where.push(`p.name ILIKE $${params.length}`);
  }

  // stock_status filter — applied as a HAVING-style expression via subquery
  let statusFilter = '';
  if (stock_status === 'out_of_stock')   statusFilter = 'AND inv.quantity_available = 0';
  if (stock_status === 'low_stock')      statusFilter = 'AND inv.quantity_available > 0 AND inv.quantity_available <= inv.reorder_level';
  if (stock_status === 'healthy')        statusFilter = 'AND inv.quantity_available > inv.reorder_level';
  if (stock_status === 'near_capacity')  statusFilter = 'AND inv.max_capacity IS NOT NULL AND inv.quantity_available >= inv.max_capacity * 0.9';

  const whereClause = `WHERE ${where.join(' AND ')}`;

  // ── COUNT ──────────────────────────────────────────────────────────────────
  const countSql = `
    SELECT COUNT(*) AS total
    FROM   inventory inv
    JOIN   products  p  ON p.id = inv.product_id
    ${whereClause}
    ${statusFilter}
  `;
  const { rows: countRows } = await db.query(countSql, params);
  const total = parseInt(countRows[0].total, 10);

  // ── DATA with valuation ────────────────────────────────────────────────────
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  // Weighted Average Cost = SUM(total_cost) / SUM(qty) from all purchases
  const dataSql = `
    SELECT
      inv.id                                                   AS inventory_id,
      p.id                                                     AS product_id,
      p.name                                                   AS product_name,
      p.unit,
      p.selling_price,
      c.name                                                   AS category_name,
      inv.quantity_available,
      inv.reorder_level,
      inv.max_capacity,
      inv.last_stocktake_at,
      inv.updated_at,

      -- Weighted Average Cost (WAVG) from ingredient purchases (raw material)
      COALESCE(wavg.avg_cost, 0)                               AS avg_unit_cost,

      -- Stock value = qty × avg_cost
      ROUND(inv.quantity_available * COALESCE(wavg.avg_cost, 0), 2)
                                                               AS stock_value,

      -- Potential revenue = qty × selling_price
      ROUND(inv.quantity_available * p.selling_price, 2)       AS potential_revenue,

      -- Stock status
      CASE
        WHEN inv.quantity_available = 0
          THEN 'out_of_stock'
        WHEN inv.quantity_available <= inv.reorder_level
          THEN 'low_stock'
        WHEN inv.max_capacity IS NOT NULL
         AND inv.quantity_available >= inv.max_capacity * 0.9
          THEN 'near_capacity'
        ELSE 'healthy'
      END                                                      AS stock_status,

      -- Days of stock remaining (based on last 30-day avg daily sales)
      CASE
        WHEN COALESCE(sales30.daily_avg, 0) > 0
        THEN ROUND(inv.quantity_available / sales30.daily_avg, 1)
        ELSE NULL
      END                                                      AS days_of_stock

    FROM inventory inv
    JOIN products   p     ON p.id  = inv.product_id
    LEFT JOIN categories c ON c.id = p.category_id

    -- WAVG cost from production batches (last 90 days)
    LEFT JOIN (
      SELECT  product_id,
              SUM(ingredient_cost) / NULLIF(SUM(quantity_produced), 0) AS avg_cost
      FROM    production_batches
      WHERE   production_date >= CURRENT_DATE - INTERVAL '90 days'
      GROUP BY product_id
    ) wavg ON wavg.product_id = p.id

    -- Average daily sales over last 30 days
    LEFT JOIN (
      SELECT  product_id,
              SUM(quantity_sold) / 30.0 AS daily_avg
      FROM    sales
      WHERE   sale_date >= CURRENT_DATE - INTERVAL '30 days'
      GROUP BY product_id
    ) sales30 ON sales30.product_id = p.id

    ${whereClause}
    ${statusFilter}

    ORDER BY ${
      sortCol === 'product_name' ? 'p.name' :
      sortCol === 'stock_value'  ? 'stock_value' :
      `inv.${sortCol}`
    } ${sortDir}

    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `;

  const { rows: data } = await db.query(dataSql, params);

  // ── Totals for the whole filtered set (not just this page) ─────────────────
  const { rows: totals } = await db.query(`
    SELECT
      COALESCE(SUM(inv.quantity_available), 0)                       AS total_units,
      COALESCE(SUM(ROUND(inv.quantity_available * p.selling_price, 2)), 0) AS total_potential_revenue,
      COUNT(*) FILTER (WHERE inv.quantity_available = 0)              AS out_of_stock_count,
      COUNT(*) FILTER (WHERE inv.quantity_available > 0
                         AND inv.quantity_available <= inv.reorder_level) AS low_stock_count
    FROM inventory inv
    JOIN products p ON p.id = inv.product_id
    ${whereClause}
    ${statusFilter}
  `, params.slice(0, params.length - 2));   // exclude LIMIT/OFFSET

  return {
    data,
    summary: {
      total_units:             parseFloat(totals[0].total_units),
      total_potential_revenue: parseFloat(totals[0].total_potential_revenue),
      out_of_stock_count:      parseInt(totals[0].out_of_stock_count,  10),
      low_stock_count:         parseInt(totals[0].low_stock_count,     10),
    },
    meta: {
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
      has_next:    page * limit < total,
      has_prev:    page > 1,
      filters: {
        search:       search       || null,
        category_id:  category_id  ?? null,
        stock_status,
      },
    },
  };
}

// ── 2. getByProductId — single product inventory detail ───────────────────────
async function getByProductId(productId) {
  const { rows } = await db.query(`
    SELECT
      inv.*,
      p.name         AS product_name,
      p.unit,
      p.selling_price,
      p.is_active,
      c.name         AS category_name,
      COALESCE(wavg.avg_cost, 0)                                     AS avg_unit_cost,
      ROUND(inv.quantity_available * COALESCE(wavg.avg_cost, 0), 2)  AS stock_value,
      ROUND(inv.quantity_available * p.selling_price, 2)             AS potential_revenue,
      CASE
        WHEN inv.quantity_available = 0  THEN 'out_of_stock'
        WHEN inv.quantity_available <= inv.reorder_level THEN 'low_stock'
        WHEN inv.max_capacity IS NOT NULL
         AND inv.quantity_available >= inv.max_capacity * 0.9 THEN 'near_capacity'
        ELSE 'healthy'
      END AS stock_status,
      -- Last 5 ledger entries for context
      COALESCE(
        (SELECT JSON_AGG(l ORDER BY l.created_at DESC)
         FROM  (
           SELECT il.qty_change, il.movement_type, il.balance_after,
                  il.notes, il.created_at
           FROM   inventory_ledger il
           WHERE  il.product_id = $1
           ORDER  BY il.created_at DESC
           LIMIT  5
         ) l
        ), '[]'
      ) AS recent_movements
    FROM  inventory inv
    JOIN  products   p   ON p.id  = inv.product_id
    LEFT  JOIN categories c ON c.id = p.category_id
    LEFT  JOIN (
      SELECT  product_id,
              SUM(ingredient_cost) / NULLIF(SUM(quantity_produced), 0) AS avg_cost
      FROM    production_batches
      WHERE   production_date >= CURRENT_DATE - INTERVAL '90 days'
      GROUP BY product_id
    ) wavg ON wavg.product_id = p.id
    WHERE inv.product_id = $1
  `, [productId]);

  if (!rows[0]) {
    throw Object.assign(
      new Error(`Inventory record not found for product id ${productId}`),
      { status: 404 }
    );
  }
  return rows[0];
}

// ── 3. stockIn — receive stock ────────────────────────────────────────────────
/**
 * @param {{
 *   product_id, quantity, movement_type?,
 *   reference_id?, reference_table?, unit_cost?, notes?
 * }} data
 * @param {number} userId
 */
async function stockIn(data, userId) {
  const {
    product_id,
    quantity,
    movement_type   = 'adjustment',
    reference_id    = null,
    reference_table = null,
    unit_cost       = null,
    notes           = null,
  } = data;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Lock the row and enforce business rules
    const inv = await _lockInventoryRow(client, product_id);

    // Business rule: soft-deleted product cannot receive stock
    if (!inv.is_active) {
      throw Object.assign(
        new Error(`Product '${inv.product_name}' is inactive and cannot receive inventory`),
        { status: 409, code: 'PRODUCT_INACTIVE' }
      );
    }

    const newQty = parseFloat(inv.quantity_available) + parseFloat(quantity);

    // Update inventory
    await client.query(
      `UPDATE inventory
       SET  quantity_available = $1,
            last_updated_by    = $2,
            updated_at         = NOW()
       WHERE product_id = $3`,
      [newQty, userId, product_id]
    );

    // Write immutable ledger entry
    await _writeLedger(client, {
      product_id,
      qty_change:    parseFloat(quantity),
      balance_after: newQty,
      movement_type,
      reference_id,
      reference_table,
      notes,
      created_by: userId,
    });

    // If unit_cost provided, could update WAVG — left to production module
    // but we store it in notes for traceability
    if (unit_cost !== null) {
      await client.query(
        `UPDATE inventory_ledger
         SET notes = COALESCE(notes || ' ', '') || $1
         WHERE product_id = $2
         AND   created_at = (SELECT MAX(created_at) FROM inventory_ledger WHERE product_id = $2)`,
        [`[unit_cost: ${unit_cost}]`, product_id]
      );
    }

    await client.query('COMMIT');

    return {
      product_id,
      product_name:       inv.product_name,
      previous_quantity:  parseFloat(inv.quantity_available),
      quantity_added:     parseFloat(quantity),
      new_quantity:       newQty,
      movement_type,
      message:            `Stock in recorded: +${quantity} ${inv.unit}`,
    };

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── 4. stockOut — dispatch / consume stock ────────────────────────────────────
/**
 * @param {{
 *   product_id, quantity, movement_type,
 *   reference_id?, reference_table?, notes?
 * }} data
 * @param {number} userId
 */
async function stockOut(data, userId) {
  const {
    product_id,
    quantity,
    movement_type,
    reference_id    = null,
    reference_table = null,
    notes           = null,
  } = data;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const inv = await _lockInventoryRow(client, product_id);

    // Business rule: soft-deleted product
    if (!inv.is_active) {
      throw Object.assign(
        new Error(`Product '${inv.product_name}' is inactive`),
        { status: 409, code: 'PRODUCT_INACTIVE' }
      );
    }

    // Business rule #1: stock cannot go negative
    const currentQty = parseFloat(inv.quantity_available);
    const requested  = parseFloat(quantity);

    if (requested > currentQty) {
      throw Object.assign(
        new Error(
          `Insufficient stock for '${inv.product_name}'. ` +
          `Available: ${currentQty} ${inv.unit}, Requested: ${requested} ${inv.unit}`
        ),
        { status: 409, code: 'INSUFFICIENT_STOCK' }
      );
    }

    const newQty = currentQty - requested;

    await client.query(
      `UPDATE inventory
       SET  quantity_available = $1,
            last_updated_by    = $2,
            updated_at         = NOW()
       WHERE product_id = $3`,
      [newQty, userId, product_id]
    );

    await _writeLedger(client, {
      product_id,
      qty_change:    -requested,          // negative = out
      balance_after: newQty,
      movement_type,
      reference_id,
      reference_table,
      notes,
      created_by: userId,
    });

    await client.query('COMMIT');

    return {
      product_id,
      product_name:       inv.product_name,
      previous_quantity:  currentQty,
      quantity_removed:   requested,
      new_quantity:       newQty,
      movement_type,
      low_stock_alert:    newQty <= parseFloat(inv.reorder_level),
      message:            `Stock out recorded: -${quantity} ${inv.unit}`,
    };

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── 5. adjust — manual stocktake / correction ─────────────────────────────────
/**
 * Sets quantity_available to an absolute new value.
 * Used for stocktakes, discrepancy corrections.
 *
 * @param {{
 *   product_id, new_quantity, reason,
 *   reorder_level?, max_capacity?
 * }} data
 * @param {number} userId
 */
async function adjust(data, userId) {
  const {
    product_id,
    new_quantity,
    reason,
    reorder_level = undefined,
    max_capacity  = undefined,
  } = data;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const inv = await _lockInventoryRow(client, product_id);

    if (!inv.is_active) {
      throw Object.assign(
        new Error(`Product '${inv.product_name}' is inactive`),
        { status: 409, code: 'PRODUCT_INACTIVE' }
      );
    }

    const currentQty     = parseFloat(inv.quantity_available);
    const targetQty      = parseFloat(new_quantity);
    const qtyChange      = targetQty - currentQty;    // can be negative

    // Build dynamic UPDATE: only change reorder_level / max_capacity if supplied
    const setClauses   = [
      'quantity_available = $1',
      'last_stocktake_at  = NOW()',
      'last_updated_by    = $2',
      'updated_at         = NOW()',
    ];
    const updateParams = [targetQty, userId, product_id];
    let   paramIdx     = 4;

    if (reorder_level !== undefined) {
      setClauses.push(`reorder_level = $${paramIdx}`);
      updateParams.splice(paramIdx - 1, 0, reorder_level);
      paramIdx++;
    }
    if (max_capacity !== undefined) {
      setClauses.push(`max_capacity = $${paramIdx}`);
      updateParams.splice(paramIdx - 1, 0, max_capacity);
    }

    // Fix param positions: product_id is always last
    const productIdIdx = updateParams.length;
    updateParams[updateParams.indexOf(product_id)] = product_id;

    await client.query(
      `UPDATE inventory SET ${setClauses.join(', ')} WHERE product_id = $${productIdIdx}`,
      updateParams
    );

    await _writeLedger(client, {
      product_id,
      qty_change:    qtyChange,
      balance_after: targetQty,
      movement_type: 'adjustment',
      notes:         reason,
      created_by:    userId,
    });

    await client.query('COMMIT');

    return {
      product_id,
      product_name:       inv.product_name,
      previous_quantity:  currentQty,
      new_quantity:       targetQty,
      qty_change:         qtyChange,
      movement_type:      'adjustment',
      message:            `Inventory adjusted from ${currentQty} to ${targetQty} ${inv.unit}`,
    };

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── 6. getLedger — paginated audit trail ──────────────────────────────────────
/**
 * @param {{
 *   page, limit, product_id?,
 *   movement_type?, from?, to?
 * }} opts
 */
async function getLedger(opts = {}) {
  const {
    page          = 1,
    limit         = 50,
    sort          = 'created_at',
    order         = 'DESC',
    product_id,
    movement_type,
    from,
    to,
  } = opts;

  const sortCol = SORTABLE_LEDGER.has(sort) ? sort : 'created_at';
  const sortDir = order === 'ASC' ? 'ASC' : 'DESC';

  const params = [];
  const where  = [];

  if (product_id) {
    params.push(product_id);
    where.push(`il.product_id = $${params.length}`);
  }

  if (movement_type) {
    params.push(movement_type);
    where.push(`il.movement_type = $${params.length}`);
  }

  if (from) {
    params.push(from);
    where.push(`il.created_at >= $${params.length}`);
  }

  if (to) {
    params.push(to);
    where.push(`il.created_at <= $${params.length}`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // COUNT
  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM inventory_ledger il ${whereClause}`,
    params
  );
  const total = parseInt(countRows[0].total, 10);

  // DATA
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const { rows: data } = await db.query(`
    SELECT
      il.id,
      il.product_id,
      p.name         AS product_name,
      p.unit,
      il.qty_change,
      il.balance_after,
      il.movement_type,
      il.reference_id,
      il.reference_table,
      il.notes,
      u.name         AS created_by_name,
      il.created_at
    FROM   inventory_ledger il
    JOIN   products          p ON p.id = il.product_id
    LEFT   JOIN users        u ON u.id = il.created_by
    ${whereClause}
    ORDER BY ${sortCol === 'product_name' ? 'p.name' : `il.${sortCol}`} ${sortDir}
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
      filters: {
        product_id:    product_id    ?? null,
        movement_type: movement_type ?? null,
        from:          from          ?? null,
        to:            to            ?? null,
      },
    },
  };
}

// ── 7. getLowStock — products at or below reorder level ───────────────────────
/**
 * @param {{ page, limit, category_id? }} opts
 */
async function getLowStock(opts = {}) {
  const { page = 1, limit = 50, category_id } = opts;

  const params = [];
  const where  = [
    'p.is_active = TRUE',
    '(inv.quantity_available <= inv.reorder_level OR inv.quantity_available = 0)',
  ];

  if (category_id) {
    params.push(category_id);
    where.push(`p.category_id = $${params.length}`);
  }

  const whereClause = `WHERE ${where.join(' AND ')}`;

  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total
     FROM inventory inv JOIN products p ON p.id = inv.product_id
     ${whereClause}`,
    params
  );
  const total = parseInt(countRows[0].total, 10);

  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const { rows: data } = await db.query(`
    SELECT
      p.id               AS product_id,
      p.name             AS product_name,
      p.unit,
      c.name             AS category_name,
      inv.quantity_available,
      inv.reorder_level,
      inv.max_capacity,
      CASE WHEN inv.quantity_available = 0 THEN 'out_of_stock' ELSE 'low_stock' END
                         AS alert_level,
      inv.reorder_level - inv.quantity_available
                         AS shortage,                     -- units below reorder
      -- Suggested restock quantity: bring up to 2× reorder level
      GREATEST(0, inv.reorder_level * 2 - inv.quantity_available)
                         AS suggested_restock,
      -- Last supplier for this product (from ingredient purchases, as reference)
      sup_last.name      AS last_supplier_name,
      inv.updated_at
    FROM inventory inv
    JOIN products   p  ON p.id  = inv.product_id
    LEFT JOIN categories c ON c.id = p.category_id
    -- Last supplier (heuristic via sales ↔ ingredient link — informational only)
    LEFT JOIN LATERAL (
      SELECT s.name
      FROM   ingredient_purchases ip
      JOIN   suppliers s ON s.id = ip.supplier_id
      WHERE  ip.created_at = (
               SELECT MAX(ip2.created_at)
               FROM   ingredient_purchases ip2
               WHERE  ip2.supplier_id = ip.supplier_id
             )
      LIMIT 1
    ) sup_last ON TRUE
    ${whereClause}
    ORDER BY inv.quantity_available ASC, p.name ASC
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
    },
    alert: total > 0
      ? `${total} product(s) require immediate restocking`
      : 'All stock levels are healthy',
  };
}

module.exports = {
  list,
  getByProductId,
  stockIn,
  stockOut,
  adjust,
  getLedger,
  getLowStock,
};
