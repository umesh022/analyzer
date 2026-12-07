import { useEffect, useState } from 'react';
import api  from '../utils/api';
import { fmt } from '../utils/format';

export default function Inventory() {
  const [items, setItems]     = useState([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/ingredients').then(r => setItems(r.data)).finally(() => setLoading(false));
  }, []);

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  const critical = items.filter(i => i.current_stock <= 0);
  const warning  = items.filter(i => i.current_stock > 0 && i.needs_reorder);
  const healthy  = items.filter(i => !i.needs_reorder && i.current_stock > 0);

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">🏭 Inventory Dashboard</h1>
      </div>

      {/* Summary */}
      <div className="kpi-grid" style={{ marginBottom: 24 }}>
        <div className="kpi-card" style={{ '--kpi-color':'#22c55e' }}>
          <div className="kpi-icon">✅</div>
          <div className="kpi-body"><div className="kpi-label">Healthy Stock</div><div className="kpi-value">{healthy.length}</div></div>
        </div>
        <div className="kpi-card" style={{ '--kpi-color':'#f59e0b' }}>
          <div className="kpi-icon">⚠️</div>
          <div className="kpi-body"><div className="kpi-label">Reorder Soon</div><div className="kpi-value">{warning.length}</div></div>
        </div>
        <div className="kpi-card" style={{ '--kpi-color':'#ef4444' }}>
          <div className="kpi-icon">🚨</div>
          <div className="kpi-body"><div className="kpi-label">Out of Stock</div><div className="kpi-value">{critical.length}</div></div>
        </div>
        <div className="kpi-card" style={{ '--kpi-color':'#3b82f6' }}>
          <div className="kpi-icon">📦</div>
          <div className="kpi-body"><div className="kpi-label">Total Ingredients</div><div className="kpi-value">{items.length}</div></div>
        </div>
      </div>

      {/* Cards Grid */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14, marginBottom: 24 }}>
        {items.map(item => {
          const cls   = fmt.stockClass(item.current_stock, item.reorder_level);
          const color = cls === 'stock-critical' ? '#ef4444' : cls === 'stock-warning' ? '#f59e0b' : '#22c55e';
          const pct   = item.reorder_level > 0
            ? Math.min((item.current_stock / (item.reorder_level * 3)) * 100, 100)
            : 100;
          return (
            <div key={item.id} className="card" style={{ padding: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ fontWeight: 600 }}>{item.name}</span>
                <span className={`stock-indicator ${cls}`}>
                  <span className="stock-dot" />
                  {cls === 'stock-critical' ? 'Out' : cls === 'stock-warning' ? 'Low' : 'OK'}
                </span>
              </div>
              <div style={{ fontSize: '1.6rem', fontWeight: 700, marginBottom: 4, color }}>
                {fmt.number(item.current_stock)} <span style={{ fontSize: '.8rem', fontWeight: 400, color: 'var(--text-muted)' }}>{item.unit}</span>
              </div>
              <div style={{ fontSize: '.75rem', color: 'var(--text-muted)', marginBottom: 8 }}>
                Reorder at: {fmt.number(item.reorder_level)} {item.unit}
              </div>
              <div style={{ height: 6, background: 'var(--border)', borderRadius: 99 }}>
                <div style={{ height: '100%', width: `${pct}%`, background: color, borderRadius: 99, transition: 'width .5s' }} />
              </div>
              {item.avg_rate > 0 && (
                <div style={{ fontSize: '.72rem', color: 'var(--text-muted)', marginTop: 6 }}>
                  Avg Rate: {fmt.currency(item.avg_rate)}/{item.unit}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {/* Full Table */}
      <div className="card">
        <div className="card-header"><span className="card-title">📋 Full Inventory List</span></div>
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>Ingredient</th><th>Unit</th><th>Stock</th><th>Reorder Level</th><th>Avg Rate</th><th>Stock Value</th><th>Status</th></tr>
            </thead>
            <tbody>
              {items.map(i => {
                const cls = fmt.stockClass(i.current_stock, i.reorder_level);
                return (
                  <tr key={i.id}>
                    <td><strong>{i.name}</strong></td>
                    <td>{i.unit}</td>
                    <td>{fmt.number(i.current_stock)}</td>
                    <td>{fmt.number(i.reorder_level)}</td>
                    <td>{fmt.currency(i.avg_rate)}</td>
                    <td>{fmt.currency(i.current_stock * i.avg_rate)}</td>
                    <td>
                      <span className={`stock-indicator ${cls}`}>
                        <span className="stock-dot" />
                        {cls === 'stock-critical' ? 'Out of Stock' : cls === 'stock-warning' ? 'Reorder Soon' : 'Healthy'}
                      </span>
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
