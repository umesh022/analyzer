import { useEffect, useState } from 'react';
import { MdAdd, MdEdit, MdShoppingCart } from 'react-icons/md';
import api     from '../utils/api';
import { fmt } from '../utils/format';
import toast   from 'react-hot-toast';

const emptyIngredient = { name:'', unit:'kg', reorder_level:'' };
const emptyPurchase   = { ingredient_id:'', supplier_name:'', purchase_date: new Date().toISOString().split('T')[0], quantity:'', unit:'kg', rate_per_unit:'', invoice_no:'', notes:'' };

export default function Ingredients() {
  const [rows,    setRows]     = useState([]);
  const [tab,     setTab]      = useState('list');   // list | purchase
  const [ingOpen, setIngOpen]  = useState(false);
  const [purOpen, setPurOpen]  = useState(false);
  const [ingForm, setIngForm]  = useState(emptyIngredient);
  const [purForm, setPurForm]  = useState(emptyPurchase);
  const [editing, setEditing]  = useState(null);
  const [loading, setLoading]  = useState(true);

  const load = () => api.get('/ingredients').then(r => { setRows(r.data); setLoading(false); });
  useEffect(() => { load(); }, []);

  const saveIng = async () => {
    try {
      if (editing) await api.put(`/ingredients/${editing}`, ingForm);
      else         await api.post('/ingredients', ingForm);
      toast.success(editing ? 'Updated' : 'Ingredient added');
      setIngOpen(false); setEditing(null); setIngForm(emptyIngredient); load();
    } catch(e) { toast.error(e.response?.data?.error || 'Error'); }
  };

  const savePurchase = async () => {
    try {
      await api.post('/ingredients/purchase', purForm);
      toast.success('Purchase recorded & stock updated');
      setPurOpen(false); setPurForm(emptyPurchase); load();
    } catch(e) { toast.error(e.response?.data?.error || 'Error'); }
  };

  const openEdit = (i) => {
    setEditing(i.id);
    setIngForm({ name:i.name, unit:i.unit, reorder_level:i.reorder_level });
    setIngOpen(true);
  };

  const openPurchase = (i) => {
    setPurForm({ ...emptyPurchase, ingredient_id: i.id, unit: i.unit });
    setPurOpen(true);
  };

  const fi = k => e => setIngForm({ ...ingForm, [k]: e.target.value });
  const fp = k => e => setPurForm({ ...purForm, [k]: e.target.value });

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg" /></div>;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">🌾 Ingredients</h1>
        <div className="page-actions">
          <button className="btn btn-ghost" onClick={() => { setEditing(null); setIngForm(emptyIngredient); setIngOpen(true); }}><MdAdd size={18}/> Add Ingredient</button>
          <button className="btn btn-primary" onClick={() => setPurOpen(true)}><MdShoppingCart size={18}/> Record Purchase</button>
        </div>
      </div>

      <div className="card">
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Ingredient</th><th>Unit</th><th>Current Stock</th><th>Reorder Level</th><th>Avg Rate</th><th>Stock Value</th><th>Status</th><th>Actions</th></tr></thead>
            <tbody>
              {rows.map(r => {
                const cls = fmt.stockClass(r.current_stock, r.reorder_level);
                return (
                  <tr key={r.id}>
                    <td><strong>{r.name}</strong></td>
                    <td>{r.unit}</td>
                    <td>{fmt.number(r.current_stock)}</td>
                    <td>{fmt.number(r.reorder_level)}</td>
                    <td>{fmt.currency(r.avg_rate)}</td>
                    <td>{fmt.currency(r.current_stock * r.avg_rate)}</td>
                    <td>
                      <span className={`stock-indicator ${cls}`}>
                        <span className="stock-dot"/>
                        {cls==='stock-critical'?'Out of Stock':cls==='stock-warning'?'Low Stock':'Healthy'}
                      </span>
                    </td>
                    <td style={{display:'flex',gap:6}}>
                      <button className="btn btn-ghost btn-sm" onClick={() => openEdit(r)}><MdEdit size={14}/></button>
                      <button className="btn btn-primary btn-sm" onClick={() => openPurchase(r)}><MdShoppingCart size={14}/></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Ingredient Modal */}
      {ingOpen && (
        <div className="modal-overlay" onClick={e => e.target===e.currentTarget && setIngOpen(false)}>
          <div className="modal-box">
            <div className="modal-header">{editing?'Edit Ingredient':'Add Ingredient'}<button className="btn btn-ghost btn-sm" onClick={()=>setIngOpen(false)}>✕</button></div>
            <div className="modal-body">
              <div className="form-group"><label className="form-label">Name *</label>
                <input className="form-control" value={ingForm.name} onChange={fi('name')} placeholder="e.g. Flour" /></div>
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Unit *</label>
                  <select className="form-control" value={ingForm.unit} onChange={fi('unit')}>
                    <option>kg</option><option>g</option><option>litre</option><option>ml</option><option>piece</option><option>dozen</option>
                  </select></div>
                <div className="form-group"><label className="form-label">Reorder Level</label>
                  <input className="form-control" type="number" min="0" value={ingForm.reorder_level} onChange={fi('reorder_level')} placeholder="0" /></div>
              </div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={()=>setIngOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={saveIng}>💾 Save</button>
            </div>
          </div>
        </div>
      )}

      {/* Purchase Modal */}
      {purOpen && (
        <div className="modal-overlay" onClick={e => e.target===e.currentTarget && setPurOpen(false)}>
          <div className="modal-box">
            <div className="modal-header">Record Purchase<button className="btn btn-ghost btn-sm" onClick={()=>setPurOpen(false)}>✕</button></div>
            <div className="modal-body">
              <div className="form-group"><label className="form-label">Ingredient *</label>
                <select className="form-control" value={purForm.ingredient_id} onChange={fp('ingredient_id')}>
                  <option value="">Select…</option>
                  {rows.map(r=><option key={r.id} value={r.id}>{r.name} ({r.unit})</option>)}
                </select></div>
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Purchase Date *</label>
                  <input className="form-control" type="date" value={purForm.purchase_date} onChange={fp('purchase_date')} /></div>
                <div className="form-group"><label className="form-label">Supplier</label>
                  <input className="form-control" value={purForm.supplier_name} onChange={fp('supplier_name')} placeholder="Supplier name" /></div>
              </div>
              <div className="form-grid-2">
                <div className="form-group"><label className="form-label">Quantity *</label>
                  <input className="form-control" type="number" min="0" step="0.001" value={purForm.quantity} onChange={fp('quantity')} /></div>
                <div className="form-group"><label className="form-label">Rate per Unit (₹) *</label>
                  <input className="form-control" type="number" min="0" step="0.0001" value={purForm.rate_per_unit} onChange={fp('rate_per_unit')} /></div>
              </div>
              {purForm.quantity && purForm.rate_per_unit && (
                <div className="alert alert-info">
                  Total Cost = {fmt.currency(purForm.quantity * purForm.rate_per_unit)}
                </div>
              )}
              <div className="form-group"><label className="form-label">Invoice No.</label>
                <input className="form-control" value={purForm.invoice_no} onChange={fp('invoice_no')} /></div>
            </div>
            <div className="modal-footer">
              <button className="btn btn-ghost" onClick={()=>setPurOpen(false)}>Cancel</button>
              <button className="btn btn-primary" onClick={savePurchase}>💾 Save Purchase</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
