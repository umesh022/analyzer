const db = require('../db');

const getRecommendation = (margin, target) => {
  if (margin < 0)            return { action: 'increase', label: '🔴 Increase Price', color: 'danger' };
  if (margin < target * 0.7) return { action: 'increase', label: '🔴 Increase Price', color: 'danger' };
  if (margin < target)       return { action: 'adjust',   label: '🟡 Adjust Price',   color: 'warning' };
  if (margin > target * 1.5) return { action: 'review',   label: '🟢 Consider Reduce', color: 'success' };
  return                            { action: 'maintain', label: '🟢 Maintain Price',  color: 'success' };
};

exports.recommendations = async (req, res) => {
  const year = req.query.year || new Date().getFullYear();

  const { rows: products } = await db.query(`
    SELECT p.*,
      COALESCE(AVG(pb.cost_per_unit),0) AS avg_cost,
      COALESCE(SUM(s.revenue),0)        AS total_revenue,
      COALESCE(SUM(s.quantity_sold),0)  AS total_sold
    FROM products p
    LEFT JOIN production_batches pb ON pb.product_id=p.id
      AND EXTRACT(year FROM pb.production_date)=$1
    LEFT JOIN sales s ON s.product_id=p.id
      AND EXTRACT(year FROM s.sale_date)=$1
    WHERE p.is_active=TRUE
    GROUP BY p.id ORDER BY p.name
  `, [year]);

  const { rows: cfg } = await db.query(
    `SELECT daily_rate FROM labour_config ORDER BY effective_from DESC LIMIT 1`
  );
  const dailyRate = parseFloat(cfg[0]?.daily_rate || 7000);

  const results = products.map(p => {
    const cost           = parseFloat(p.avg_cost) || 0;
    const sellingPrice   = parseFloat(p.selling_price);
    const target         = parseFloat(p.target_margin);
    const margin         = sellingPrice > 0
      ? ((sellingPrice - cost) / sellingPrice) * 100
      : 0;
    const recommended    = cost > 0
      ? parseFloat((cost * (1 + target / 100)).toFixed(2))
      : sellingPrice;
    const rec            = getRecommendation(margin, target);

    return {
      id:                 p.id,
      name:               p.name,
      current_price:      sellingPrice,
      cost_price:         parseFloat(cost.toFixed(2)),
      margin_pct:         parseFloat(margin.toFixed(2)),
      target_margin:      target,
      recommended_price:  recommended,
      price_gap:          parseFloat((recommended - sellingPrice).toFixed(2)),
      action:             rec.action,
      label:              rec.label,
      color:              rec.color,
      total_revenue:      parseFloat(p.total_revenue),
      total_sold:         parseFloat(p.total_sold),
    };
  });

  res.json(results);
};

exports.productAnalysis = async (req, res) => {
  const { productId } = req.params;
  const year = req.query.year || new Date().getFullYear();

  const [product, batches, salesData] = await Promise.all([
    db.query('SELECT * FROM products WHERE id=$1', [productId]),
    db.query(`
      SELECT EXTRACT(month FROM production_date)::int AS month,
             SUM(quantity_produced) AS qty, AVG(cost_per_unit) AS cpu,
             SUM(total_cost) AS total_cost
      FROM production_batches
      WHERE product_id=$1 AND EXTRACT(year FROM production_date)=$2
      GROUP BY month ORDER BY month
    `, [productId, year]),
    db.query(`
      SELECT EXTRACT(month FROM sale_date)::int AS month,
             SUM(quantity_sold) AS qty, SUM(revenue) AS revenue,
             AVG(selling_price) AS avg_price
      FROM sales
      WHERE product_id=$1 AND EXTRACT(year FROM sale_date)=$2
      GROUP BY month ORDER BY month
    `, [productId, year]),
  ]);

  if (!product.rows[0])
    return res.status(404).json({ error: 'Product not found' });

  res.json({
    product:    product.rows[0],
    production: batches.rows,
    sales:      salesData.rows,
  });
};
