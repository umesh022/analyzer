import { useEffect, useState } from 'react';
import { MdAdd, MdDelete } from 'react-icons/md';
import api     from '../utils/api';
import { fmt } from '../utils/format';
import toast   from 'react-hot-toast';

const empty = { return_date: new Date().toISOString().split('T')[0], product_id:'', quantity_returned:'', selling_price:'', reason:'', notes:'' };

export default function Returns() {
  const [rows,     setRows]     = useState([]);
  const [products, setProducts] = useState([]);
  const [open,     setOpen]     = useState(false);
  const [form,     setForm]     = useState(empty);
  const [loading,  setLoading]  = useState(true);

  const load = async () => {
    const [r, pr] = await Promise.all([api.get('/returns'), api.get('/products')]);
    setRows(r.data); setProducts(pr.data); setLoading(false);
  };
  useEffect(() => { load(); }, []);

  const save = async () => {
    try {
      await api.post('/returns', form);
      toast.success('Return recorded');
      setOpen(false); setForm(empty); load();
    } catch(e) { toast.error(e.response?.data?.error||'Error'); }
  };

  const remove = async (id) => {
    if (!confirm('Delete this return?')) return;
    await api.delete(`/returns/${id}`);
    toast.success('Deleted'); load();
  };

  const f = k => e => setForm({ ...form, [k]: e.target.value });
  const totalRefund = rows.reduce((s,r) => s + parseFloat(r.refund_amount), 0);

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg"/></div>;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">↩️ Product Returns</h1>
        <button className="btn btn-primary" onClick={() => { setForm(empty); setOpen(true); }}><MdAdd size={18}/> Record Return</button>
      </div>

      <div className="kpi-grid" style={{ marginBottom:16 }}>
        <div className="kpi-card" style={{'--kpi-color':'#ef4444'}}>
          <div className="kpi-icon">↩️</div>
          <div className="kpi-body"><div className="kpi-label">Total Returns</div><div className="kpi-value">{rows.length}</div></div>
        </div>
        <div className="kpi-card" style={{'--kpi-color':'#ef4444'}}>
          <div className="kpi-icon">₹</div>
          <div className="kpi-body"><div className="kpi-label">Total Refunds</div><div className="kpi-value">{fmt.currency(totalRefund)}</div></div>
        </div>
      </div>

      <div className="card">
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Date</th><th>Product</th><th>Qty Returned</th><th>Price</th><th>Refund Amount</th><th>Reason</th><th></th></tr></thead>
            <tbody>
              {rows.length===0 && <tr><td colSpan={7} style={{textAlign:'center',color:'var(--text-muted)',padding:30}}>No returns recorded</td></tr>}
              {rows.map(r=>(
                <tr key={r.id}>
                  <td>{fmt.date(r.return_date)}</td>
                  <td><strong>{r.product_name}</strong></td>
                  <td>{fmt.number(r.quantity_returned)}</td>
                  <td>{fmt.currency(r.selling_price)}</td>
                  <td style={{color:'var(--accent-red)',fontWeight:600}}>- {fmt.currency(r.refund_amount)}</td>
                  <td>{r.reason||'—'}</td>
                  <td><button className="btn btn-danger btn-sm" onClick={()=>remove(r.id)}><MdDelete size={14}/></button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&setOpen(false)}>
          <div className="modal-box">
            <div className="modal-header">Record Return <button className="btn btn-ghost btn-sm" onClick={()=>setOpen(false)}>✕</button></div>
            <div className="modal-body">
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Return Date *</label>
                  <input className="form-control" type="date" value={form.return_date} onChange={f('return_date')}/></div>
                <div className="form-group"><label className="form-label">Product *</label>
                  <select className="form-control" value={form.product_id} onChange={f('product_id')}>
                    <option value="">Select…</option>
                    {products.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
                  </select></div>
              </div>
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Quantity Returned *</label>
                  <input className="form-control" type="number" min="0" step="0.01" value={form.quantity_returned} onChange={f('quantity_returned')}/></div>
                <div className="form-group"><label className="form-label">Selling Price (₹) *</label>
                  <input className="form-control" type="number" min="0" step="0.01" value={form.selling_price} onChange={f('selling_price')}/></div>
              </div>
              {form.quantity_returned && form.selling_price && (
                <div className="alert alert-warning">Refund = {fmt.currency(form.quantity_returned * form.selling_price)}</div>
              )}
              <div className="form-group"><label className="form-label">Reason</label>
                <input className="form-control" value={form.reason} onChange={f('reason')} placeholder="Quality issue, expired, etc." /></div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={()=>setOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={save}>💾 Save</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
