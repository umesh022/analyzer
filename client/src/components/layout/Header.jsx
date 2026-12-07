import { MdMenu, MdLightMode, MdDarkMode, MdNotifications, MdLogout, MdPerson } from 'react-icons/md';
import { useAuth }  from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { useNavigate } from 'react-router-dom';

export default function Header({ onToggle }) {
  const { user, logout } = useAuth();
  const { theme, toggle } = useTheme();
  const navigate = useNavigate();

  const handleLogout = () => { logout(); navigate('/login'); };

  return (
    <header className="header">
      <div className="header-left">
        <button className="btn btn-ghost btn-sm header-toggle" onClick={onToggle}>
          <MdMenu size={20} />
        </button>
        <span className="header-title">Bakery Factory Management</span>
      </div>
      <div className="header-right">
        <button className="btn btn-ghost btn-sm" onClick={toggle} title="Toggle theme">
          {theme === 'light' ? <MdDarkMode size={18} /> : <MdLightMode size={18} />}
        </button>
        <button className="btn btn-ghost btn-sm header-user">
          <MdPerson size={18} />
          {user?.name}
          <span className={`role-badge ${user?.role}`}>{user?.role}</span>
        </button>
        <button className="btn btn-ghost btn-sm" onClick={handleLogout} title="Logout">
          <MdLogout size={18} />
        </button>
      </div>
    </header>
  );
}
