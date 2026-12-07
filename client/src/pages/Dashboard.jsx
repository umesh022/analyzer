import { useEffect, useState } from 'react';
import {
  BarChart, Bar, LineChart, Line, PieChart, Pie, Cell,
  XAxis, YAxis, CartesianGrid, Tooltip, Legend, ResponsiveContainer,
} from 'recharts';
import {
  MdTrendingUp, MdTrendingDown, MdAttachMoney, MdShoppingCart,
  MdWarehouse, MdPeople, MdInventory, MdAssignmentReturn,
} from 'react-icons/md';
import api        from '../utils/api';
import { fmt }   from '../utils/format';

const COLORS = ['#3b82f6','#22c55e','#f59e0b','#ef4444','#8b5cf6','#f97316'];
const MONTHS  = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

const KPICard = ({ label, value, sub, icon: Icon, color, change }) => (
  <div className="kpi-card" style={{ '--kpi-color': color }}>
    <div className="kpi-icon"><Icon size={22} /></div>
    <div className="kpi-body">
      <div className="kpi-label">{label}</div>
      <div className="kpi-value">{value}</div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
    {change !== undefined && (
      <span className={`kpi-change ${change >= 0 ? 'up' : 'down'}`}>
        {change >= 0 ? '▲' : '▼'} {Math.abs(change)}%
      </span>
    )}
  </div>
);

const ProductCard = ({ p }) => {
  const profit  = parseFloat(p.total_revenue) - parseFloat(p.total_cost || 0);
  const margin  = parseFloat(p.margin_pct || 0);
  const color   = margin < 0 ? '#ef4444' : margin < parseFloat(p.target_margin) ? '#f59e0b' : '#22c55e';
  const recPrice= parseFloat(p.avg_cost_per_unit || 0) * (1 + parseFloat(p.target_margin || 20) / 100);

  return (
    <div className="product-card">
      <div className="product-card-header">
        <span className="product-card-name">🍞 {p.name}</span>
        <span className="badge" style={{ background: `${color}20`, color }}>{fmt.percent(margin)} margin</span>
      </div>
      <div className="product-card-stat">
        <span className="product-card-stat-label">Revenue</span>
        <span className="product-card-stat-value">{fmt.currency(p.total_revenue)}</span>
      </div>
      <div className="product-card-stat">
        <span className="product-card-stat-label">Cost / Unit</span>
        <span className="product-card-stat-value">{fmt.currency(p.avg_cost_per_unit)}</span>
      </div>
      <div className="product-card-stat">
        <span className="product-card-stat-label">Selling Price</span>
        <span className="product-card-stat-value">{fmt.currency(p.selling_price)}</span>
      </div>
      <div className="product-card-stat">
        <span className="product-card-stat-label">Recommended</span>
        <span className="product-card-stat-value" style={{ color: '#8b5cf6' }}>{fmt.currency(recPrice)}</span>
      </div>
      <div className="profit-bar">
        <div
          className="profit-bar-fill"
          style={{ width: `${Math.min(Math.max(margin, 0), 100)}%`, background: color }}
        />
      </div>
    </div>
  );
};

export default function Dashboard() {
  const year = new Date().getFullYear();
  const [summary,   setSummary]   = useState(null);
  const [monthly,   setMonthly]   = useState([]);
  const [margins,   setMargins]   = useState([]);
  const [alerts,    setAlerts]    = useState([]);
  const [labour,    setLabour]    = useState(null);
  const [expenses,  setExpenses]  = useState([]);
  const [loading,   setLoading]   = useState(true);

  useEffect(() => {
    Promise.all([
      api.get(`/dashboard/summary?year=${year}`),
      api.get(`/dashboard/monthly/${year}`),
      api.get(`/dashboard/product-margins?year=${year}`),
      api.get('/dashboard/inventory-alerts'),
      api.get(`/dashboard/labour-cost?year=${year}`),
      api.get(`/expenses/summary?year=${year}`),
    ]).then(([s, m, mg, al, lb, ex]) => {
      setSummary(s.data);
      setMonthly(m.data);
      setMargins(mg.data);
      setAlerts(al.data);
      setLabour(lb.data);
      setExpenses(ex.data);
    }).finally(() => setLoading(false));
  }, [year]);

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  const chartData = monthly.map(m => ({
    month:   MONTHS[m.month - 1],
    Revenue: parseFloat(m.revenue || 0),
    Expenses:parseFloat(m.expenses || 0),
    Profit:  parseFloat(m.net_profit || 0),
  }));

  const productRevData = margins.map(p => ({
    name:    p.name,
    Revenue: parseFloat(p.total_revenue || 0),
    Margin:  parseFloat(p.margin_pct || 0),
  }));

  const expensePie = expenses
    .filter(e => parseFloat(e.total) > 0)
    .map((e, i) => ({ name: e.name, value: parseFloat(e.total), fill: COLORS[i % COLORS.length] }));

  const netPositive = parseFloat(summary?.net_profit || 0) >= 0;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">Dashboard <span style={{ fontSize: '.85rem', color: 'var(--text-muted)', fontWeight: 400 }}>FY {year}</span></h1>
        <select className="form-control" style={{ width: 'auto' }} defaultValue={year}>
          <option>{year}</option>
          <option>{year - 1}</option>
        </select>
      </div>

      {/* ── KPI Cards ─────────────────────────────────────────────────── */}
      <div className="kpi-grid">
        <KPICard label="Total Revenue"      value={fmt.currency(summary?.total_revenue)}  icon={MdTrendingUp}       color="#22c55e" />
        <KPICard label="Total Expenses"     value={fmt.currency(summary?.total_expenses)} icon={MdTrendingDown}     color="#ef4444" />
        <KPICard label="Net Profit / Loss"
          value={fmt.currency(summary?.net_profit)}
          icon={MdAttachMoney}
          color={netPositive ? '#22c55e' : '#ef4444'}
          sub={netPositive ? '🟢 Profitable' : '🔴 Loss'} />
        <KPICard label="Annual Labour Cost" value={fmt.currency(labour?.annual_cost)}     icon={MdPeople}           color="#f59e0b" sub={`₹${labour?.daily_rate?.toLocaleString('en-IN')}/day`} />
        <KPICard label="Inventory Value"    value={fmt.currency(summary?.inventory_value)}icon={MdWarehouse}        color="#3b82f6" />
        <KPICard label="Labour Cost (Year)" value={fmt.currency(summary?.labour_cost)}    icon={MdInventory}        color="#8b5cf6" />
        <KPICard label="Low Stock Alerts"   value={alerts.length}                          icon={MdShoppingCart}     color={alerts.length > 0 ? '#ef4444' : '#22c55e'} sub={alerts.length > 0 ? 'Items need reorder' : 'All stocked'} />
        <KPICard label="Seasonal Burden"    value={fmt.currency(labour?.seasonal_burden)} icon={MdAssignmentReturn} color="#f97316" sub={`Per active month (${labour?.active_months} months)`} />
      </div>

      {/* ── Charts ────────────────────────────────────────────────────── */}
      <div className="charts-grid">

        {/* Monthly Sales & Expenses */}
        <div className="chart-card">
          <div className="chart-title">📈 Monthly Revenue vs Expenses</div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={chartData} barSize={16}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `₹${(v/1000).toFixed(0)}k`} />
              <Tooltip formatter={(v) => fmt.currency(v)} />
              <Legend />
              <Bar dataKey="Revenue"  fill="#3b82f6" radius={[3,3,0,0]} />
              <Bar dataKey="Expenses" fill="#ef4444" radius={[3,3,0,0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Monthly Profit/Loss */}
        <div className="chart-card">
          <div className="chart-title">💹 Monthly Profit / Loss Trend</div>
          <ResponsiveContainer width="100%" height={240}>
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="month" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `₹${(v/1000).toFixed(0)}k`} />
              <Tooltip formatter={(v) => fmt.currency(v)} />
              <Line type="monotone" dataKey="Profit" stroke="#22c55e" strokeWidth={2} dot={{ r: 4 }} />
            </LineChart>
          </ResponsiveContainer>
        </div>

        {/* Product-wise Revenue */}
        <div className="chart-card">
          <div className="chart-title">🍞 Product-wise Revenue</div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={productRevData} layout="vertical" barSize={18}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis type="number" tick={{ fontSize: 11 }} tickFormatter={v => `₹${(v/1000).toFixed(0)}k`} />
              <YAxis type="category" dataKey="name" tick={{ fontSize: 11 }} width={60} />
              <Tooltip formatter={(v) => fmt.currency(v)} />
              <Bar dataKey="Revenue" radius={[0,4,4,0]}>
                {productRevData.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Expense Breakdown */}
        <div className="chart-card">
          <div className="chart-title">🥧 Expense Breakdown</div>
          <ResponsiveContainer width="100%" height={240}>
            <PieChart>
              <Pie data={expensePie} dataKey="value" nameKey="name"
                   cx="50%" cy="50%" outerRadius={90} innerRadius={50}
                   paddingAngle={3} label={({ name, percent }) => `${name} ${(percent*100).toFixed(0)}%`}
                   labelLine={false}>
                {expensePie.map((e, i) => <Cell key={i} fill={e.fill} />)}
              </Pie>
              <Tooltip formatter={(v) => fmt.currency(v)} />
            </PieChart>
          </ResponsiveContainer>
        </div>

        {/* Product Margin Chart */}
        <div className="chart-card">
          <div className="chart-title">📊 Product Profit Margins (%)</div>
          <ResponsiveContainer width="100%" height={240}>
            <BarChart data={productRevData} barSize={32}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
              <XAxis dataKey="name" tick={{ fontSize: 11 }} />
              <YAxis tick={{ fontSize: 11 }} unit="%" />
              <Tooltip formatter={(v) => `${v}%`} />
              <Bar dataKey="Margin" radius={[4,4,0,0]}>
                {productRevData.map((e, i) => (
                  <Cell key={i} fill={e.Margin < 0 ? '#ef4444' : e.Margin < 20 ? '#f59e0b' : '#22c55e'} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>

        {/* Seasonal Labour Allocation */}
        <div className="chart-card">
          <div className="chart-title">📅 Seasonal Labour — 12 Months View</div>
          <div style={{ fontSize: '.78rem', color: 'var(--text-muted)', marginBottom: 8 }}>
            Annual: {fmt.currency(labour?.annual_cost)} → Allocated over {labour?.active_months} active months = {fmt.currency(labour?.seasonal_burden)}/month
          </div>
          <div className="seasonal-months">
            {MONTHS.map((m, i) => {
              const isActive = i < (labour?.active_months || 5);
              const h = isActive ? 100 : 30;
              return (
                <div key={m} className="seasonal-bar-wrap">
                  <div className={`seasonal-bar ${isActive ? 'active' : 'inactive'}`} style={{ height: `${h}%` }} />
                  <span className="seasonal-month-label">{m}</span>
                </div>
              );
            })}
          </div>
          <div style={{ marginTop: 10, display: 'flex', gap: 12, fontSize: '.75rem' }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 10, height: 10, background: 'var(--accent-blue)', borderRadius: 2, display: 'inline-block' }} />
              Active (Production)
            </span>
            <span style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
              <span style={{ width: 10, height: 10, background: 'var(--border)', borderRadius: 2, display: 'inline-block' }} />
              Inactive (Labour paid)
            </span>
          </div>
        </div>

      </div>

      {/* ── Product Performance Cards ──────────────────────────────────── */}
      <div className="card" style={{ marginBottom: 24 }}>
        <div className="card-header">
          <span className="card-title">🍞 Product Performance</span>
          <span className="badge badge-blue">{year}</span>
        </div>
        <div className="product-cards">
          {margins.map(p => <ProductCard key={p.id} p={p} />)}
        </div>
      </div>

      {/* ── Inventory Alerts ───────────────────────────────────────────── */}
      {alerts.length > 0 && (
        <div className="card" style={{ marginBottom: 24 }}>
          <div className="card-header">
            <span className="card-title">⚠️ Low Stock Alerts</span>
            <span className="badge badge-red">{alerts.length} items</span>
          </div>
          <div className="table-wrapper">
            <table>
              <thead>
                <tr>
                  <th>Ingredient</th><th>Unit</th><th>Current Stock</th><th>Reorder Level</th><th>Status</th>
                </tr>
              </thead>
              <tbody>
                {alerts.map(a => (
                  <tr key={a.id}>
                    <td>{a.name}</td>
                    <td>{a.unit}</td>
                    <td>{fmt.number(a.current_stock)}</td>
                    <td>{fmt.number(a.reorder_level)}</td>
                    <td>
                      <span className={`stock-indicator ${a.current_stock <= 0 ? 'stock-critical' : 'stock-warning'}`}>
                        <span className="stock-dot" />
                        {a.current_stock <= 0 ? 'Out of Stock' : 'Reorder Soon'}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
