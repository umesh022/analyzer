import { NavLink }  from 'react-router-dom';
import {
  MdDashboard, MdBakeryDining, MdInventory2, MdFactory,
  MdPointOfSale, MdAssignmentReturn, MdWarehouse, MdAccountBalance,
  MdBarChart, MdSummarize, MdCalendarMonth, MdAttachMoney,
  MdSettings, MdPeople,
} from 'react-icons/md';

const NAV = [
  { to: '/',            icon: MdDashboard,        label: 'Dashboard' },
  { to: '/products',    icon: MdBakeryDining,     label: 'Products' },
  { to: '/ingredients', icon: MdInventory2,       label: 'Ingredients' },
  { to: '/production',  icon: MdFactory,          label: 'Production' },
  { to: '/sales',       icon: MdPointOfSale,      label: 'Sales' },
  { to: '/returns',     icon: MdAssignmentReturn, label: 'Returns' },
  { to: '/inventory',   icon: MdWarehouse,        label: 'Inventory' },
  { to: '/expenses',    icon: MdAccountBalance,   label: 'Expenses' },
  { to: '/profit-loss', icon: MdBarChart,         label: 'Profit & Loss' },
  { to: '/reports',     icon: MdSummarize,        label: 'Reports' },
  { to: '/seasonal',    icon: MdCalendarMonth,    label: 'Seasonal' },
  { to: '/price',       icon: MdAttachMoney,      label: 'Price Analysis' },
  { to: '/settings',    icon: MdSettings,         label: 'Settings' },
];

export default function Sidebar({ collapsed }) {
  return (
    <aside className={`sidebar ${collapsed ? 'collapsed' : ''}`}>
      {/* Brand */}
      <div className="sidebar-brand">
        <span className="sidebar-brand-icon">🍞</span>
        {!collapsed && <span className="sidebar-brand-text">Bakery<br/><small>Factory</small></span>}
      </div>

      {/* Nav */}
      <nav className="sidebar-nav">
        {NAV.map(({ to, icon: Icon, label }) => (
          <NavLink
            key={to}
            to={to}
            end={to === '/'}
            className={({ isActive }) => `sidebar-link ${isActive ? 'active' : ''}`}
            title={collapsed ? label : undefined}
          >
            <Icon className="sidebar-icon" />
            {!collapsed && <span className="sidebar-label">{label}</span>}
          </NavLink>
        ))}
      </nav>

      {/* Footer */}
      {!collapsed && (
        <div className="sidebar-footer">
          <span style={{ fontSize: '.7rem', opacity: .5 }}>Bakery Factory v1.0</span>
        </div>
      )}
    </aside>
  );
}
