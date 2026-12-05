import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../auth';

const ROLE_HINT = {
  admin: 'Full control: create shipments, manage users & devices, acknowledge alerts.',
  transporter: 'You see shipments assigned to you and can update their status.',
  retailer: 'You see shipments being delivered to you (read-only tracking).'
};

export default function Layout() {
  const { user, logout } = useAuth();
  const links = [
    { to: '/', label: 'Overview', ico: '📊', end: true, tip: 'Your control room: live condition of every truck, key numbers, and the sensor guide.' },
    { to: '/shipments', label: 'Shipments', ico: '📦', tip: 'All consignments. Admins create new shipments here and assign the transporter & retailer.' },
    { to: '/fleet', label: 'Live Fleet', ico: '🚚', tip: 'A live map — watch each truck move along its route in real time.' },
    { to: '/alerts', label: 'Alerts', ico: '🔔', tip: 'Every warning with a recommended fix. Acknowledge them once handled.' },
    { to: '/analytics', label: 'Analytics', ico: '📈', tip: 'Trends & history: temperature charts, risk score over time, which fruit travels best.' },
    { to: '/security', label: 'Crate Security', ico: '🔐', tip: 'Tamper log: every crate open/close with time and shipment — proof for your clients.' },
    ...(user?.role === 'admin' ? [{ to: '/users', label: 'Users', ico: '👥', tip: 'Admin only: add staff and client accounts, set roles, disable or remove them.' }] : [])
  ];
  const initials = (user?.name || '?').split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="logo">
          <img src="/logo.png" alt="FreshShield logo" />
          <div>Fresh<span>Shield</span></div>
        </div>
        {links.map((l) => (
          <NavLink key={l.to} to={l.to} end={l.end} className={({ isActive }) => `nav-link tip right${isActive ? ' active' : ''}`} data-tip={l.tip}>
            <span className="ico">{l.ico}</span>{l.label}
          </NavLink>
        ))}
        <div className="spacer" />
        <div className="userbox">
          <div className="row" style={{ gap: 10, flexWrap: 'nowrap' }}>
            <span className="avatar">{initials}</span>
            <div>
              <div style={{ fontWeight: 700 }}>{user?.name}</div>
              <div className="role">{user?.role}</div>
            </div>
          </div>
          <div className="muted" style={{ fontSize: '.72rem', marginTop: 8, lineHeight: 1.5 }}>
            {ROLE_HINT[user?.role]}
          </div>
          <button className="btn secondary small mt" onClick={logout}>Sign out</button>
        </div>
      </aside>
      <main className="main"><Outlet /></main>
    </div>
  );
}
