'use strict';
/**
 * OrderService.js
 *
 * Full order lifecycle with inventory integration.
 *
 * Status FSM (task-specified):
 *   draft ──────────────────────────────────────────────────────► cancelled
 *   draft     → confirmed  (reserve inventory via FOR UPDATE)
 *   confirmed → preparing
 *   confirmed ──────────────────────────────────────────────────► cancelled
 *   preparing → ready
 *   preparing ──────────────────────────────────────────────────► cancelled
 *   ready     → dispatched (deduct inventory + ledger entry)
 *   ready     ──────────────────────────────────────────────────► cancelled
 *   dispatched → delivered (immutable after this)
 *   delivered  → immutable
 *
 * Inventory integration:
 *   CONFIRM   → reserve stock (inventory.quantity_available locked, qty_reserved set)
 *   DISPATCH  → deduct stock (inventory -= qty), ledger: order_dispatch
 *   CANCEL    → restore reserved stock (if was confirmed/preparing/ready),
 *               ledger: order_cancel
 *
 * Rules:
 *   • Unit price ALWAYS from products.selling_price in DB — never trusted from client.
 *   • Totals (subtotal, discount_amt, tax_amt, total_amount) are GENERATED columns.
 *   • All multi-step writes run inside BEGIN/COMMIT with FOR UPDATE row locks.
 *   • No string interpolation in SQL — $N parameters only.
 */

const db = require('../db');

// ── Whitelists ────────────────────────────────────────────────────────────────
const SORTABLE = new Set([
  'created_at', 'order_number', 'total_amount', 'order_date', 'customer_name',
]);

// FSM: allowed next statuses for each current status
const STATUS_TRANSITIONS = {
  draft:        ['confirmed', 'cancelled'],
  pending:      ['confirmed', 'cancelled'],      // legacy alias for draft
  confirmed:    ['preparing', 'cancelled'],
  preparing:    ['ready', 'cancelled'],
  in_production:['ready', 'cancelled'],           // legacy alias for preparing
  ready:        ['dispatched', 'cancelled'],
  dispatched:   ['delivered'],
  delivered:    [],                               // immutable
  cancelled:    [],                               // immutable
  returned:     [],                               // immutable
};

// Statuses that hold reserved inventory (must be released on cancel)
const HAS_RESERVATION = new Set(['confirmed', 'preparing', 'in_production', 'ready']);

// ── Internal helpers ──────────────────────────────────────────────────────────

/** Write one audit log entry — non-fatal if it fails. */
async function _audit(client, {
  order_id, event, from_status = null, to_status = null,
  performed_by = null, metadata = null,
}) {
  try {
    await client.query(
      `INSERT INTO order_audit_log
         (order_id, event, from_status, to_status, performed_by, metadata)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [order_id, event, from_status, to_status, performed_by,
       metadata ? JSON.stringify(metadata) : null]
    );
  } catch (err) {
    console.error('[order:audit] Failed to write audit:', err.message);
  }
}

/** Write one inventory_ledger row (same schema as InventoryService). */
async function _writeLedger(client, {
  product_id, qty_change, balance_after, movement_type,
  reference_id = null, reference_table = null,
  notes = null, created_by = null,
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

/**
 * Fetch and lock an inventory row for UPDATE.
 * Returns the row; throws 404 if missing.
 */
async function _lockInventory(client, productId) {
  const { rows } = await client.query(
    `SELECT inv.*, p.name AS product_name, p.unit
     FROM   inventory inv
     JOIN   products   p ON p.id = inv.product_id
     WHERE  inv.product_id = $1
     FOR UPDATE`,
    [productId]
  );
  if (!rows[0]) {
    throw Object.assign(
      new Error(`No inventory row for product id ${productId}`),
      { status: 409, code: 'INVENTORY_NOT_FOUND' }
    );
  }
  return rows[0];
}

// ── 1. list ───────────────────────────────────────────────────────────────────
async function list(opts = {}) {
  const {
    page           = 1,
    limit          = 20,
    sort           = 'created_at',
    order          = 'DESC',
    status,
    payment_status,
    search,
    customer,
    from,
    to,
  } = opts;

  const sortCol = SORTABLE.has(sort) ? sort : 'created_at';
  const sortDir = order === 'ASC' ? 'ASC' : 'DESC';

  const params = [];
  const where  = [];

  if (status && status !== 'all') {
    params.push(status);
    where.push(`o.status = $${params.length}`);
  }
  if (payment_status && payment_status !== 'all') {
    params.push(payment_status);
    where.push(`o.payment_status = $${params.length}`);
  }
  if (search) {
    params.push(`%${search}%`);
    where.push(
      `(o.order_number ILIKE $${params.length} OR o.customer_name ILIKE $${params.length}` +
      ` OR o.customer_phone ILIKE $${params.length} OR o.customer_email ILIKE $${params.length})`
    );
  }
  if (customer) {
    params.push(`%${customer}%`);
    where.push(`o.customer_name ILIKE $${params.length}`);
  }
  if (from) {
    params.push(from);
    where.push(`o.order_date >= $${params.length}`);
  }
  if (to) {
    params.push(to);
    where.push(`o.order_date <= $${params.length}`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // ── COUNT ──────────────────────────────────────────────────────────────────
  const { rows: countRows } = await db.query(
    `SELECT COUNT(*) AS total FROM orders o ${whereClause}`, params
  );
  const total = parseInt(countRows[0].total, 10);

  // ── DATA ───────────────────────────────────────────────────────────────────
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const sortExpr = sortCol === 'customer_name' ? 'o.customer_name'
    : sortCol === 'total_amount'               ? 'o.total_amount'
    : `o.${sortCol}`;

  const { rows: data } = await db.query(`
    SELECT
      o.id,
      o.order_number,
      o.order_date,
      o.delivery_date,
      o.status,
      o.customer_name,
      o.customer_phone,
      o.customer_email,
      o.subtotal,
      o.discount_pct,
      o.discount_amt,
      o.tax_pct,
      o.tax_amt,
      o.total_amount,
      o.payment_status,
      o.payment_method,
      o.notes,
      u.name         AS created_by_name,
      o.created_at,
      o.updated_at,
      COUNT(oi.id)   AS total_line_items,
      COALESCE(SUM(oi.quantity), 0) AS total_units
    FROM   orders o
    LEFT   JOIN users       u  ON u.id  = o.created_by
    LEFT   JOIN order_items oi ON oi.order_id = o.id
    ${whereClause}
    GROUP BY o.id, o.order_number, o.order_date, o.delivery_date, o.status,
             o.customer_name, o.customer_phone, o.customer_email, o.subtotal,
             o.discount_pct, o.discount_amt, o.tax_pct, o.tax_amt,
             o.total_amount, o.payment_status, o.payment_method, o.notes,
             u.name, o.created_at, o.updated_at
    ORDER BY ${sortExpr} ${sortDir}
    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `, params);

  return {
    success: true,
    data,
    meta: {
      total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
      has_next:    page * limit < total,
      has_prev:    page > 1,
      filters: {
        status:         status         ?? 'all',
        payment_status: payment_status ?? 'all',
        search:         search         ?? null,
        from:           from           ?? null,
        to:             to             ?? null,
      },
    },
  };
}

// ── 2. getById ────────────────────────────────────────────────────────────────
async function getById(orderId) {
  const { rows: orders } = await db.query(`
    SELECT
      o.*,
      u.name AS created_by_name
    FROM   orders o
    LEFT   JOIN users u ON u.id = o.created_by
    WHERE  o.id = $1
  `, [orderId]);

  if (!orders[0]) {
    throw Object.assign(new Error('Order not found'), { status: 404 });
  }

  const { rows: items } = await db.query(`
    SELECT
      oi.id,
      oi.product_id,
      p.name     AS product_name,
      p.unit     AS product_unit,
      oi.quantity,
      oi.unit_price,
      oi.line_total,
      oi.qty_reserved,
      oi.qty_dispatched,
      oi.notes,
      oi.created_at
    FROM   order_items oi
    JOIN   products    p ON p.id = oi.product_id
    WHERE  oi.order_id = $1
    ORDER  BY p.name
  `, [orderId]);

  const { rows: auditLog } = await db.query(`
    SELECT
      al.event,
      al.from_status,
      al.to_status,
      u.name  AS performed_by_name,
      al.metadata,
      al.created_at
    FROM   order_audit_log al
    LEFT   JOIN users u ON u.id = al.performed_by
    WHERE  al.order_id = $1
    ORDER  BY al.created_at DESC
    LIMIT  20
  `, [orderId]);

  return {
    success: true,
    data: {
      ...orders[0],
      items,
      audit_log: auditLog,
    },
  };
}

// ── 3. createOrder ────────────────────────────────────────────────────────────
/**
 * Creates an order in 'draft' status.
 *
 * Security: unit_price is ALWAYS read from products.selling_price — the
 * client-submitted price is IGNORED.  Totals are GENERATED columns in DB.
 */
async function createOrder(data, userId) {
  const {
    customer_name,
    customer_phone   = null,
    customer_email   = null,
    customer_address = null,
    delivery_date    = null,
    items,
    discount_pct     = 0,
    tax_pct          = 0,
    payment_method   = null,
    notes            = null,
  } = data;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // ── Fetch and validate all products at once ────────────────────────────
    const productIds = [...new Set(items.map(i => i.product_id))];
    const { rows: products } = await client.query(
      `SELECT id, name, selling_price, is_active
       FROM products WHERE id = ANY($1)`,
      [productIds]
    );

    const productMap = {};
    for (const p of products) {
      productMap[p.id] = p;
    }

    for (const item of items) {
      const p = productMap[item.product_id];
      if (!p) {
        throw Object.assign(
          new Error(`Product id ${item.product_id} not found`),
          { status: 404, code: 'PRODUCT_NOT_FOUND' }
        );
      }
      if (!p.is_active) {
        throw Object.assign(
          new Error(`Product '${p.name}' is inactive and cannot be ordered`),
          { status: 409, code: 'PRODUCT_INACTIVE' }
        );
      }
      if (parseFloat(item.quantity) <= 0) {
        throw Object.assign(
          new Error(`Quantity for '${p.name}' must be > 0`),
          { status: 400 }
        );
      }
    }

    // ── Create order header (order_number via trigger) ─────────────────────
    const { rows: orderRows } = await client.query(`
      INSERT INTO orders
        (customer_name, customer_phone, customer_email, customer_address,
         delivery_date, status, discount_pct, tax_pct, payment_method,
         notes, created_by)
      VALUES ($1,$2,$3,$4,$5,'draft',$6,$7,$8,$9,$10)
      RETURNING *
    `, [customer_name, customer_phone, customer_email, customer_address,
        delivery_date, discount_pct, tax_pct, payment_method, notes, userId]);

    const order = orderRows[0];

    // ── Insert line items (price from DB, never from client) ───────────────
    for (const item of items) {
      const dbPrice = parseFloat(productMap[item.product_id].selling_price);

      await client.query(`
        INSERT INTO order_items
          (order_id, product_id, quantity, unit_price, notes)
        VALUES ($1,$2,$3,$4,$5)
      `, [order.id, item.product_id, item.quantity, dbPrice, item.notes || null]);
    }

    // ── Fetch the final order with computed totals ─────────────────────────
    const { rows: finalOrder } = await client.query(
      `SELECT * FROM orders WHERE id = $1`, [order.id]
    );

    await _audit(client, {
      order_id:     order.id,
      event:        'order_created',
      to_status:    'draft',
      performed_by: userId,
      metadata:     { customer_name, item_count: items.length },
    });

    await client.query('COMMIT');

    const result = await getById(order.id);
    return result;

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── 4. updateOrder ────────────────────────────────────────────────────────────
/**
 * Updates the order header fields.
 * Only allowed when status is 'draft' or 'pending'.
 */
async function updateOrder(orderId, data, userId) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Lock order row
    const { rows: orderRows } = await client.query(
      `SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [orderId]
    );
    if (!orderRows[0]) {
      throw Object.assign(new Error('Order not found'), { status: 404 });
    }
    const cur = orderRows[0];

    // Only editable in draft / pending state
    if (!['draft', 'pending'].includes(cur.status)) {
      throw Object.assign(
        new Error(`Order cannot be edited in '${cur.status}' status. Only draft orders are editable.`),
        { status: 409, code: 'ORDER_NOT_EDITABLE' }
      );
    }

    const {
      customer_name    = cur.customer_name,
      customer_phone   = cur.customer_phone,
      customer_email   = cur.customer_email,
      customer_address = cur.customer_address,
      delivery_date    = cur.delivery_date,
      discount_pct     = cur.discount_pct,
      tax_pct          = cur.tax_pct,
      payment_method   = cur.payment_method,
      payment_status   = cur.payment_status,
      notes            = cur.notes,
    } = data;

    await client.query(`
      UPDATE orders
      SET  customer_name    = $1,
           customer_phone   = $2,
           customer_email   = $3,
           customer_address = $4,
           delivery_date    = $5,
           discount_pct     = $6,
           tax_pct          = $7,
           payment_method   = $8,
           payment_status   = $9,
           notes            = $10,
           updated_at       = NOW()
      WHERE id = $11
    `, [customer_name, customer_phone, customer_email, customer_address,
        delivery_date, discount_pct, tax_pct, payment_method, payment_status,
        notes, orderId]);

    await _audit(client, {
      order_id:     orderId,
      event:        'order_updated',
      performed_by: userId,
      metadata:     { fields: Object.keys(data) },
    });

    await client.query('COMMIT');
    return getById(orderId);

  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ── 5. updateStatus ───────────────────────────────────────────────────────────
/**
 * Explicit status transition with FSM validation + inventory integration.
 *
 * draft      → confirmed  : reserve inventory
 * ready      → dispatched : deduct inventory + ledger
 * anything   → cancelled  : (use cancelOrder instead — richer error handling)
 */
async function updateStatus(orderId, newStatus, notes, userId) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    // Lock order
    const { rows: orderRows } = await client.query(
      `SELECT o.*, u.name AS created_by_name
       FROM orders o LEFT JOIN users u ON u.id = o.created_by
       WHERE o.id = $1 FOR UPDATE OF o`,
      [orderId]
    );
    if (!orderRows[0]) {
      throw Object.assign(new Error('Order not found'), { status: 404 });
    }
    const order = orderRows[0];
    const fromStatus = order.status;

    // ── FSM validation ─────────────────────────────────────────────────────
    const allowed = STATUS_TRANSITIONS[fromStatus] || [];
    if (!allowed.includes(newStatus)) {
      throw Object.assign(
        new Error(
          `Cannot transition order from '${fromStatus}' to '${newStatus}'. ` +
          `Allowed next statuses: ${allowed.length ? allowed.join(', ') : 'none (terminal state)'}.`
        ),
        { status: 409, code: 'INVALID_TRANSITION' }
      );
    }

    // ── CONFIRM: reserve inventory ─────────────────────────────────────────
    if (newStatus === 'confirmed') {
      const { rows: items } = await client.query(
        `SELECT * FROM order_items WHERE order_id = $1`, [orderId]
      );

      const shortfalls = [];

      for (const item of items) {
        const inv = await _lockInventory(client, item.product_id);
        const available = parseFloat(inv.quantity_available);
        const needed    = parseFloat(item.quantity);

        if (available < needed) {
          shortfalls.push({
            product_id:   item.product_id,
            product_name: inv.product_name,
            needed,
            available,
            shortage:     parseFloat((needed - available).toFixed(2)),
          });
        }
      }

      if (shortfalls.length > 0) {
        throw Object.assign(
          new Error(`Cannot confirm order: insufficient inventory for ${shortfalls.length} product(s).`),
          { status: 409, code: 'INSUFFICIENT_INVENTORY', shortfalls }
        );
      }

      // All checks passed — reserve stock
      for (const item of items) {
        const inv    = await _lockInventory(client, item.product_id);
        const newQty = parseFloat(inv.quantity_available) - parseFloat(item.quantity);

        await client.query(
          `UPDATE inventory
           SET  quantity_available = $1, updated_at = NOW()
           WHERE product_id = $2`,
          [newQty, item.product_id]
        );

        await client.query(
          `UPDATE order_items SET qty_reserved = $1 WHERE id = $2`,
          [item.quantity, item.id]
        );

        // Ledger: reservation is not an order_dispatch yet — use adjustment
        // We just reduce available; the full deduction happens on dispatch.
        // This keeps ledger clean — only write on actual dispatch/cancel.
      }
    }

    // ── DISPATCH: deduct inventory + write ledger ──────────────────────────
    if (newStatus === 'dispatched') {
      const { rows: items } = await client.query(
        `SELECT * FROM order_items WHERE order_id = $1`, [orderId]
      );

      for (const item of items) {
        // Inventory was already reserved at confirm time — just write ledger
        const { rows: invRows } = await client.query(
          `SELECT inv.quantity_available, p.name AS product_name
           FROM inventory inv JOIN products p ON p.id = inv.product_id
           WHERE inv.product_id = $1`,
          [item.product_id]
        );

        if (invRows[0]) {
          await _writeLedger(client, {
            product_id:     item.product_id,
            qty_change:     -parseFloat(item.quantity),
            balance_after:  parseFloat(invRows[0].quantity_available),  // already deducted at confirm
            movement_type:  'order_dispatch',
            reference_id:   orderId,
            reference_table: 'orders',
            notes:          `Order ${order.order_number} dispatched`,
            created_by:     userId,
          });
        }

        // Mark as dispatched
        await client.query(
          `UPDATE order_items SET qty_dispatched = $1 WHERE id = $2`,
          [item.quantity, item.id]
        );
      }

      await _audit(client, {
        order_id:     orderId,
        event:        'order_dispatched',
        from_status:  fromStatus,
        to_status:    'dispatched',
        performed_by: userId,
      });
    }

    // ── Update order status ────────────────────────────────────────────────
    const { rows: updated } = await client.query(`
      UPDATE orders
      SET  status     = $1,
           notes      = CASE WHEN $2 IS NOT NULL THEN COALESCE(notes || E'\\n', '') || $2 ELSE notes END,
           updated_at = NOW()
      WHERE id = $3
      RETURNING *
    `, [newStatus, notes || null, orderId]);

    if (newStatus !== 'dispatched') {
      await _audit(client, {
        order_id:     orderId,
        event:        'status_changed',
        from_status:  fromStatus,
        to_status:    newStatus,
        performed_by: userId,
        metadata:     { notes },
      });
    }

    await client.query('COMMIT');
    return getById(orderId);

  } catch (err) {
    await client.query('ROLLBACK');
    // Surface shortfalls in INSUFFICIENT_INVENTORY errors
    if (err.code === 'INSUFFICIENT_INVENTORY') {
      err.shortfalls = err.shortfalls;
    }
    throw err;
  } finally {
    client.release();
  }
}

// ── 6. cancelOrder ────────────────────────────────────────────────────────────
/**
 * Cancels an order and restores reserved inventory if applicable.
 *
 * Rules:
 *   • Only cancellable from: draft, pending, confirmed, preparing, ready
 *   • dispatched and delivered are immutable
 *   • If order had reserved inventory (confirmed/preparing/ready),
 *     restore it and write inventory_ledger order_cancel entries
 */
async function cancelOrder(orderId, reason, userId) {
  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: orderRows } = await client.query(
      `SELECT * FROM orders WHERE id = $1 FOR UPDATE`, [orderId]
    );
    if (!orderRows[0]) {
      throw Object.assign(new Error('Order not found'), { status: 404 });
    }
    const order = orderRows[0];

    // Terminal state guard
    if (['dispatched', 'delivered', 'cancelled'].includes(order.status)) {
      throw Object.assign(
        new Error(`Order in '${order.status}' status cannot be cancelled.`),
        { status: 409, code: 'INVALID_TRANSITION' }
      );
    }

    const restoredItems = [];

    // Restore reserved inventory if stock was held
    if (HAS_RESERVATION.has(order.status)) {
      const { rows: items } = await client.query(
        `SELECT oi.*, p.name AS product_name
         FROM order_items oi JOIN products p ON p.id = oi.product_id
         WHERE oi.order_id = $1 AND oi.qty_reserved > 0`,
        [orderId]
      );

      for (const item of items) {
        const inv = await _lockInventory(client, item.product_id);
        const restored = parseFloat(item.qty_reserved);
        const newQty   = parseFloat(inv.quantity_available) + restored;

        await client.query(
          `UPDATE inventory
           SET  quantity_available = $1, updated_at = NOW()
           WHERE product_id = $2`,
          [newQty, item.product_id]
        );

        await client.query(
          `UPDATE order_items SET qty_reserved = 0 WHERE id = $1`, [item.id]
        );

        await _writeLedger(client, {
          product_id:      item.product_id,
          qty_change:      restored,
          balance_after:   newQty,
          movement_type:   'order_cancel',
          reference_id:    orderId,
          reference_table: 'orders',
          notes:           `Order ${order.order_number} cancelled: ${reason}`,
          created_by:      userId,
        });

        restoredItems.push({
          product_id:        item.product_id,
          product_name:      item.product_name,
          quantity_restored: restored,
        });
      }
    }

    // Update order
    await client.query(`
      UPDATE orders
      SET  status     = 'cancelled',
           notes      = COALESCE(notes || E'\\nCancel reason: ', 'Cancel reason: ') || $1,
           updated_at = NOW()
      WHERE id = $2
    `, [reason, orderId]);

    await _audit(client, {
      order_id:     orderId,
      event:        'order_cancelled',
      from_status:  order.status,
      to_status:    'cancelled',
      performed_by: userId,
      metadata:     { reason, restored_items: restoredItems.length },
    });

    await client.query('COMMIT');

    const result = await getById(orderId);
    return {
      ...result,
      restored_items: restoredItems,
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
  createOrder,
  updateOrder,
  updateStatus,
  cancelOrder,
};
