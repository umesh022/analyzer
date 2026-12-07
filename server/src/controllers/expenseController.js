const db = require('../db');

exports.listCategories = async (req, res) => {
  const { rows } = await db.query('SELECT * FROM expense_categories ORDER BY type, name');
  res.json(rows);
};

exports.list = async (req, res) => {
  const { from, to, category_id } = req.query;
  let q = `
    SELECT e.*, ec.name AS category_name, ec.type AS category_type
    FROM expenses e JOIN expense_categories ec ON ec.id=e.category_id WHERE 1=1
  `;
  const p = [];
  if (from)        { p.push(from);        q += ` AND e.expense_date>=$${p.length}`; }
  if (to)          { p.push(to);          q += ` AND e.expense_date<=$${p.length}`; }
  if (category_id) { p.push(category_id); q += ` AND e.category_id=$${p.length}`; }
  q += ' ORDER BY e.expense_date DESC';
  const { rows } = await db.query(q, p);
  res.json(rows);
};

exports.summary = async (req, res) => {
  const { year = new Date().getFullYear(), month } = req.query;
  let dateFilter = `EXTRACT(year FROM expense_date)=$1`;
  const p = [year];
  if (month) { p.push(month); dateFilter += ` AND EXTRACT(month FROM expense_date)=$2`; }

  const { rows } = await db.query(`
    SELECT ec.name, ec.type,
           COALESCE(SUM(e.amount),0) AS total
    FROM expense_categories ec
    LEFT JOIN expenses e ON e.category_id=ec.id AND ${dateFilter}
    GROUP BY ec.name, ec.type
    ORDER BY total DESC
  `, p);
  res.json(rows);
};

exports.create = async (req, res) => {
  const { expense_date, category_id, amount, description } = req.body;
  if (!expense_date || !category_id || !amount)
    return res.status(400).json({ error: 'expense_date, category_id, amount required' });

  const { rows } = await db.query(`
    INSERT INTO expenses (expense_date,category_id,amount,description,created_by)
    VALUES ($1,$2,$3,$4,$5) RETURNING *
  `, [expense_date, category_id, amount, description, req.user.id]);
  res.status(201).json(rows[0]);
};

exports.update = async (req, res) => {
  const { expense_date, category_id, amount, description } = req.body;
  const { rows } = await db.query(`
    UPDATE expenses SET
      expense_date=COALESCE($1,expense_date),
      category_id=COALESCE($2,category_id),
      amount=COALESCE($3,amount),
      description=COALESCE($4,description)
    WHERE id=$5 AND is_auto=FALSE RETURNING *
  `, [expense_date, category_id, amount, description, req.params.id]);
  if (!rows[0]) return res.status(404).json({ error: 'Expense not found or auto-generated' });
  res.json(rows[0]);
};

exports.remove = async (req, res) => {
  const { rows } = await db.query(
    'DELETE FROM expenses WHERE id=$1 AND is_auto=FALSE RETURNING id', [req.params.id]
  );
  if (!rows[0]) return res.status(404).json({ error: 'Expense not found or auto-generated' });
  res.json({ message: 'Expense deleted' });
};

// Auto-generate daily labour entries for a month
exports.generateLabourEntries = async (req, res) => {
  const { year, month } = req.body;
  if (!year || !month)
    return res.status(400).json({ error: 'year and month required' });

  const { rows: cfg } = await db.query(
    `SELECT daily_rate FROM labour_config ORDER BY effective_from DESC LIMIT 1`
  );
  const rate = parseFloat(cfg[0]?.daily_rate || 7000);

  const { rows: cat } = await db.query(
    `SELECT id FROM expense_categories WHERE name='Labour' LIMIT 1`
  );
  if (!cat[0]) return res.status(500).json({ error: 'Labour category not found' });

  // Days in month
  const daysInMonth = new Date(year, month, 0).getDate();
  let inserted = 0;

  const client = await db.pool.connect();
  try {
    await client.query('BEGIN');
    // Remove existing auto labour for this month
    await client.query(`
      DELETE FROM expenses
      WHERE category_id=$1 AND is_auto=TRUE
        AND EXTRACT(year FROM expense_date)=$2
        AND EXTRACT(month FROM expense_date)=$3
    `, [cat[0].id, year, month]);

    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(month).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
      await client.query(`
        INSERT INTO expenses (expense_date,category_id,amount,description,is_auto,created_by)
        VALUES ($1,$2,$3,'Daily Labour — auto-generated',TRUE,$4)
      `, [dateStr, cat[0].id, rate, req.user.id]);
      inserted++;
    }
    await client.query('COMMIT');
    res.json({ message: `Generated ${inserted} labour entries`, total: rate * daysInMonth });
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
};
