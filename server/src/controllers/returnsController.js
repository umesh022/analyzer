const db = require('../db');

exports.list = async (req, res) => {
  const { from, to } = req.query;
  let q = `
    SELECT pr.*, p.name AS product_name
    FROM product_returns pr JOIN products p ON p.id=pr.product_id WHERE 1=1
  `;
  const params = [];
  if (from) { params.push(from); q += ` AND pr.return_date>=$${params.length}`; }
  if (to)   { params.push(to);   q += ` AND pr.return_date<=$${params.length}`; }
  q += ' ORDER BY pr.return_date DESC';
  const { rows } = await db.query(q, params);
  res.json(rows);
};

exports.create = async (req, res) => {
  const { return_date, sale_id, product_id, quantity_returned, selling_price, reason, notes } = req.body;
  if (!return_date || !product_id || !quantity_returned || !selling_price)
    return res.status(400).json({ error: 'return_date, product_id, quantity_returned, selling_price required' });

  const { rows } = await db.query(`
    INSERT INTO product_returns
      (return_date,sale_id,product_id,quantity_returned,selling_price,reason,notes,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
  `, [return_date, sale_id, product_id, quantity_returned, selling_price, reason, notes, req.user.id]);
  res.status(201).json(rows[0]);
};

exports.remove = async (req, res) => {
  await db.query('DELETE FROM product_returns WHERE id=$1', [req.params.id]);
  res.json({ message: 'Return deleted' });
};
