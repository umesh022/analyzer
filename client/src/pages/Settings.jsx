import { useState, useEffect } from 'react';
import { MdSave, MdPerson, MdLock } from 'react-icons/md';
import api     from '../utils/api';
import { useAuth }  from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import toast   from 'react-hot-toast';

export default function Settings() {
  const { user }         = useAuth();
  const { theme, toggle } = useTheme();
  const [pwForm, setPwForm] = useState({ current:'', newPassword:'', confirm:'' });
  const [seasonal, setSeasonal] = useState([]);
  const [selYear, setSelYear]   = useState(new Date().getFullYear());
  const [saving,  setSaving]    = useState(false);

  useEffect(() => {
    api.get(`/seasonal/config/${selYear}`)
      .then(r => setSeasonal(r.data))
      .catch(() => {});
  }, [selYear]);

  const savePassword = async () => {
    if (pwForm.newPassword !== pwForm.confirm)
      return toast.error('Passwords do not match');
    try {
      await api.put('/auth/password', { current: pwForm.current, newPassword: pwForm.newPassword });
      toast.success('Password updated');
      setPwForm({ current:'', newPassword:'', confirm:'' });
    } catch(e) { toast.error(e.response?.data?.error || 'Error'); }
  };

  const toggleMonth = (month) => {
    setSeasonal(prev => prev.map(m => m.month === month ? { ...m, is_active: !m.is_active } : m));
  };

  const saveSeasonal = async () => {
    setSaving(true);
    try {
      await api.put('/seasonal/config', { year: selYear, months: seasonal });
      toast.success('Seasonal config saved');
    } catch { toast.error('Failed'); }
    finally { setSaving(false); }
  };

  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

  return (
    <div>
      <div className="page-header">
        <h1 className="page-title">⚙️ Settings</h1>
      </div>

      <div style={{ display:'grid', gridTemplateColumns:'repeat(auto-fill,minmax(360px,1fr))', gap:20 }}>

        {/* Profile */}
        <div className="card">
          <div className="card-header"><span className="card-title"><MdPerson size={16}/> Profile</span></div>
          <div style={{ marginBottom:12 }}>
            <div style={{ fontSize:'1.1rem', fontWeight:700 }}>{user?.name}</div>
            <div style={{ color:'var(--text-muted)', fontSize:'.85rem' }}>{user?.email}</div>
            <span className={`badge ${user?.role==='owner'?'badge-yellow':'badge-blue'}`} style={{ marginTop:6 }}>{user?.role}</span>
          </div>
        </div>

        {/* Theme */}
        <div className="card">
          <div className="card-header"><span className="card-title">🎨 Appearance</span></div>
          <div style={{ display:'flex', alignItems:'center', justifyContent:'space-between' }}>
            <span>Dark Mode</span>
            <button
              className={`btn ${theme==='dark' ? 'btn-primary' : 'btn-ghost'}`}
              onClick={toggle}
              style={{ minWidth:80 }}
            >
              {theme==='dark' ? '🌙 On' : '☀️ Off'}
            </button>
          </div>
          <div style={{ marginTop:12, color:'var(--text-muted)', fontSize:'.78rem' }}>
            Current theme: <strong>{theme}</strong>
          </div>
        </div>

        {/* Change Password */}
        <div className="card">
          <div className="card-header"><span className="card-title"><MdLock size={16}/> Change Password</span></div>
          <div className="form-group"><label className="form-label">Current Password</label>
            <input className="form-control" type="password" value={pwForm.current} onChange={e=>setPwForm({...pwForm,current:e.target.value})} /></div>
          <div className="form-group"><label className="form-label">New Password</label>
            <input className="form-control" type="password" value={pwForm.newPassword} onChange={e=>setPwForm({...pwForm,newPassword:e.target.value})} /></div>
          <div className="form-group"><label className="form-label">Confirm New Password</label>
            <input className="form-control" type="password" value={pwForm.confirm} onChange={e=>setPwForm({...pwForm,confirm:e.target.value})} /></div>
          <button className="btn btn-primary" style={{width:'100%'}} onClick={savePassword}><MdSave size={16}/> Update Password</button>
        </div>

        {/* Seasonal Config */}
        <div className="card" style={{ gridColumn:'span 1' }}>
          <div className="card-header">
            <span className="card-title">📅 Production Season Config</span>
            <select className="form-control" style={{width:'auto'}} value={selYear} onChange={e=>setSelYear(e.target.value)}>
              {[new Date().getFullYear(), new Date().getFullYear()-1].map(y=><option key={y}>{y}</option>)}
            </select>
          </div>
          <p style={{ fontSize:'.78rem', color:'var(--text-muted)', marginBottom:12 }}>
            Select which months are active production months. Labour cost is distributed only across active months.
          </p>
          <div style={{ display:'grid', gridTemplateColumns:'repeat(4,1fr)', gap:8, marginBottom:16 }}>
            {seasonal.map(m => (
              <button
                key={m.month}
                onClick={() => toggleMonth(m.month)}
                style={{
                  padding:'8px 4px', borderRadius:8, border:'1px solid',
                  borderColor: m.is_active ? 'var(--accent-blue)' : 'var(--border)',
                  background:  m.is_active ? 'rgba(59,130,246,.1)' : 'transparent',
                  color:       m.is_active ? 'var(--accent-blue)' : 'var(--text-muted)',
                  fontWeight:  m.is_active ? 700 : 400, cursor:'pointer',
                  fontSize:'.8rem', textAlign:'center',
                }}
              >
                {MONTHS[m.month-1]}
                <div style={{ fontSize:'.65rem', marginTop:2 }}>{m.is_active ? '✅ Active' : '—'}</div>
              </button>
            ))}
          </div>
          <button className="btn btn-primary" style={{width:'100%'}} onClick={saveSeasonal} disabled={saving}>
            {saving ? 'Saving…' : '💾 Save Seasonal Config'}
          </button>
          <div style={{ marginTop:10, fontSize:'.75rem', color:'var(--text-muted)' }}>
            Active months: {seasonal.filter(m=>m.is_active).length} / 12
          </div>
        </div>

        {/* Labour Rate Info */}
        <div className="card">
          <div className="card-header"><span className="card-title">👷 Labour Rate</span></div>
          <div style={{ fontSize:'2rem', fontWeight:700, color:'var(--accent-yellow)' }}>₹7,000/day</div>
          <div style={{ color:'var(--text-muted)', fontSize:'.85rem', marginTop:6 }}>
            Monthly (approx): ₹2,10,000<br/>
            Annual: ₹25,55,000<br/>
          </div>
          <div className="alert alert-info" style={{ marginTop:12 }}>
            To change the labour rate, update the <code>labour_config</code> table in the database.
          </div>
        </div>
      </div>
    </div>
  );
}
