import { useEffect, useState } from 'react';
import { MdAdd, MdEdit, MdDelete } from 'react-icons/md';
import api       from '../utils/api';
import { fmt }   from '../utils/format';
import toast     from 'react-hot-toast';

const empty = { name:'', description:'', selling_price:'', unit:'piece', target_margin:20 };

export default function Products() {
  const [rows,    setRows]    = useState([]);
  const [open,    setOpen]    = useState(false);
  const [editing, setEditing] = useState(null);
  const [form,    setForm]    = useState(empty);
  const [loading, setLoading] = useState(true);

  const load = () => api.get('/products').then(r => { setRows(r.data); setLoading(false); });

  useEffect(() => { load(); }, []);

  const openAdd  = () => { setEditing(null); setForm(empty); setOpen(true); };
  const openEdit = (p) => { setEditing(p.id); setForm({ name:p.name, description:p.description||'', selling_price:p.selling_price, unit:p.unit, target_margin:p.target_margin }); setOpen(true); };

  const save = async () => {
    try {
      if (editing) await api.put(`/products/${editing}`, form);
      else         await api.post('/products', form);
      toast.success(editing ? 'Product updated' : 'Product created');
      setOpen(false); load();
    } catch(e) { toast.error(e.response?.data?.error || 'Error'); }
  };

  const remove = async (id) => {
    if (!confirm('Deactivate this product?')) return;
    await api.delete(`/products/${id}`);
    toast.success('Product deactivated'); load();
  };

  const f = (k) => e => setForm({ ...form, [k]: e.target.value });

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">🍞 Products</h1>
        <button className="btn btn-primary" onClick={openAdd}><MdAdd size={18} /> Add Product</button>
      </div>

      {/* Cards */}
      <div className="product-cards" style={{ marginBottom: 24 }}>
        {rows.map(p => (
          <div key={p.id} className="product-card">
            <div className="product-card-header">
              <span className="product-card-name">🍞 {p.name}</span>
              <div style={{ display:'flex', gap:6 }}>
                <button className="btn btn-ghost btn-sm" onClick={() => openEdit(p)}><MdEdit size={14}/></button>
                <button className="btn btn-danger btn-sm" onClick={() => remove(p.id)}><MdDelete size={14}/></button>
              </div>
            </div>
            <div className="product-card-stat"><span className="product-card-stat-label">Selling Price</span><span className="product-card-stat-value">{fmt.currency(p.selling_price)}</span></div>
            <div className="product-card-stat"><span className="product-card-stat-label">Unit</span><span className="product-card-stat-value">{p.unit}</span></div>
            <div className="product-card-stat"><span className="product-card-stat-label">Target Margin</span><span className="product-card-stat-value">{fmt.percent(p.target_margin)}</span></div>
            {p.description && <div style={{ marginTop:8, fontSize:'.78rem', color:'var(--text-muted)' }}>{p.description}</div>}
          </div>
        ))}
      </div>

      {/* Table */}
      <div className="card">
        <div className="card-header"><span className="card-title">All Products</span></div>
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Name</th><th>Price</th><th>Unit</th><th>Target Margin</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map(p => (
                <tr key={p.id}>
                  <td><strong>{p.name}</strong><div style={{fontSize:'.75rem',color:'var(--text-muted)'}}>{p.description}</div></td>
                  <td>{fmt.currency(p.selling_price)}</td>
                  <td>{p.unit}</td>
                  <td><span className="badge badge-blue">{fmt.percent(p.target_margin)}</span></td>
                  <td><span className={`badge ${p.is_active ? 'badge-green' : 'badge-red'}`}>{p.is_active ? 'Active' : 'Inactive'}</span></td>
                  <td style={{display:'flex',gap:6}}>
                    <button className="btn btn-ghost btn-sm" onClick={() => openEdit(p)}><MdEdit size={14}/></button>
                    <button className="btn btn-danger btn-sm" onClick={() => remove(p.id)}><MdDelete size={14}/></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Modal */}
      {open && (
        <div className="modal-overlay" onClick={e => e.target===e.currentTarget && setOpen(false)}>
          <div className="modal-box">
            <div className="modal-header">{editing ? 'Edit Product' : 'Add Product'}<button className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>✕</button></div>
            <div className="modal-body">
              <div className="form-group"><label className="form-label">Product Name *</label>
                <input className="form-control" value={form.name} onChange={f('name')} placeholder="e.g. Bread" /></div>
              <div className="form-group"><label className="form-label">Description</label>
                <input className="form-control" value={form.description} onChange={f('description')} /></div>
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Selling Price (₹) *</label>
                  <input className="form-control" type="number" min="0" step="0.01" value={form.selling_price} onChange={f('selling_price')} /></div>
                <div className="form-group"><label className="form-label">Unit</label>
                  <select className="form-control" value={form.unit} onChange={f('unit')}>
                    <option>piece</option><option>dozen</option><option>kg</option><option>packet</option>
                  </select></div>
              </div>
              <div className="form-group"><label className="form-label">Target Profit Margin (%)</label>
                <input className="form-control" type="number" min="0" max="100" value={form.target_margin} onChange={f('target_margin')} /></div>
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
