import { NavLink, Outlet } from "react-router-dom";
import "../../styles/admin.css";

const links = [
  ["dashboard", "Dashboard"],
  ["events", "Events"],
  ["qr", "QR codes"],
  ["participants", "Participants"],
  ["gallery", "Gallery"],
];

export default function AdminLayout() {
  return (
    <div className="admin-shell">
      <aside className="admin-sidebar" aria-label="Admin navigation">
        <div className="admin-brand">
          <span className="brand-mark" aria-hidden="true">S</span>
          <div>
            <strong>Snapora</strong>
            <span>Admin event prototype</span>
          </div>
        </div>
        <nav>
          {links.map(([section, label]) => (
            <NavLink key={section} to={`/admin/${section}`}>{label}</NavLink>
          ))}
        </nav>
        <p className="prototype-note">Demo data only</p>
      </aside>
      <main className="admin-main" id="admin-content">
        <Outlet />
      </main>
    </div>
  );
}
