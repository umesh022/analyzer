import { useState } from 'react';
import { MdPictureAsPdf, MdTableChart, MdPrint } from 'react-icons/md';
import api  from '../utils/api';
import { fmt } from '../utils/format';
import toast from 'react-hot-toast';

const REPORT_TYPES = [
  { id: 'daily',       label: '📅 Daily Sales Report',         hasDate: true },
  { id: 'monthly',     label: '📆 Monthly Sales Report',       hasMonth: true },
  { id: 'yearly',      label: '📊 Yearly Financial Report',    hasYear: true },
  { id: 'product',     label: '🍞 Product-wise Profit Report', hasYear: true },
  { id: 'ingredients', label: '🌾 Ingredient Consumption',     hasMonth: true },
];

export default function Reports() {
  const today = new Date().toISOString().split('T')[0];
  const year  = new Date().getFullYear();
  const month = new Date().getMonth() + 1;

  const [type,    setType]    = useState('monthly');
  const [date,    setDate]    = useState(today);
  const [selYear, setSelYear] = useState(year);
  const [selMonth,setSelMonth]= useState(month);
  const [data,    setData]    = useState(null);
  const [loading, setLoading] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      let url = '';
      if (type === 'daily')       url = `/reports/daily?date=${date}`;
      if (type === 'monthly')     url = `/reports/monthly?year=${selYear}&month=${selMonth}`;
      if (type === 'yearly')      url = `/reports/yearly?year=${selYear}`;
      if (type === 'product')     url = `/reports/product?year=${selYear}`;
      if (type === 'ingredients') url = `/reports/ingredients?year=${selYear}&month=${selMonth}`;
      const res = await api.get(url);
      setData(res.data);
    } catch { toast.error('Failed to load report'); }
    finally { setLoading(false); }
  };

  const exportPDF = () => {
    window.open(`/api/reports/export/pdf?type=${type}&year=${selYear}&month=${selMonth}`, '_blank');
  };
  const exportExcel = () => {
    window.open(`/api/reports/export/excel?year=${selYear}&month=${selMonth}`, '_blank');
  };
  const print = () => window.print();

  const selected = REPORT_TYPES.find(r => r.id === type);

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">📋 Reports</h1>
        <div className="page-actions">
          <button className="btn btn-danger btn-sm"   onClick={exportPDF}>  <MdPictureAsPdf size={16} /> PDF</button>
          <button className="btn btn-success btn-sm"  onClick={exportExcel}><MdTableChart   size={16} /> Excel</button>
          <button className="btn btn-ghost btn-sm"    onClick={print}>      <MdPrint         size={16} /> Print</button>
        </div>
      </div>

      {/* Filters */}
      <div className="card" style={{ marginBottom: 20 }}>
        <div style={{ display: 'flex', gap: 14, flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <div className="form-group" style={{ marginBottom: 0, flex: '1 1 200px' }}>
            <label className="form-label">Report Type</label>
            <select className="form-control" value={type} onChange={e => { setType(e.target.value); setData(null); }}>
              {REPORT_TYPES.map(r => <option key={r.id} value={r.id}>{r.label}</option>)}
            </select>
          </div>
          {selected?.hasDate && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Date</label>
              <input className="form-control" type="date" value={date} onChange={e => setDate(e.target.value)} />
            </div>
          )}
          {(selected?.hasMonth || selected?.hasYear) && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Year</label>
              <select className="form-control" value={selYear} onChange={e => setSelYear(e.target.value)}>
                {[year, year-1, year-2].map(y => <option key={y}>{y}</option>)}
              </select>
            </div>
          )}
          {selected?.hasMonth && (
            <div className="form-group" style={{ marginBottom: 0 }}>
              <label className="form-label">Month</label>
              <select className="form-control" value={selMonth} onChange={e => setSelMonth(e.target.value)}>
                {Array.from({length:12},(_,i)=>i+1).map(m => (
                  <option key={m} value={m}>{new Date(2024,m-1).toLocaleString('en',{month:'long'})}</option>
                ))}
              </select>
            </div>
          )}
          <button className="btn btn-primary" onClick={load} disabled={loading}>
            {loading ? 'Loading...' : '🔍 Generate Report'}
          </button>
        </div>
      </div>

      {/* Results */}
      {data && (
        <div className="card">
          <div className="card-header">
            <span className="card-title">{selected?.label}</span>
          </div>
          {/* Monthly Sales */}
          {type === 'monthly' && data.sales && (
            <div className="table-wrapper">
              <table>
                <thead><tr><th>Product</th><th>Qty Sold</th><th>Revenue</th></tr></thead>
                <tbody>
                  {data.sales.map((r,i) => (
                    <tr key={i}>
                      <td>{r.name}</td>
                      <td>{fmt.number(r.qty)}</td>
                      <td>{fmt.currency(r.revenue)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {/* Product Wise */}
          {type === 'product' && Array.isArray(data) && (
            <div className="table-wrapper">
              <table>
                <thead><tr><th>Product</th><th>Revenue</th><th>Cost</th><th>Profit</th><th>Margin%</th></tr></thead>
                <tbody>
                  {data.map((r,i) => (
                    <tr key={i}>
                      <td>{r.name}</td>
                      <td>{fmt.currency(r.revenue)}</td>
                      <td>{fmt.currency(r.cost)}</td>
                      <td style={{ color: r.profit >= 0 ? 'var(--accent-green)' : 'var(--accent-red)', fontWeight: 600 }}>
                        {fmt.currency(r.profit)}
                      </td>
                      <td><span className={`badge ${fmt.marginBadge(r.margin_pct)}`}>{fmt.percent(r.margin_pct)}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {/* Ingredients */}
          {type === 'ingredients' && Array.isArray(data) && (
            <div className="table-wrapper">
              <table>
                <thead><tr><th>Ingredient</th><th>Unit</th><th>Total Used</th><th>Total Cost</th></tr></thead>
                <tbody>
                  {data.map((r,i) => (
                    <tr key={i}>
                      <td>{r.name}</td><td>{r.unit}</td>
                      <td>{fmt.number(r.total_used)}</td>
                      <td>{fmt.currency(r.total_cost)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {/* Daily */}
          {type === 'daily' && data.summary && (
            <div>
              <div className="kpi-grid" style={{ marginBottom: 16 }}>
                <div className="kpi-card" style={{ '--kpi-color':'#22c55e' }}>
                  <div className="kpi-body"><div className="kpi-label">Revenue</div><div className="kpi-value">{fmt.currency(data.summary.total_revenue)}</div></div>
                </div>
                <div className="kpi-card" style={{ '--kpi-color':'#ef4444' }}>
                  <div className="kpi-body"><div className="kpi-label">Expenses</div><div className="kpi-value">{fmt.currency(data.summary.total_expenses)}</div></div>
                </div>
                <div className="kpi-card" style={{ '--kpi-color': data.summary.net >= 0 ? '#22c55e' : '#ef4444' }}>
                  <div className="kpi-body"><div className="kpi-label">Net</div><div className="kpi-value">{fmt.currency(data.summary.net)}</div></div>
                </div>
              </div>
              <div className="table-wrapper">
                <table>
                  <thead><tr><th>Product</th><th>Qty</th><th>Price</th><th>Revenue</th></tr></thead>
                  <tbody>
                    {data.sales.map((r,i) => (
                      <tr key={i}><td>{r.product_name}</td><td>{r.quantity_sold}</td><td>{fmt.currency(r.selling_price)}</td><td>{fmt.currency(r.revenue)}</td></tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}

      {!data && !loading && (
        <div className="empty-state">
          <div className="empty-state-icon">📋</div>
          <p>Select a report type and click <strong>Generate Report</strong></p>
        </div>
      )}
    </div>
  );
}
