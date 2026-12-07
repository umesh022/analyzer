'use strict';
/**
 * ProductService.js
 *
 * All database interactions for the products table.
 * Uses parameterised queries throughout — zero string interpolation in SQL.
 *
 * Database columns:
 *   id, name, description, selling_price, unit, is_active,
 *   target_margin, category_id, created_at, updated_at
 */

const db = require('../db');

// Whitelist for sort columns — prevents SQL injection via ORDER BY
const SORTABLE_COLS = new Set([
  'id', 'name', 'selling_price', 'unit',
  'target_margin', 'created_at', 'updated_at',
]);

// ── list ──────────────────────────────────────────────────────────────────────
/**
 * Returns paginated, sorted, filtered product list.
 *
 * @param {{
 *   page, limit, sort, order,
 *   search, status, category_id,
 *   min_price, max_price
 * }} opts
 */
async function list(opts = {}) {
  const {
    page        = 1,
    limit       = 20,
    sort        = 'name',
    order       = 'ASC',
    search      = '',
    status      = 'active',
    category_id,
    min_price,
    max_price,
  } = opts;

  const sortCol = SORTABLE_COLS.has(sort) ? sort : 'name';
  const sortDir = order === 'DESC' ? 'DESC' : 'ASC';

  const params = [];
  const where  = [];

  // Status filter
  if (status === 'active')   { where.push('p.is_active = TRUE'); }
  if (status === 'inactive') { where.push('p.is_active = FALSE'); }
  // 'all' → no filter

  // Category filter
  if (category_id) {
    params.push(category_id);
    where.push(`p.category_id = $${params.length}`);
  }

  // Search: name or description (case-insensitive)
  if (search) {
    params.push(`%${search}%`);
    where.push(`(p.name ILIKE $${params.length} OR p.description ILIKE $${params.length})`);
  }

  // Price range
  if (min_price !== undefined && min_price !== null) {
    params.push(min_price);
    where.push(`p.selling_price >= $${params.length}`);
  }
  if (max_price !== undefined && max_price !== null) {
    params.push(max_price);
    where.push(`p.selling_price <= $${params.length}`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // ── COUNT query ────────────────────────────────────────────────────────────
  const countSql = `
    SELECT COUNT(p.id) AS total
    FROM   products   p
    ${whereClause}
  `;
  const { rows: countRows } = await db.query(countSql, params);
  const total = parseInt(countRows[0].total, 10);

  // ── DATA query ─────────────────────────────────────────────────────────────
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const dataSql = `
    SELECT
      p.id,
      p.name,
      p.description,
      p.selling_price,
      p.unit,
      p.is_active,
      p.target_margin,
      p.category_id,
      c.name        AS category_name,
      c.slug        AS category_slug,
      p.created_at,
      p.updated_at,
      -- Computed cost and margin from latest production avg
      COALESCE(pb.avg_cost, 0)             AS avg_cost_per_unit,
      CASE
        WHEN COALESCE(pb.avg_cost, 0) > 0
          AND p.selling_price > 0
        THEN ROUND(
              (p.selling_price - pb.avg_cost) / p.selling_price * 100,
              2)
        ELSE 0
      END                                  AS current_margin_pct,
      COALESCE(inv.quantity_available, 0)  AS stock_available
    FROM  products p
    LEFT JOIN categories c ON c.id = p.category_id
    LEFT JOIN (
      SELECT product_id, AVG(cost_per_unit) AS avg_cost
      FROM   production_batches
      WHERE  production_date >= CURRENT_DATE - INTERVAL '90 days'
      GROUP BY product_id
    ) pb  ON pb.product_id = p.id
    LEFT JOIN inventory inv ON inv.product_id = p.id
    ${whereClause}
    ORDER BY p.${sortCol} ${sortDir}
    LIMIT  $${params.length - 1}
    OFFSET $${params.length}
  `;

  const { rows: data } = await db.query(dataSql, params);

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
        search:      search   || null,
        status,
        category_id: category_id || null,
        min_price:   min_price ?? null,
        max_price:   max_price ?? null,
      },
    },
  };
}

// ── findById ──────────────────────────────────────────────────────────────────
async function findById(id) {
  const { rows } = await db.query(`
    SELECT
      p.*,
      c.name  AS category_name,
      c.slug  AS category_slug,
      COALESCE(pb.avg_cost, 0)            AS avg_cost_per_unit,
      CASE
        WHEN COALESCE(pb.avg_cost, 0) > 0 AND p.selling_price > 0
        THEN ROUND((p.selling_price - pb.avg_cost) / p.selling_price * 100, 2)
        ELSE 0
      END                                 AS current_margin_pct,
      COALESCE(inv.quantity_available, 0) AS stock_available,
      COALESCE(inv.reorder_level, 0)      AS reorder_level
    FROM  products p
    LEFT  JOIN categories c   ON c.id  = p.category_id
    LEFT  JOIN (
      SELECT product_id, AVG(cost_per_unit) AS avg_cost
      FROM   production_batches
      WHERE  production_date >= CURRENT_DATE - INTERVAL '90 days'
      GROUP BY product_id
    ) pb                     ON pb.product_id = p.id
    LEFT  JOIN inventory inv ON inv.product_id = p.id
    WHERE p.id = $1
  `, [id]);

  if (!rows[0]) {
    throw Object.assign(new Error('Product not found'), { status: 404 });
  }
  return rows[0];
}

// ── create ────────────────────────────────────────────────────────────────────
async function create(data, createdById) {
  const {
    name,
    description   = null,
    selling_price,
    unit          = 'piece',
    target_margin = 20,
    category_id   = null,
  } = data;

  // Verify category exists (if supplied)
  if (category_id) {
    const { rows } = await db.query(
      'SELECT id FROM categories WHERE id = $1 AND is_active = TRUE',
      [category_id]
    );
    if (!rows[0]) {
      throw Object.assign(
        new Error(`Category id ${category_id} does not exist or is inactive`),
        { status: 400 }
      );
    }
  }

  let newProduct;
  try {
    const { rows } = await db.query(`
      INSERT INTO products
        (name, description, selling_price, unit, target_margin, category_id)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `, [name, description, selling_price, unit, target_margin, category_id]);
    newProduct = rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw Object.assign(
        new Error(`Product name '${name}' already exists`),
        { status: 409, code: 'DUPLICATE_NAME' }
      );
    }
    throw err;
  }

  // Auto-create inventory row for new product
  await db.query(`
    INSERT INTO inventory (product_id, reorder_level)
    VALUES ($1, 10)
    ON CONFLICT (product_id) DO NOTHING
  `, [newProduct.id]);

  return newProduct;
}

// ── update ────────────────────────────────────────────────────────────────────
async function update(id, data) {
  // Fetch current state
  const { rows: existing } = await db.query(
    'SELECT * FROM products WHERE id = $1', [id]
  );
  if (!existing[0]) {
    throw Object.assign(new Error('Product not found'), { status: 404 });
  }

  const cur = existing[0];

  const name          = data.name          ?? cur.name;
  const description   = data.description   !== undefined ? data.description   : cur.description;
  const selling_price = data.selling_price !== undefined ? data.selling_price : cur.selling_price;
  const unit          = data.unit          ?? cur.unit;
  const target_margin = data.target_margin !== undefined ? data.target_margin : cur.target_margin;
  const category_id   = data.category_id   !== undefined ? data.category_id   : cur.category_id;
  const is_active     = data.is_active     !== undefined ? data.is_active     : cur.is_active;

  // Validate new category if changed
  if (category_id && category_id !== cur.category_id) {
    const { rows: catRows } = await db.query(
      'SELECT id FROM categories WHERE id = $1 AND is_active = TRUE',
      [category_id]
    );
    if (!catRows[0]) {
      throw Object.assign(
        new Error(`Category id ${category_id} does not exist or is inactive`),
        { status: 400 }
      );
    }
  }

  let updated;
  try {
    const { rows } = await db.query(`
      UPDATE products
      SET  name          = $1,
           description   = $2,
           selling_price = $3,
           unit          = $4,
           target_margin = $5,
           category_id   = $6,
           is_active     = $7,
           updated_at    = NOW()
      WHERE id = $8
      RETURNING *
    `, [name, description, selling_price, unit, target_margin, category_id, is_active, id]);
    updated = rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw Object.assign(
        new Error(`Product name '${name}' already exists`),
        { status: 409, code: 'DUPLICATE_NAME' }
      );
    }
    throw err;
  }

  return updated;
}

// ── softDelete ────────────────────────────────────────────────────────────────
async function softDelete(id) {
  // Business rule: cannot deactivate if product has open orders
  const { rows: orderRows } = await db.query(`
    SELECT COUNT(*) AS cnt
    FROM   order_items  oi
    JOIN   orders       o  ON o.id = oi.order_id
    WHERE  oi.product_id = $1
    AND    o.status NOT IN ('delivered', 'cancelled', 'returned')
  `, [id]);

  if (parseInt(orderRows[0].cnt, 10) > 0) {
    throw Object.assign(
      new Error('Cannot deactivate: product has open orders'),
      { status: 409, code: 'PRODUCT_HAS_OPEN_ORDERS' }
    );
  }

  const { rows } = await db.query(`
    UPDATE products
    SET  is_active  = FALSE,
         updated_at = NOW()
    WHERE id = $1
    RETURNING id, name, is_active, updated_at
  `, [id]);

  if (!rows[0]) {
    throw Object.assign(new Error('Product not found'), { status: 404 });
  }

  return rows[0];
}

module.exports = { list, findById, create, update, softDelete };
