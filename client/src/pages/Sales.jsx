import { useEffect, useState } from 'react';
import { MdAdd, MdDelete } from 'react-icons/md';
import api  from '../utils/api';
import { fmt } from '../utils/format';
import toast from 'react-hot-toast';

const empty = { sale_date:'', product_id:'', quantity_sold:'', selling_price:'', customer_name:'', invoice_no:'', notes:'' };

export default function Sales() {
  const [rows,     setRows]     = useState([]);
  const [products, setProducts] = useState([]);
  const [open,     setOpen]     = useState(false);
  const [form,     setForm]     = useState(empty);
  const [loading,  setLoading]  = useState(true);
  const [filters,  setFilters]  = useState({ from:'', to:'', product_id:'' });

  const load = async () => {
    const p = new URLSearchParams(filters).toString();
    const [s, pr] = await Promise.all([
      api.get(`/sales?${p}`),
      api.get('/products'),
    ]);
    setRows(s.data); setProducts(pr.data); setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    try {
      await api.post('/sales', form);
      toast.success('Sale recorded');
      setOpen(false); setForm(empty); load();
    } catch(e) { toast.error(e.response?.data?.error || 'Error'); }
  };

  const remove = async (id) => {
    if (!confirm('Delete this sale?')) return;
    await api.delete(`/sales/${id}`);
    toast.success('Deleted'); load();
  };

  const totalRevenue = rows.reduce((s,r) => s + parseFloat(r.revenue), 0);

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">💵 Sales Management</h1>
        <button className="btn btn-primary" onClick={() => { setForm(empty); setOpen(true); }}>
          <MdAdd size={18} /> Record Sale
        </button>
      </div>

      {/* Filters */}
      <div className="card" style={{ marginBottom: 16 }}>
        <div style={{ display:'flex', gap:12, flexWrap:'wrap', alignItems:'flex-end' }}>
          <div className="form-group" style={{ marginBottom:0, flex:'1 1 130px' }}>
            <label className="form-label">From</label>
            <input className="form-control" type="date" value={filters.from} onChange={e => setFilters({...filters, from:e.target.value})} />
          </div>
          <div className="form-group" style={{ marginBottom:0, flex:'1 1 130px' }}>
            <label className="form-label">To</label>
            <input className="form-control" type="date" value={filters.to} onChange={e => setFilters({...filters, to:e.target.value})} />
          </div>
          <div className="form-group" style={{ marginBottom:0, flex:'1 1 160px' }}>
            <label className="form-label">Product</label>
            <select className="form-control" value={filters.product_id} onChange={e => setFilters({...filters, product_id:e.target.value})}>
              <option value="">All Products</option>
              {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </div>
          <button className="btn btn-ghost" onClick={load}>Filter</button>
          <div style={{ marginLeft:'auto', fontWeight:700, color:'var(--accent-green)', fontSize:'1rem' }}>
            Total: {fmt.currency(totalRevenue)}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="table-wrapper">
          <table>
            <thead>
              <tr><th>Date</th><th>Product</th><th>Qty</th><th>Price</th><th>Revenue</th><th>Customer</th><th></th></tr>
            </thead>
            <tbody>
              {rows.length === 0 && <tr><td colSpan={7} style={{ textAlign:'center', color:'var(--text-muted)', padding:30 }}>No sales found</td></tr>}
              {rows.map(r => (
                <tr key={r.id}>
                  <td>{fmt.date(r.sale_date)}</td>
                  <td><strong>{r.product_name}</strong></td>
                  <td>{fmt.number(r.quantity_sold)}</td>
                  <td>{fmt.currency(r.selling_price)}</td>
                  <td style={{ color:'var(--accent-green)', fontWeight:600 }}>{fmt.currency(r.revenue)}</td>
                  <td>{r.customer_name || '—'}</td>
                  <td>
                    <button className="btn btn-danger btn-sm" onClick={() => remove(r.id)}><MdDelete size={14} /></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal */}
      {open && (
        <div className="modal-overlay" onClick={e => e.target === e.currentTarget && setOpen(false)}>
          <div className="modal-box">
            <div className="modal-header">Record Sale <button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>✕</button></div>
            <div className="modal-body">
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Date *</label>
                  <input className="form-control" type="date" value={form.sale_date} onChange={e => setForm({...form,sale_date:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Product *</label>
                  <select className="form-control" value={form.product_id} onChange={e => setForm({...form,product_id:e.target.value})}>
                    <option value="">Select…</option>
                    {products.map(p => <option key={p.id} value={p.id}>{p.name}</option>)}
                  </select></div>
              </div>
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Quantity *</label>
                  <input className="form-control" type="number" min="0" step="0.01" value={form.quantity_sold} onChange={e => setForm({...form,quantity_sold:e.target.value})} /></div>
                <div className="form-group"><label className="form-label">Selling Price (₹) *</label>
                  <input className="form-control" type="number" min="0" step="0.01" value={form.selling_price} onChange={e => setForm({...form,selling_price:e.target.value})} /></div>
              </div>
              <div className="form-group"><label className="form-label">Customer Name</label>
                <input className="form-control" value={form.customer_name} onChange={e => setForm({...form,customer_name:e.target.value})} /></div>
              {form.quantity_sold && form.selling_price && (
                <div className="alert alert-success">
                  Revenue = {fmt.currency(form.quantity_sold * form.selling_price)}
                </div>
              )}
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={() => setOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={save}>💾 Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
