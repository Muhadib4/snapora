import { useState } from "react";
import { useAdminAuth, useAdminApi } from "../../../app/providers/AdminAuthProvider";
import { getApiBaseUrl } from "../../../services/api";
import AdminPageHeader from "./AdminPageHeader";

export default function AdminSettings() {
  const api = useAdminApi();
  const { expiresAt } = useAdminAuth();
  const [status, setStatus] = useState("not-checked");
  const [error, setError] = useState("");

  const checkServer = async () => {
    setStatus("checking");
    setError("");
    try {
      await api("/api/health");
      setStatus("connected");
    } catch (requestError) {
      setStatus("unavailable");
      setError(requestError.message);
    }
  };

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <AdminPageHeader title="Settings" description="Connection and administrator session details for this browser." />
      <section className="settings-panel" aria-labelledby="server-heading">
        <h2 id="server-heading">Organizer server</h2>
        <dl>
          <div><dt>API endpoint</dt><dd>{getApiBaseUrl() || "Not configured"}</dd></div>
          <div><dt>Connection</dt><dd>{status === "connected" ? "Available" : status === "checking" ? "Checking..." : status === "unavailable" ? "Unavailable" : "Not checked"}</dd></div>
          <div><dt>Admin session expires</dt><dd>{expiresAt ? new Date(expiresAt).toLocaleString() : "Unavailable"}</dd></div>
        </dl>
        {error && <p className="admin-error" role="alert">{error}</p>}
        <button className="button button-secondary" type="button" onClick={checkServer} disabled={status === "checking"}>Check server connection</button>
      </section>
      <section className="settings-panel" aria-labelledby="privacy-heading">
        <h2 id="privacy-heading">Data and access</h2>
        <p>Events and media are stored on the organizer laptop. Admin access uses one shared credential configured in the backend environment.</p>
        <p>Administrator access tokens stay in this browser session's memory. Refreshing the page signs you out.</p>
        <p>Participant IDs are anonymous browser-session identifiers, not personal identities.</p>
      </section>
    </section>
  );
}
