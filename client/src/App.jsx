import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { useAuth, R } from './auth.jsx';
import { CatalogProvider } from './ui.jsx';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Scan from './pages/Scan.jsx';
import Papers from './pages/Papers.jsx';
import MyPapers from './pages/MyPapers.jsx';
import Approvals from './pages/Approvals.jsx';
import Assignments from './pages/Assignments.jsx';
import Barcodes from './pages/Barcodes.jsx';
import { Registrations, Students, Setup } from './pages/Master.jsx';
import { Users, Audit } from './pages/Admin.jsx';

const ALL = Object.values(R);
const NAV = [
  { to: '/', label: 'Dashboard', roles: ALL, el: <Dashboard /> },
  { to: '/scan', label: 'Scan', roles: [R.OP, R.EA, R.EX, R.CT, R.AU, R.SA], el: <Scan /> },
  { to: '/my-papers', label: 'My papers', roles: [R.EX], el: <MyPapers /> },
  { to: '/papers', label: 'Papers', roles: [R.SA, R.EA, R.OP, R.CT, R.AU], el: <Papers /> },
  { to: '/approvals', label: 'Approvals', roles: [R.CT, R.AU, R.SA, R.EA], el: <Approvals /> },
  { to: '/assignments', label: 'Assignments', roles: [R.SA, R.EA], el: <Assignments /> },
  { to: '/barcodes', label: 'Barcodes', roles: [R.SA, R.EA], el: <Barcodes /> },
  { to: '/registrations', label: 'Registrations', roles: [R.SA, R.EA], el: <Registrations /> },
  { to: '/students', label: 'Students', roles: [R.SA, R.EA, R.AU], el: <Students /> },
  { to: '/setup', label: 'Exams and subjects', roles: [R.SA, R.EA], el: <Setup /> },
  { to: '/users', label: 'Users', roles: [R.SA], el: <Users /> },
  { to: '/audit', label: 'Audit log', roles: [R.SA, R.CT, R.AU], el: <Audit /> },
];

export default function App() {
  const { user, logout, has } = useAuth();
  if (user === undefined) return <p className="empty">Loading…</p>;
  if (!user) return <Routes><Route path="*" element={<Login />} /></Routes>;
  const items = NAV.filter((n) => has(...n.roles));
  return (
    <CatalogProvider>
      <div className="shell">
        <nav className="rail" aria-label="Main">
          <div className="brand">Exam Paper Desk<small>Answer booklet tracking</small></div>
          {items.map((n) => <NavLink key={n.to} to={n.to} end={n.to === '/'}>{n.label}</NavLink>)}
          <div className="who">{user.name}<br /><span>{user.roles.map((r) => r.toLowerCase().replace('_', ' ')).join(', ')}</span>
            <button onClick={logout}>Sign out</button></div>
        </nav>
        <main>
          <Routes>
            {items.map((n) => <Route key={n.to} path={n.to} element={n.el} />)}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </main>
      </div>
    </CatalogProvider>
  );
}
