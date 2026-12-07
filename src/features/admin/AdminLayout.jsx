import { NavLink, Outlet, useNavigate } from "react-router-dom";
import { ADMIN_PATH, adminPath } from "../../app/adminRoute";
import { useAdminAuth } from "../../app/providers/AdminAuthProvider";
import AdminLogin from "./AdminLogin";
import "../../styles/admin.css";

const links = [
  ["dashboard", "Dashboard"],
  ["events", "Events"],
  ["qr", "QR codes"],
  ["gallery", "Gallery"],
  ["participants", "Participants"],
  ["settings", "Settings"],
];

export default function AdminLayout() {
  const { authenticated, logout } = useAdminAuth();
  const navigate = useNavigate();

  if (!authenticated) return <AdminLogin />;

  const handleLogout = async () => {
    try {
      await logout();
      navigate(ADMIN_PATH, { replace: true });
    } catch {
      navigate(ADMIN_PATH, { replace: true });
    }
  };

  return (
    <div className="admin-shell">
      <header className="admin-sidebar">
        <div className="admin-brand">
          <span className="brand-mark" aria-hidden="true">S</span>
          <div>
            <strong>Snapora</strong>
            <span>Event administration</span>
          </div>
        </div>
        <nav aria-label="Admin navigation">
          {links.map(([section, label]) => (
            <NavLink key={section} to={adminPath(section)}>{label}</NavLink>
          ))}
        </nav>
        <button className="admin-logout" type="button" onClick={handleLogout}>Sign out</button>
      </header>
      <div className="admin-workspace">
        <main className="admin-main" id="admin-content">
          <Outlet />
        </main>
        <footer className="admin-footer">Events and media are stored on the organizer's server.</footer>
      </div>
    </div>
  );
}
