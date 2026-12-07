export const fmt = {
  currency: (v) => `₹${Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
  number:   (v) => Number(v || 0).toLocaleString('en-IN'),
  percent:  (v) => `${Number(v || 0).toFixed(1)}%`,
  date:     (v) => v ? new Date(v).toLocaleDateString('en-IN', { day:'2-digit', month:'short', year:'numeric' }) : '—',
  shortDate:(v) => v ? new Date(v).toLocaleDateString('en-IN', { day:'2-digit', month:'short' }) : '—',
  profitColor: (v) => Number(v) >= 0 ? 'var(--accent-green)' : 'var(--accent-red)',
  marginBadge: (m) => {
    const n = Number(m);
    if (n < 0)  return 'badge-red';
    if (n < 10) return 'badge-yellow';
    return 'badge-green';
  },
  stockClass: (current, reorder) => {
    if (current <= 0)           return 'stock-critical';
    if (current <= reorder)     return 'stock-warning';
    if (current <= reorder * 2) return 'stock-warning';
    return 'stock-healthy';
  },
};
