import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import Heatwave from "../effects/Heatwave";
import { ADMIN_PATH } from "../../app/adminRoute";
import "../../styles/layout.css";

export default function Layout() {
  const { pathname } = useLocation();

  return (
    <div className="site-shell">
      <div className="site-heatwave" aria-hidden="true">
        <Heatwave
          colors={["#563A7A", "#2F7D5B", "#56B4D3", "#B9D94A", "#F7F0E3"]}
          source="right"
          spacing={2.5}
          spread={4}
          heat={0.42}
          speed={0.12}
          mouseInteraction
          clickWave
          tilt={-42}
          stretch={2}
          fill={0.18}
          haze={0.7}
          shimmer={0.8}
          grain={0.2}
          mouseStrength={1.2}
          opacity={0.13}
          fade={0.18}
        />
      </div>
      <header className="site-header">
        <NavLink className="brand" to="/" aria-label="Snapora home">
          <span className="brand-mark" aria-hidden="true">S</span>
          <span>snapora</span>
        </NavLink>
        <nav className="site-nav" aria-label="Main navigation">
          <NavLink className="nav-link" to="/" end>Home</NavLink>
          <NavLink className="nav-link" to="/#how-it-works">Event QR</NavLink>
        </nav>
        <img
          className="mace-logo"
          src="/img/Logo Mace - biru ungu - no bg.png"
          alt="MACE"
          width="112"
          height="124"
        />
      </header>
      <main className="site-main" id="main">
        <Outlet />
      </main>
      <footer className="site-footer">
        <p>Local captures stay in this browser. An event copy uploads to the organizer's private gallery when connected.</p>
        {pathname === "/" && (
          <Link className="site-footer-access" to={ADMIN_PATH} aria-label="Staff sign in">© Snapora</Link>
        )}
      </footer>
    </div>
  );
}
