const db = require('../db');

exports.list = async (req, res) => {
  const { from, to, product_id } = req.query;
  let q = `
    SELECT s.*, p.name AS product_name
    FROM sales s JOIN products p ON p.id=s.product_id WHERE 1=1
  `;
  const params = [];
  if (from)       { params.push(from); q += ` AND s.sale_date>=$${params.length}`; }
  if (to)         { params.push(to);   q += ` AND s.sale_date<=$${params.length}`; }
  if (product_id) { params.push(product_id); q += ` AND s.product_id=$${params.length}`; }
  q += ' ORDER BY s.sale_date DESC';
  const { rows } = await db.query(q, params);
  res.json(rows);
};

exports.get = async (req, res) => {
  const { rows } = await db.query(`
    SELECT s.*, p.name AS product_name
    FROM sales s JOIN products p ON p.id=s.product_id WHERE s.id=$1
  `, [req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Sale not found' });
  res.json(rows[0]);
};

exports.create = async (req, res) => {
  const { sale_date, product_id, quantity_sold, selling_price, customer_name, invoice_no, notes } = req.body;
  if (!sale_date || !product_id || !quantity_sold || !selling_price)
    return res.status(400).json({ error: 'sale_date, product_id, quantity_sold, selling_price required' });

  const { rows } = await db.query(`
    INSERT INTO sales (sale_date,product_id,quantity_sold,selling_price,customer_name,invoice_no,notes,created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *
  `, [sale_date, product_id, quantity_sold, selling_price, customer_name, invoice_no, notes, req.user.id]);
  res.status(201).json(rows[0]);
};

exports.remove = async (req, res) => {
  await db.query('DELETE FROM sales WHERE id=$1', [req.params.id]);
  res.json({ message: 'Sale deleted' });
};
