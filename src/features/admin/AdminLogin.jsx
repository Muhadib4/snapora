import { useState } from "react";
import { Link } from "react-router-dom";
import { useAdminAuth } from "../../app/providers/AdminAuthProvider";

export default function AdminLogin() {
  const { login, loading } = useAdminAuth();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");

  const submit = async (event) => {
    event.preventDefault();
    setError("");
    try {
      await login(username, password);
    } catch (loginError) {
      setError(loginError.message);
    }
  };

  return (
    <div className="admin-login">
      <header className="admin-login-header">
        <nav aria-label="Public site">
          <Link className="brand" to="/" aria-label="Snapora home">
            <span className="brand-mark" aria-hidden="true">S</span>
            <span>snapora</span>
          </Link>
        </nav>
        <span>Event administration</span>
      </header>
      <main className="admin-login-main">
        <form className="admin-login-form" onSubmit={submit}>
          <p className="section-index">Private workspace</p>
          <h1>Admin sign in</h1>
          <p>Use the shared administrator credentials configured on the event server.</p>
          <label>
            Username
            <input autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} required />
          </label>
          <label>
            Password
            <input type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
          </label>
          {error && <p className="admin-error" role="alert">{error}</p>}
          <button className="button button-primary" type="submit" disabled={loading}>
            {loading ? "Signing in..." : "Sign in"}
          </button>
        </form>
      </main>
      <footer className="admin-login-footer">Admin access is served by the organizer's event server.</footer>
    </div>
  );
}
