import { Routes, Route, Navigate } from 'react-router-dom';
import { useAuth } from './context/AuthContext';
import Layout      from './components/layout/Layout';
import LoginPage   from './pages/LoginPage';
import Dashboard   from './pages/Dashboard';
import Products    from './pages/Products';
import Ingredients from './pages/Ingredients';
import Production  from './pages/Production';
import Sales       from './pages/Sales';
import Returns     from './pages/Returns';
import Inventory   from './pages/Inventory';
import Expenses    from './pages/Expenses';
import ProfitLoss  from './pages/ProfitLoss';
import Reports     from './pages/Reports';
import Seasonal    from './pages/Seasonal';
import PricePanel  from './pages/PricePanel';
import Settings    from './pages/Settings';

const Guard = ({ children }) => {
  const { user } = useAuth();
  return user ? children : <Navigate to="/login" replace />;
};

export default function App() {
  const { user } = useAuth();

  return (
    <Routes>
      <Route path="/login" element={user ? <Navigate to="/" /> : <LoginPage />} />
      <Route path="/" element={<Guard><Layout /></Guard>}>
        <Route index element={<Dashboard />} />
        <Route path="products"    element={<Products />} />
        <Route path="ingredients" element={<Ingredients />} />
        <Route path="production"  element={<Production />} />
        <Route path="sales"       element={<Sales />} />
        <Route path="returns"     element={<Returns />} />
        <Route path="inventory"   element={<Inventory />} />
        <Route path="expenses"    element={<Expenses />} />
        <Route path="profit-loss" element={<ProfitLoss />} />
        <Route path="reports"     element={<Reports />} />
        <Route path="seasonal"    element={<Seasonal />} />
        <Route path="price"       element={<PricePanel />} />
        <Route path="settings"    element={<Settings />} />
      </Route>
    </Routes>
  );
}
