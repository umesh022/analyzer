import { useEffect, useState } from 'react';
import {
  BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, Cell, Legend,
} from 'recharts';
import api  from '../utils/api';
import { fmt } from '../utils/format';

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

export default function Seasonal() {
  const year = new Date().getFullYear();
  const [data,    setData]    = useState(null);
  const [config,  setConfig]  = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    Promise.all([
      api.get(`/seasonal/analysis/${year}`),
      api.get(`/seasonal/config/${year}`),
    ]).then(([a, c]) => {
      setData(a.data);
      setConfig(c.data);
    }).finally(() => setLoading(false));
  }, [year]);

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  const chartData = (data?.months || []).map(m => ({
    month:          MONTHS[m.month - 1],
    'Labour Paid':  m.labour_actual,
    'Labour Burden':m.labour_burden,
    Revenue:        m.revenue,
    isActive:       m.is_active,
  }));

  const activeMonths   = config.filter(c => c.is_active).length;
  const inactiveMonths = 12 - activeMonths;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">📅 Seasonal Analysis</h1>
        <span className="badge badge-blue">FY {year}</span>
      </div>

      {/* KPI row */}
      <div className="kpi-grid" style={{ marginBottom: 24 }}>
        <div className="kpi-card" style={{ '--kpi-color': '#f59e0b' }}>
          <div className="kpi-icon" style={{ fontSize: '1.3rem' }}>👷</div>
          <div className="kpi-body">
            <div className="kpi-label">Annual Labour Cost</div>
            <div className="kpi-value">{fmt.currency(data?.annual_labour)}</div>
            <div className="kpi-sub">{fmt.currency(data?.daily_rate)} / day × 365 days</div>
          </div>
        </div>
        <div className="kpi-card" style={{ '--kpi-color': '#3b82f6' }}>
          <div className="kpi-icon" style={{ fontSize: '1.3rem' }}>📆</div>
          <div className="kpi-body">
            <div className="kpi-label">Active Production Months</div>
            <div className="kpi-value">{activeMonths} months</div>
            <div className="kpi-sub">{inactiveMonths} idle months still paid</div>
          </div>
        </div>
        <div className="kpi-card" style={{ '--kpi-color': '#ef4444' }}>
          <div className="kpi-icon" style={{ fontSize: '1.3rem' }}>⚖️</div>
          <div className="kpi-body">
            <div className="kpi-label">Monthly Labour Burden</div>
            <div className="kpi-value">{fmt.currency(data?.monthly_burden)}</div>
            <div className="kpi-sub">Allocated per active production month</div>
          </div>
        </div>
        <div className="kpi-card" style={{ '--kpi-color': '#22c55e' }}>
          <div className="kpi-icon" style={{ fontSize: '1.3rem' }}>📊</div>
          <div className="kpi-body">
            <div className="kpi-label">Off-season Cost</div>
            <div className="kpi-value">{fmt.currency(data?.daily_rate * 30 * inactiveMonths)}</div>
            <div className="kpi-sub">Must be recovered in active months</div>
          </div>
        </div>
      </div>

      {/* Explanation flow */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div className="card-header"><span className="card-title">🔄 Seasonal Cost Flow</span></div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap', padding: '10px 0' }}>
          {[
            { label: 'Annual Labour', value: fmt.currency(data?.annual_labour), color: '#f59e0b' },
            { label: '÷ Active Months', value: `${activeMonths}`, color: '#3b82f6' },
            { label: 'Monthly Burden', value: fmt.currency(data?.monthly_burden), color: '#ef4444' },
            { label: 'Add to Product Cost', value: 'Per Unit Cost ↑', color: '#8b5cf6' },
            { label: 'Required Selling Price', value: 'Price + 20% Margin', color: '#22c55e' },
          ].map((s, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              {i > 0 && <span style={{ color: 'var(--text-muted)', fontSize: '1.2rem' }}>→</span>}
              <div style={{
                background: `${s.color}15`, border: `1px solid ${s.color}40`,
                borderRadius: 8, padding: '8px 14px', textAlign: 'center',
              }}>
                <div style={{ fontSize: '.72rem', color: 'var(--text-muted)', marginBottom: 2 }}>{s.label}</div>
                <div style={{ fontWeight: 700, color: s.color }}>{s.value}</div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 12 Month Chart */}
      <div className="chart-card" style={{ marginBottom: 20 }}>
        <div className="chart-title">📊 12-Month Labour vs Revenue (Blue = Active)</div>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={chartData} barSize={14}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
            <XAxis dataKey="month" tick={{ fontSize: 11 }} />
            <YAxis tick={{ fontSize: 11 }} tickFormatter={v => `₹${(v/1000).toFixed(0)}k`} />
            <Tooltip formatter={v => fmt.currency(v)} />
            <Legend />
            <Bar dataKey="Labour Paid"   fill="#f59e0b" radius={[3,3,0,0]} />
            <Bar dataKey="Labour Burden" fill="#ef4444" radius={[3,3,0,0]} />
            <Bar dataKey="Revenue"       radius={[3,3,0,0]}>
              {chartData.map((e, i) => <Cell key={i} fill={e.isActive ? '#3b82f6' : '#94a3b8'} />)}
            </Bar>
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Month-by-month table */}
      <div className="card">
        <div className="card-header"><span className="card-title">📋 Month-by-Month Breakdown</span></div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr>
                <th>Month</th><th>Status</th><th>Labour Paid</th><th>Labour Burden</th><th>Revenue</th><th>Net</th>
              </tr>
            </thead>
            <tbody>
              {(data?.months || []).map(m => {
                const net = m.revenue - m.labour_burden;
                return (
                  <tr key={m.month}>
                    <td><strong>{MONTHS[m.month-1]}</strong></td>
                    <td>
                      <span className={`badge ${m.is_active ? 'badge-green' : 'badge-yellow'}`}>
                        {m.is_active ? '🟢 Active' : '🟡 Idle'}
                      </span>
                    </td>
                    <td>{fmt.currency(m.labour_actual)}</td>
                    <td>{m.is_active ? fmt.currency(m.labour_burden) : '—'}</td>
                    <td>{fmt.currency(m.revenue)}</td>
                    <td style={{ color: net >= 0 ? 'var(--accent-green)' : 'var(--accent-red)', fontWeight: 600 }}>
                      {fmt.currency(net)}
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
