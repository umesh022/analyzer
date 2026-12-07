import { useEffect, useState } from 'react';
import { MdAdd, MdDelete, MdInfo } from 'react-icons/md';
import api     from '../utils/api';
import { fmt } from '../utils/format';
import toast   from 'react-hot-toast';

const empty = { product_id:'', production_date: new Date().toISOString().split('T')[0], quantity_produced:'', notes:'' };

export default function Production() {
  const [rows,     setRows]     = useState([]);
  const [products, setProducts] = useState([]);
  const [open,     setOpen]     = useState(false);
  const [detail,   setDetail]   = useState(null);
  const [form,     setForm]     = useState(empty);
  const [loading,  setLoading]  = useState(true);
  const [saving,   setSaving]   = useState(false);
  const [filters,  setFilters]  = useState({ from:'', to:'', product_id:'' });

  const load = async () => {
    const p = new URLSearchParams(Object.fromEntries(Object.entries(filters).filter(([,v])=>v))).toString();
    const [r, pr] = await Promise.all([api.get(`/production?${p}`), api.get('/products')]);
    setRows(r.data); setProducts(pr.data); setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    setSaving(true);
    try {
      await api.post('/production', form);
      toast.success('Production batch recorded');
      setOpen(false); setForm(empty); load();
    } catch(e) { toast.error(e.response?.data?.error || 'Error'); }
    finally { setSaving(false); }
  };

  const remove = async (id) => {
    if (!confirm('Delete batch and restore stock?')) return;
    await api.delete(`/production/${id}`);
    toast.success('Batch deleted, stock restored'); load();
  };

  const loadDetail = async (id) => {
    const r = await api.get(`/production/${id}`);
    setDetail(r.data);
  };

  const f = k => e => setForm({ ...form, [k]: e.target.value });

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">🏭 Production Management</h1>
        <button className="btn btn-primary" onClick={() => { setForm(empty); setOpen(true); }}><MdAdd size={18}/> New Batch</button>
      </div>

      {/* Filters */}
      <div className="card" style={{ marginBottom:16 }}>
        <div style={{ display:'flex', gap:12, flexWrap:'wrap', alignItems:'flex-end' }}>
          <div className="form-group" style={{ marginBottom:0, flex:'1 1 130px' }}>
            <label className="form-label">From</label>
            <input className="form-control" type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})} /></div>
          <div className="form-group" style={{ marginBottom:0, flex:'1 1 130px' }}>
            <label className="form-label">To</label>
            <input className="form-control" type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})} /></div>
          <div className="form-group" style={{ marginBottom:0, flex:'1 1 160px' }}>
            <label className="form-label">Product</label>
            <select className="form-control" value={filters.product_id} onChange={e=>setFilters({...filters,product_id:e.target.value})}>
              <option value="">All</option>
              {products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
            </select></div>
          <button className="btn btn-ghost" onClick={load}>Filter</button>
        </div>
      </div>

      <div className="card">
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Date</th><th>Product</th><th>Qty Produced</th><th>Ingredient Cost</th><th>Labour Cost</th><th>Total Cost</th><th>Cost/Unit</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.length===0 && <tr><td colSpan={8} style={{textAlign:'center',color:'var(--text-muted)',padding:30}}>No production batches found</td></tr>}
              {rows.map(r=>(
                <tr key={r.id}>
                  <td>{fmt.date(r.production_date)}</td>
                  <td><strong>{r.product_name}</strong></td>
                  <td>{fmt.number(r.quantity_produced)}</td>
                  <td>{fmt.currency(r.ingredient_cost)}</td>
                  <td>{fmt.currency(r.labour_cost)}</td>
                  <td style={{fontWeight:600}}>{fmt.currency(r.total_cost)}</td>
                  <td><span className="badge badge-blue">{fmt.currency(r.cost_per_unit)}</span></td>
                  <td style={{display:'flex',gap:6}}>
                    <button className="btn btn-ghost btn-sm" onClick={()=>loadDetail(r.id)} title="Details"><MdInfo size={14}/></button>
                    <button className="btn btn-danger btn-sm" onClick={()=>remove(r.id)}><MdDelete size={14}/></button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* New Batch Modal */}
      {open && (
        <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&setOpen(false)}>
          <div className="modal-box">
            <div className="modal-header">New Production Batch <button className="btn btn-ghost btn-sm" onClick={()=>setOpen(false)}>✕</button></div>
            <div className="modal-body">
              <div className="alert alert-info" style={{marginBottom:14}}>
                📌 Costs are calculated automatically from the product recipe. Ensure ingredients are stocked.
              </div>
              <div className="form-group"><label className="form-label">Product *</label>
                <select className="form-control" value={form.product_id} onChange={f('product_id')}>
                  <option value="">Select product…</option>
                  {products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                </select></div>
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Date *</label>
                  <input className="form-control" type="date" value={form.production_date} onChange={f('production_date')} /></div>
                <div className="form-group"><label className="form-label">Qty Produced *</label>
                  <input className="form-control" type="number" min="1" step="0.01" value={form.quantity_produced} onChange={f('quantity_produced')} placeholder="0" /></div>
              </div>
              <div className="form-group"><label className="form-label">Notes</label>
                <input className="form-control" value={form.notes} onChange={f('notes')} /></div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={()=>setOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={save} disabled={saving}>{saving?'Saving…':'💾 Record Batch'}</button>
            </div>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {detail && (
        <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&setDetail(null)}>
          <div className="modal-box">
            <div className="modal-header">Batch Details — {detail.product_name} <button className="btn btn-ghost btn-sm" onClick={()=>setDetail(null)}>✕</button></div>
            <div className="modal-body">
              <div className="form-grid-2" style={{marginBottom:16}}>
                <div><span style={{color:'var(--text-muted)',fontSize:'.78rem'}}>Date</span><div style={{fontWeight:600}}>{fmt.date(detail.production_date)}</div></div>
                <div><span style={{color:'var(--text-muted)',fontSize:'.78rem'}}>Qty Produced</span><div style={{fontWeight:600}}>{fmt.number(detail.quantity_produced)}</div></div>
                <div><span style={{color:'var(--text-muted)',fontSize:'.78rem'}}>Total Cost</span><div style={{fontWeight:600}}>{fmt.currency(detail.total_cost)}</div></div>
                <div><span style={{color:'var(--text-muted)',fontSize:'.78rem'}}>Cost per Unit</span><div style={{fontWeight:600,color:'var(--accent-blue)'}}>{fmt.currency(detail.cost_per_unit)}</div></div>
              </div>
              <div style={{fontWeight:600,marginBottom:8}}>Ingredient Usage</div>
              <div className="table-wrapper">
                <table>
                  <thead><tr><th>Ingredient</th><th>Used</th><th>Rate</th><th>Cost</th></tr></thead>
                  <tbody>
                    {(detail.ingredients||[]).map((i,idx)=>(
                      <tr key={idx}>
                        <td>{i.ingredient_name}</td>
                        <td>{fmt.number(i.quantity_used)} {i.unit}</td>
                        <td>{fmt.currency(i.cost_at_time)}/{i.unit}</td>
                        <td>{fmt.currency(i.quantity_used*i.cost_at_time)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
