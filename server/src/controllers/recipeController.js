const db = require('../db');

exports.getByProduct = async (req, res) => {
  const { rows } = await db.query(`
    SELECT r.*, i.name AS ingredient_name, i.unit AS ingredient_unit,
           COALESCE(
             (SELECT AVG(ip.rate_per_unit) FROM ingredient_purchases ip
              WHERE ip.ingredient_id=r.ingredient_id), 0
           ) AS avg_rate
    FROM recipes r
    JOIN ingredients i ON i.id=r.ingredient_id
    WHERE r.product_id=$1 ORDER BY i.name
  `, [req.params.productId]);
  res.json(rows);
};

exports.upsert = async (req, res) => {
  const { product_id, ingredient_id, quantity_needed, unit } = req.body;
  if (!product_id || !ingredient_id || !quantity_needed)
    return res.status(400).json({ error: 'product_id, ingredient_id, quantity_needed required' });

  const { rows } = await db.query(`
    INSERT INTO recipes (product_id,ingredient_id,quantity_needed,unit)
    VALUES ($1,$2,$3,$4)
    ON CONFLICT (product_id,ingredient_id)
    DO UPDATE SET quantity_needed=$3, unit=$4
    RETURNING *
  `, [product_id, ingredient_id, quantity_needed, unit]);
  res.status(201).json(rows[0]);
};

exports.remove = async (req, res) => {
  await db.query('DELETE FROM recipes WHERE id=$1', [req.params.id]);
  res.json({ message: 'Recipe item removed' });
};
