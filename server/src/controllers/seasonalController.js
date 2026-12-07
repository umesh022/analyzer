const db = require('../db');

exports.analysis = async (req, res) => {
  const { year } = req.params;

  const [labourCfg, seasonalCfg, revenue, production] = await Promise.all([
    db.query(`SELECT daily_rate FROM labour_config ORDER BY effective_from DESC LIMIT 1`),
    db.query(`SELECT month, is_active FROM seasonal_months WHERE year=$1 ORDER BY month`, [year]),
    db.query(`
      SELECT EXTRACT(month FROM sale_date)::int AS month,
             SUM(revenue) AS revenue, p.name AS product
      FROM sales s JOIN products p ON p.id=s.product_id
      WHERE EXTRACT(year FROM sale_date)=$1
      GROUP BY month, p.name ORDER BY month
    `, [year]),
    db.query(`
      SELECT EXTRACT(month FROM production_date)::int AS month,
             p.name AS product, SUM(quantity_produced) AS qty,
             SUM(total_cost) AS cost
      FROM production_batches pb JOIN products p ON p.id=pb.product_id
      WHERE EXTRACT(year FROM production_date)=$1
      GROUP BY month, p.name ORDER BY month
    `, [year]),
  ]);

  const dailyRate   = parseFloat(labourCfg.rows[0]?.daily_rate || 7000);
  const annualCost  = dailyRate * 365;
  const activeMonths = seasonalCfg.rows.filter(r => r.is_active).length || 5;
  const monthlyBurden = annualCost / activeMonths;

  // Month-by-month labour allocation
  const monthData = Array.from({ length: 12 }, (_, i) => {
    const m         = i + 1;
    const isActive  = seasonalCfg.rows.find(r => r.month === m)?.is_active || false;
    const monthRev  = revenue.rows.filter(r => r.month === m)
                              .reduce((s, r) => s + parseFloat(r.revenue), 0);
    return {
      month:          m,
      is_active:      isActive,
      labour_actual:  dailyRate * 30,           // paid every month
      labour_burden:  isActive ? monthlyBurden : 0,  // burdened on active months
      revenue:        monthRev,
    };
  });

  res.json({
    year,
    daily_rate:       dailyRate,
    annual_labour:    annualCost,
    active_months:    activeMonths,
    monthly_burden:   parseFloat(monthlyBurden.toFixed(2)),
    months:           monthData,
    seasonal_config:  seasonalCfg.rows,
  });
};

exports.getConfig = async (req, res) => {
  const { rows } = await db.query(
    `SELECT * FROM seasonal_months WHERE year=$1 ORDER BY month`, [req.params.year]
  );
  res.json(rows);
};

exports.updateConfig = async (req, res) => {
  const { year, months } = req.body; // months: [{month:1,is_active:true}, ...]
  if (!year || !Array.isArray(months))
    return res.status(400).json({ error: 'year and months array required' });

  for (const m of months) {
    await db.query(`
      INSERT INTO seasonal_months (year,month,is_active) VALUES ($1,$2,$3)
      ON CONFLICT (year,month) DO UPDATE SET is_active=$3
    `, [year, m.month, m.is_active]);
  }
  res.json({ message: 'Seasonal config updated' });
};
