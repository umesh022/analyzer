import { useEffect, useState } from 'react';
import api  from '../utils/api';
import { fmt } from '../utils/format';

export default function PricePanel() {
  const year = new Date().getFullYear();
  const [data, setData]     = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get(`/price/recommendations?year=${year}`)
      .then(r => setData(r.data))
      .finally(() => setLoading(false));
  }, [year]);

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">💰 Price Analysis & Recommendations</h1>
        <span className="badge badge-blue">FY {year}</span>
      </div>

      {/* Summary Cards */}
      <div className="kpi-grid" style={{ marginBottom: 24 }}>
        {data.map(p => {
          const color = p.color === 'danger' ? 'var(--accent-red)'
                      : p.color === 'warning' ? 'var(--accent-yellow)'
                      : 'var(--accent-green)';
          return (
            <div className="kpi-card" key={p.id} style={{ '--kpi-color': color }}>
              <div className="kpi-icon" style={{ fontSize: '1.4rem' }}>🍞</div>
              <div className="kpi-body">
                <div className="kpi-label">{p.name}</div>
                <div className="kpi-value">{fmt.currency(p.current_price)}</div>
                <div className="kpi-sub">{p.label}</div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Detailed Table */}
      <div className="card">
        <div className="card-header">
          <span className="card-title">📋 Product Price Analysis</span>
          <span className="badge badge-blue">Target margin: 20%</span>
        </div>
        <div className="table-wrapper">
          <table className="price-table">
            <thead>
              <tr>
                <th>Product</th>
                <th>Cost Price</th>
                <th>Current Price</th>
                <th>Margin %</th>
                <th>Target Margin</th>
                <th>Recommended Price</th>
                <th>Gap</th>
                <th>Action</th>
              </tr>
            </thead>
            <tbody>
              {data.map(p => {
                const positive = p.price_gap >= 0;
                return (
                  <tr key={p.id}>
                    <td><strong>🍞 {p.name}</strong></td>
                    <td>{fmt.currency(p.cost_price)}</td>
                    <td>{fmt.currency(p.current_price)}</td>
                    <td>
                      <span className={`badge ${fmt.marginBadge(p.margin_pct)}`}>
                        {fmt.percent(p.margin_pct)}
                      </span>
                    </td>
                    <td>{fmt.percent(p.target_margin)}</td>
                    <td style={{ fontWeight: 700, color: 'var(--accent-purple)' }}>
                      {fmt.currency(p.recommended_price)}
                    </td>
                    <td style={{ color: positive ? 'var(--accent-red)' : 'var(--accent-green)', fontWeight: 600 }}>
                      {positive ? '+' : ''}{fmt.currency(p.price_gap)}
                    </td>
                    <td>
                      <span className={`badge ${
                        p.action === 'increase' ? 'badge-red' :
                        p.action === 'adjust'   ? 'badge-yellow' :
                        'badge-green'
                      }`}>{p.label}</span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* How it works */}
      <div className="card" style={{ marginTop: 20 }}>
        <div className="card-header"><span className="card-title">ℹ️ Pricing Formula</span></div>
        <div style={{ fontSize: '.85rem', lineHeight: 1.8, color: 'var(--text-secondary)' }}>
          <p><strong>Recommended Price</strong> = Unit Cost × (1 + Target Margin %)</p>
          <p style={{ marginTop: 8 }}>Example: Cost = ₹25, Target = 20% → Recommended = ₹25 × 1.20 = <strong>₹30</strong></p>
          <p style={{ marginTop: 8 }}>
            🔴 <strong>Increase Price</strong> — margin below 70% of target<br/>
            🟡 <strong>Adjust Price</strong> — margin below target<br/>
            🟢 <strong>Maintain Price</strong> — margin meets target
          </p>
        </div>
      </div>
    </div>
  );
}
