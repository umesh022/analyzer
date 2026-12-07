'use strict';
/**
 * CategoryService.js
 *
 * All database interactions for the categories table.
 * Controllers call these methods; no SQL outside this file.
 *
 * Database columns used:
 *   id, name, slug, parent_id, description,
 *   is_active, sort_order, created_at, updated_at
 */

const db = require('../db');

// ── Slug helper ───────────────────────────────────────────────────────────────
/**
 * Derive a URL-safe slug from a name string.
 * e.g. "Cream Biscuits" → "cream-biscuits"
 */
function slugify(str) {
  return str
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

// ── list ──────────────────────────────────────────────────────────────────────
/**
 * @param {{ page, limit, sort, order, search, status }} opts
 * @returns {{ data: Category[], meta: PaginationMeta }}
 */
async function list(opts = {}) {
  const {
    page   = 1,
    limit  = 20,
    sort   = 'sort_order',
    order  = 'ASC',
    search = '',
    status = 'active',
  } = opts;

  // Whitelist sort columns to prevent SQL injection
  const SORTABLE = new Set(['id', 'name', 'slug', 'sort_order', 'created_at', 'updated_at']);
  const sortCol  = SORTABLE.has(sort) ? sort : 'sort_order';
  const sortDir  = order === 'DESC' ? 'DESC' : 'ASC';

  const params = [];
  const where  = [];

  // Status filter
  if (status === 'active')   { where.push('c.is_active = TRUE'); }
  if (status === 'inactive') { where.push('c.is_active = FALSE'); }

  // Full-text search on name and description
  if (search) {
    params.push(`%${search}%`);
    where.push(`(c.name ILIKE $${params.length} OR c.description ILIKE $${params.length})`);
  }

  const whereClause = where.length ? `WHERE ${where.join(' AND ')}` : '';

  // Count total matching rows
  const countSql = `
    SELECT COUNT(*) AS total
    FROM   categories c
    ${whereClause}
  `;
  const { rows: countRows } = await db.query(countSql, params);
  const total = parseInt(countRows[0].total, 10);

  // Pagination
  const offset = (page - 1) * limit;
  params.push(limit, offset);

  const dataSql = `
    SELECT
      c.id,
      c.name,
      c.slug,
      c.parent_id,
      p.name   AS parent_name,
      c.description,
      c.is_active,
      c.sort_order,
      c.created_at,
      c.updated_at,
      COUNT(pr.id) AS product_count
    FROM   categories c
    LEFT   JOIN categories p  ON p.id  = c.parent_id
    LEFT   JOIN products   pr ON pr.category_id = c.id AND pr.is_active = TRUE
    ${whereClause}
    GROUP BY c.id, c.name, c.slug, c.parent_id, p.name,
             c.description, c.is_active, c.sort_order,
             c.created_at, c.updated_at
    ORDER BY c.${sortCol} ${sortDir}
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
    },
  };
}

// ── findById ──────────────────────────────────────────────────────────────────
async function findById(id) {
  const { rows } = await db.query(`
    SELECT
      c.*,
      p.name AS parent_name,
      COUNT(pr.id) AS product_count
    FROM   categories c
    LEFT   JOIN categories p  ON p.id  = c.parent_id
    LEFT   JOIN products   pr ON pr.category_id = c.id AND pr.is_active = TRUE
    WHERE  c.id = $1
    GROUP BY c.id, p.name
  `, [id]);

  if (!rows[0]) {
    throw Object.assign(new Error('Category not found'), { status: 404 });
  }
  return rows[0];
}

// ── create ────────────────────────────────────────────────────────────────────
async function create(data, createdBy) {
  const {
    name,
    slug:        rawSlug,
    description = null,
    parent_id   = null,
    sort_order  = 0,
  } = data;

  // Auto-generate slug if not provided
  const slug = rawSlug || slugify(name);

  // Guard: parent must exist and not create a cycle (depth = 1 max)
  if (parent_id) {
    const { rows: parentRows } = await db.query(
      'SELECT id, parent_id FROM categories WHERE id = $1', [parent_id]
    );
    if (!parentRows[0]) {
      throw Object.assign(new Error('parent_id does not exist'), { status: 400 });
    }
    if (parentRows[0].parent_id !== null) {
      throw Object.assign(
        new Error('Only one level of category nesting is supported'),
        { status: 400 }
      );
    }
  }

  let newRow;
  try {
    const { rows } = await db.query(`
      INSERT INTO categories (name, slug, description, parent_id, sort_order)
      VALUES ($1, $2, $3, $4, $5)
      RETURNING *
    `, [name, slug, description, parent_id, sort_order]);
    newRow = rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw Object.assign(
        new Error(`Slug '${slug}' already exists. Provide a unique slug.`),
        { status: 409, code: 'DUPLICATE_SLUG' }
      );
    }
    throw err;
  }

  return newRow;
}

// ── update ────────────────────────────────────────────────────────────────────
async function update(id, data) {
  // Fetch current row first
  const { rows: existing } = await db.query(
    'SELECT * FROM categories WHERE id = $1', [id]
  );
  if (!existing[0]) {
    throw Object.assign(new Error('Category not found'), { status: 404 });
  }

  const cur = existing[0];

  const name        = data.name        ?? cur.name;
  const slug        = data.slug        ?? cur.slug;
  const description = data.description ?? cur.description;
  const parent_id   = data.parent_id   !== undefined ? data.parent_id  : cur.parent_id;
  const sort_order  = data.sort_order  !== undefined ? data.sort_order  : cur.sort_order;
  const is_active   = data.is_active   !== undefined ? data.is_active   : cur.is_active;

  // Prevent self-parent
  if (parent_id === id) {
    throw Object.assign(new Error('Category cannot be its own parent'), { status: 400 });
  }

  let updated;
  try {
    const { rows } = await db.query(`
      UPDATE categories
      SET  name        = $1,
           slug        = $2,
           description = $3,
           parent_id   = $4,
           sort_order  = $5,
           is_active   = $6,
           updated_at  = NOW()
      WHERE id = $7
      RETURNING *
    `, [name, slug, description, parent_id, sort_order, is_active, id]);
    updated = rows[0];
  } catch (err) {
    if (err.code === '23505') {
      throw Object.assign(
        new Error(`Slug '${slug}' already exists`),
        { status: 409, code: 'DUPLICATE_SLUG' }
      );
    }
    throw err;
  }

  return updated;
}

// ── softDelete ────────────────────────────────────────────────────────────────
async function softDelete(id) {
  // Guard: cannot delete if products are assigned to this category
  const { rows: productRows } = await db.query(
    'SELECT COUNT(*) AS cnt FROM products WHERE category_id = $1 AND is_active = TRUE',
    [id]
  );
  if (parseInt(productRows[0].cnt, 10) > 0) {
    throw Object.assign(
      new Error('Cannot delete category: active products are assigned to it'),
      { status: 409, code: 'CATEGORY_HAS_PRODUCTS' }
    );
  }

  // Guard: cannot delete if child categories exist
  const { rows: childRows } = await db.query(
    'SELECT COUNT(*) AS cnt FROM categories WHERE parent_id = $1 AND is_active = TRUE',
    [id]
  );
  if (parseInt(childRows[0].cnt, 10) > 0) {
    throw Object.assign(
      new Error('Cannot delete category: active child categories exist'),
      { status: 409, code: 'CATEGORY_HAS_CHILDREN' }
    );
  }

  const { rows } = await db.query(`
    UPDATE categories
    SET  is_active  = FALSE,
         updated_at = NOW()
    WHERE id = $1
    RETURNING id, name, is_active
  `, [id]);

  if (!rows[0]) {
    throw Object.assign(new Error('Category not found'), { status: 404 });
  }

  return rows[0];
}

module.exports = { list, findById, create, update, softDelete };
