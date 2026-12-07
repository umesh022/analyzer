import { useEffect, useState } from 'react';
import { MdAdd, MdDelete, MdAutoAwesome } from 'react-icons/md';
import { PieChart, Pie, Cell, Tooltip, ResponsiveContainer, Legend } from 'recharts';
import api     from '../utils/api';
import { fmt } from '../utils/format';
import toast   from 'react-hot-toast';

const COLORS = ['#3b82f6','#22c55e','#f59e0b','#ef4444','#8b5cf6','#f97316','#06b6d4','#ec4899'];
const empty  = { expense_date: new Date().toISOString().split('T')[0], category_id:'', amount:'', description:'' };

export default function Expenses() {
  const year  = new Date().getFullYear();
  const month = new Date().getMonth() + 1;

  const [rows,    setRows]    = useState([]);
  const [cats,    setCats]    = useState([]);
  const [summary, setSummary] = useState([]);
  const [open,    setOpen]    = useState(false);
  const [form,    setForm]    = useState(empty);
  const [filters, setFilters] = useState({ from:'', to:'', category_id:'' });
  const [loading, setLoading] = useState(true);
  const [genYear, setGenYear] = useState(year);
  const [genMonth,setGenMonth]= useState(month);

  const load = async () => {
    const p = new URLSearchParams(Object.fromEntries(Object.entries(filters).filter(([,v])=>v))).toString();
    const [r, c, s] = await Promise.all([
      api.get(`/expenses?${p}`),
      api.get('/expenses/categories'),
      api.get(`/expenses/summary?year=${year}`),
    ]);
    setRows(r.data); setCats(c.data); setSummary(s.data); setLoading(false);
  };

  useEffect(() => { load(); }, []);

  const save = async () => {
    try {
      await api.post('/expenses', form);
      toast.success('Expense recorded');
      setOpen(false); setForm(empty); load();
    } catch(e) { toast.error(e.response?.data?.error||'Error'); }
  };

  const remove = async (id) => {
    if (!confirm('Delete expense?')) return;
    try { await api.delete(`/expenses/${id}`); toast.success('Deleted'); load(); }
    catch(e) { toast.error(e.response?.data?.error||'Error'); }
  };

  const generateLabour = async () => {
    if (!confirm(`Generate daily labour entries for ${genYear}-${genMonth}? This replaces existing auto-entries.`)) return;
    try {
      const r = await api.post('/expenses/labour/generate', { year: genYear, month: genMonth });
      toast.success(r.data.message);
      load();
    } catch(e) { toast.error('Generation failed'); }
  };

  const f = k => e => setForm({ ...form, [k]: e.target.value });
  const total = rows.reduce((s,r) => s + parseFloat(r.amount), 0);
  const pieData = summary.filter(s => parseFloat(s.total) > 0).map((s,i) => ({ name:s.name, value:parseFloat(s.total), fill:COLORS[i%COLORS.length] }));

  if (loading) return <div className="loading-center"><div className="spinner spinner-lg"/></div>;

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">💸 Expenses</h1>
        <div className="page-actions">
          <button className="btn btn-ghost" onClick={() => { setForm(empty); setOpen(true); }}><MdAdd size={18}/> Add Expense</button>
        </div>
      </div>

      {/* Labour auto-generate */}
      <div className="card" style={{ marginBottom:16 }}>
        <div style={{ display:'flex', alignItems:'center', gap:14, flexWrap:'wrap' }}>
          <MdAutoAwesome size={20} style={{ color:'var(--accent-yellow)' }}/>
          <span style={{ fontWeight:600 }}>Auto-Generate Daily Labour Entries</span>
          <select className="form-control" style={{width:'auto'}} value={genYear} onChange={e=>setGenYear(e.target.value)}>
            {[year,year-1].map(y=><option key={y}>{y}</option>)}
          </select>
          <select className="form-control" style={{width:'auto'}} value={genMonth} onChange={e=>setGenMonth(e.target.value)}>
            {Array.from({length:12},(_,i)=>i+1).map(m=><option key={m} value={m}>{new Date(2024,m-1).toLocaleString('en',{month:'long'})}</option>)}
          </select>
          <button className="btn btn-warning" onClick={generateLabour}>Generate Labour (₹7,000/day)</button>
          <span style={{fontSize:'.78rem',color:'var(--text-muted)'}}>Labour = ₹{(7000 * new Date(genYear,genMonth,0).getDate()).toLocaleString('en-IN')} / month</span>
        </div>
      </div>

      {/* Pie chart + filters */}
      <div style={{ display:'grid', gridTemplateColumns:'1fr 2fr', gap:16, marginBottom:16 }}>
        <div className="chart-card">
          <div className="chart-title">Expense Breakdown (FY {year})</div>
          <ResponsiveContainer width="100%" height={220}>
            <PieChart>
              <Pie data={pieData} dataKey="value" nameKey="name" cx="50%" cy="50%" outerRadius={85} innerRadius={45} paddingAngle={3}>
                {pieData.map((e,i)=><Cell key={i} fill={e.fill}/>)}
              </Pie>
              <Tooltip formatter={v=>fmt.currency(v)}/>
              <Legend wrapperStyle={{fontSize:'.75rem'}}/>
            </PieChart>
          </ResponsiveContainer>
        </div>

        <div className="card">
          <div style={{ display:'flex', gap:12, flexWrap:'wrap', alignItems:'flex-end', marginBottom:14 }}>
            <div className="form-group" style={{marginBottom:0,flex:'1 1 120px'}}>
              <label className="form-label">From</label>
              <input className="form-control" type="date" value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></div>
            <div className="form-group" style={{marginBottom:0,flex:'1 1 120px'}}>
              <label className="form-label">To</label>
              <input className="form-control" type="date" value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></div>
            <div className="form-group" style={{marginBottom:0,flex:'1 1 160px'}}>
              <label className="form-label">Category</label>
              <select className="form-control" value={filters.category_id} onChange={e=>setFilters({...filters,category_id:e.target.value})}>
                <option value="">All</option>
                {cats.map(c=><option key={c.id} value={c.id}>{c.name}</option>)}
              </select></div>
            <button className="btn btn-ghost" onClick={load}>Filter</button>
          </div>
          <div style={{ fontWeight:700, fontSize:'1.1rem', color:'var(--accent-red)' }}>Total: {fmt.currency(total)}</div>
          <div style={{ marginTop:10, display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(150px,1fr))', gap:8 }}>
            {summary.filter(s=>parseFloat(s.total)>0).map((s,i)=>(
              <div key={i} style={{ background:`${COLORS[i%COLORS.length]}15`, border:`1px solid ${COLORS[i%COLORS.length]}30`, borderRadius:8, padding:'8px 12px' }}>
                <div style={{fontSize:'.72rem',color:'var(--text-muted)'}}>{s.name}</div>
                <div style={{fontWeight:700,color:COLORS[i%COLORS.length]}}>{fmt.currency(s.total)}</div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="card">
        <div className="table-wrapper">
          <table>
            <thead><tr><th>Date</th><th>Category</th><th>Type</th><th>Amount</th><th>Description</th><th>Source</th><th></th></tr></thead>
            <tbody>
              {rows.length===0 && <tr><td colSpan={7} style={{textAlign:'center',color:'var(--text-muted)',padding:30}}>No expenses found</td></tr>}
              {rows.map(r=>(
                <tr key={r.id}>
                  <td>{fmt.date(r.expense_date)}</td>
                  <td><strong>{r.category_name}</strong></td>
                  <td><span className={`badge ${r.category_type==='fixed'?'badge-blue':'badge-purple'}`}>{r.category_type}</span></td>
                  <td style={{color:'var(--accent-red)',fontWeight:600}}>{fmt.currency(r.amount)}</td>
                  <td>{r.description||'—'}</td>
                  <td><span className={`badge ${r.is_auto?'badge-yellow':'badge-green'}`}>{r.is_auto?'Auto':'Manual'}</span></td>
                  <td>{!r.is_auto && <button className="btn btn-danger btn-sm" onClick={()=>remove(r.id)}><MdDelete size={14}/></button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {open && (
        <div className="modal-overlay" onClick={e=>e.target===e.currentTarget&&setOpen(false)}>
          <div className="modal-box">
            <div className="modal-header">Add Expense <button className="btn btn-ghost btn-sm" onClick={()=>setOpen(false)}>✕</button></div>
            <div className="modal-body">
              <div className="form-group"><label className="form-label">Date *</label>
                <input className="form-control" type="date" value={form.expense_date} onChange={f('expense_date')}/></div>
              <div className="form-group"><label className="form-label">Category *</label>
                <select className="form-control" value={form.category_id} onChange={f('category_id')}>
                  <option value="">Select…</option>
                  {cats.map(c=><option key={c.id} value={c.id}>{c.name} ({c.type})</option>)}
                </select></div>
              <div className="form-group"><label className="form-label">Amount (₹) *</label>
                <input className="form-control" type="number" min="0" step="0.01" value={form.amount} onChange={f('amount')}/></div>
              <div className="form-group"><label className="form-label">Description</label>
                <input className="form-control" value={form.description} onChange={f('description')}/></div>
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
