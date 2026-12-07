const db = require('../db');

exports.list = async (req, res) => {
  const { rows } = await db.query(`SELECT * FROM inventory_status ORDER BY name`);
  res.json(rows);
};

exports.lowStock = async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM inventory_status WHERE needs_reorder=TRUE ORDER BY name`
  );
  res.json(rows);
};

exports.get = async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM inventory_status WHERE id=$1`, [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Ingredient not found' });
  res.json(rows[0]);
};

exports.create = async (req, res) => {
  const { name, unit, reorder_level = 0 } = req.body;
  if (!name || !unit)
    return res.status(400).json({ error: 'Name and unit required' });

  const { rows } = await db.query(
    `INSERT INTO ingredients (name,unit,reorder_level) VALUES ($1,$2,$3) RETURNING *`,
    [name, unit, reorder_level]
  );
  res.status(201).json(rows[0]);
};

exports.update = async (req, res) => {
  const { name, unit, reorder_level } = req.body;
  const { rows } = await db.query(
    `UPDATE ingredients SET
       name=COALESCE($1,name),
       unit=COALESCE($2,unit),
       reorder_level=COALESCE($3,reorder_level),
       updated_at=NOW()
     WHERE id=$4 RETURNING *`,
    [name, unit, reorder_level, req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Ingredient not found' });
  res.json(rows[0]);
};

exports.addPurchase = async (req, res) => {
  const {
    ingredient_id, supplier_name, purchase_date,
    quantity, unit, rate_per_unit, invoice_no, notes,
  } = req.body;

  if (!ingredient_id || !purchase_date || !quantity || !rate_per_unit)
    return res.status(400).json({ error: 'ingredient_id, purchase_date, quantity, rate_per_unit required' });

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query(
      `INSERT INTO ingredient_purchases
         (ingredient_id,supplier_name,purchase_date,quantity,unit,rate_per_unit,invoice_no,notes)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
      [ingredient_id, supplier_name, purchase_date, quantity, unit, rate_per_unit, invoice_no, notes]
    );

    // Update current stock
    await client.query(
      `UPDATE ingredients SET
         current_stock = current_stock + $1,
         updated_at = NOW()
       WHERE id = $2`,
      [quantity, ingredient_id]
    );

    // Auto-add to expenses
    const total = quantity * rate_per_unit;
    const { rows: cat } = await client.query(
      `SELECT id FROM expense_categories WHERE name='Ingredients' LIMIT 1`
    );
    if (cat[0]) {
      await client.query(
        `INSERT INTO expenses (expense_date,category_id,amount,description,is_auto)
         VALUES ($1,$2,$3,$4,TRUE)`,
        [purchase_date, cat[0].id, total, `Purchase: ${supplier_name || 'supplier'}`]
      );
    }

    await client.query('COMMIT');
    res.status(201).json(rows[0]);
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
};

exports.getPurchases = async (req, res) => {
  const { rows } = await db.query(
    `SELECT ip.*, i.name AS ingredient_name
     FROM ingredient_purchases ip
     JOIN ingredients i ON i.id=ip.ingredient_id
     WHERE ip.ingredient_id=$1 ORDER BY ip.purchase_date DESC`,
    [req.params.id]
  );
  res.json(rows);
};
