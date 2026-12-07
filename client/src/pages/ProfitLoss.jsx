import { useEffect, useState } from 'react';
import {
  ComposedChart, Bar, Line, XAxis, YAxis, CartesianGrid,
  Tooltip, Legend, ResponsiveContainer, Cell,
} from 'recharts';
import api     from '../utils/api';
import { fmt } from '../utils/format';

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export default function ProfitLoss() {
  const currentYear = new Date().getFullYear();
  const [year,    setYear]    = useState(currentYear);
  const [summary, setSummary] = useState(null);
  const [monthly, setMonthly] = useState([]);
  const [products,setProducts]= useState([]);
  const [loading, setLoading] = useState(true);

  const load = async (yr) => {
    setLoading(true);
    const [s, m, p] = await Promise.all([
      api.get(`/dashboard/summary?year=${yr}`),
      api.get(`/dashboard/monthly/${yr}`),
      api.get(`/dashboard/product-margins?year=${yr}`),
    ]);
    setSummary(s.data); setMonthly(m.data); setProducts(p.data);
    setLoading(false);
  };

  useEffect(() => { load(year); }, [year]);

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg"/></div>;

  const netPositive = parseFloat(summary?.net_profit || 0) >= 0;

  const chartData = monthly.map(m => ({
    month:    MONTHS[m.month - 1],
    Revenue:  parseFloat(m.revenue  || 0),
    Expenses: parseFloat(m.expenses || 0),
    Profit:   parseFloat(m.net_profit || 0),
  }));

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">📊 Profit & Loss</h1>
        <div style={{ display:'flex', gap:8, alignItems:'center' }}>
          <label className="form-label" style={{ margin:0 }}>Year:</label>
          <select className="form-control" style={{ width:'auto' }} value={year} onChange={e => setYear(e.target.value)}>
            {[currentYear, currentYear-1, currentYear-2].map(y => <option key={y}>{y}</option>)}
          </select>
        </div>
      </div>

      {/* Annual KPIs */}
      <div className="kpi-grid" style={{ marginBottom:24 }}>
        <div className="kpi-card" style={{'--kpi-color':'#22c55e'}}>
          <div className="kpi-icon">💰</div>
          <div className="kpi-body">
            <div className="kpi-label">Annual Revenue</div>
            <div className="kpi-value">{fmt.currency(summary?.total_revenue)}</div>
          </div>
        </div>
        <div className="kpi-card" style={{'--kpi-color':'#ef4444'}}>
          <div className="kpi-icon">💸</div>
          <div className="kpi-body">
            <div className="kpi-label">Annual Expenses</div>
            <div className="kpi-value">{fmt.currency(summary?.total_expenses)}</div>
          </div>
        </div>
        <div className="kpi-card" style={{'--kpi-color': netPositive ? '#22c55e' : '#ef4444'}}>
          <div className="kpi-icon">{netPositive ? '📈' : '📉'}</div>
          <div className="kpi-body">
            <div className="kpi-label">Net Profit / Loss</div>
            <div className="kpi-value">{fmt.currency(summary?.net_profit)}</div>
            <div className="kpi-sub">{netPositive ? '🟢 Profitable Year' : '🔴 Loss Year'}</div>
          </div>
        </div>
        <div className="kpi-card" style={{'--kpi-color':'#f59e0b'}}>
          <div className="kpi-icon">👷</div>
          <div className="kpi-body">
            <div className="kpi-label">Labour Cost</div>
            <div className="kpi-value">{fmt.currency(summary?.labour_cost)}</div>
          </div>
        </div>
      </div>

      {/* Combined chart */}
      <div className="chart-card" style={{ marginBottom:20 }}>
        <div className="chart-title">📈 Monthly Revenue, Expenses & Profit — {year}</div>
        <ResponsiveContainer width="100%" height={300}>
          <ComposedChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="month" tick={{ fontSize:11 }} />
            <YAxis tick={{ fontSize:11 }} tickFormatter={v=>`₹${(v/1000).toFixed(0)}k`} />
            <Tooltip formatter={v => fmt.currency(v)} />
            <Legend />
            <Bar dataKey="Revenue"  fill="#3b82f6" radius={[3,3,0,0]} barSize={14} />
            <Bar dataKey="Expenses" fill="#ef4444" radius={[3,3,0,0]} barSize={14} />
            <Line type="monotone" dataKey="Profit" stroke="#22c55e" strokeWidth={2.5} dot={{ r:4 }} />
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      {/* Monthly P&L Table */}
      <div className="card" style={{ marginBottom:20 }}>
        <div className="card-header"><span className="card-title">Monthly P&L Statement</span></div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>Month</th><th>Revenue</th><th>Expenses</th><th>Gross Profit</th><th>Margin %</th><th>Status</th></tr>
            </thead>
            <tbody>
              {monthly.map((m, i) => {
                const rev  = parseFloat(m.revenue || 0);
                const exp  = parseFloat(m.expenses || 0);
                const net  = parseFloat(m.net_profit || 0);
                const marg = rev > 0 ? (net / rev) * 100 : 0;
                return (
                  <tr key={i}>
                    <td><strong>{MONTHS[m.month - 1]}</strong></td>
                    <td style={{ color:'var(--accent-green)', fontWeight:600 }}>{fmt.currency(rev)}</td>
                    <td style={{ color:'var(--accent-red)' }}>{fmt.currency(exp)}</td>
                    <td style={{ fontWeight:700, color: net >= 0 ? 'var(--accent-green)' : 'var(--accent-red)' }}>
                      {fmt.currency(net)}
                    </td>
                    <td><span className={`badge ${fmt.marginBadge(marg)}`}>{fmt.percent(marg)}</span></td>
                    <td>
                      {rev === 0
                        ? <span className="badge badge-yellow">No Sales</span>
                        : net >= 0
                          ? <span className="badge badge-green">🟢 Profit</span>
                          : <span className="badge badge-red">🔴 Loss</span>
                      }
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Product-wise P&L */}
      <div className="card">
        <div className="card-header"><span className="card-title">Product-wise Profit & Loss</span></div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>Product</th><th>Revenue</th><th>Avg Cost/Unit</th><th>Current Price</th><th>Margin %</th><th>Status</th></tr>
            </thead>
            <tbody>
              {products.map(p => {
                const m = parseFloat(p.margin_pct || 0);
                return (
                  <tr key={p.id}>
                    <td><strong>🍞 {p.name}</strong></td>
                    <td style={{ color:'var(--accent-green)', fontWeight:600 }}>{fmt.currency(p.total_revenue)}</td>
                    <td>{fmt.currency(p.avg_cost_per_unit)}</td>
                    <td>{fmt.currency(p.selling_price)}</td>
                    <td><span className={`badge ${fmt.marginBadge(m)}`}>{fmt.percent(m)}</span></td>
                    <td>
                      {m < 0  ? <span className="badge badge-red">🔴 Loss</span>
                      : m < parseFloat(p.target_margin)
                               ? <span className="badge badge-yellow">🟡 Below Target</span>
                               : <span className="badge badge-green">🟢 Healthy</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
