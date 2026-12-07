import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { adminPath } from "../../../app/adminRoute";
import { useAdminApi } from "../../../app/providers/AdminAuthProvider";
import AdminPageHeader from "./AdminPageHeader";

const EMPTY_FORM = { name: "", date: "" };

export default function AdminEvents() {
  const api = useAdminApi();
  const [events, setEvents] = useState([]);
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState(EMPTY_FORM);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const refresh = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const result = await api("/api/admin/events");
      setEvents(result.events);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => { refresh(); }, [refresh]);

  const startCreate = () => {
    setEditing("new");
    setForm(EMPTY_FORM);
    setError("");
    setNotice("");
  };

  const startEdit = (event) => {
    setEditing(event);
    setForm({ name: event.name, date: event.date });
    setError("");
    setNotice("");
  };

  const saveEvent = async (submitEvent) => {
    submitEvent.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (editing === "new") {
        await api("/api/admin/events", { method: "POST", body: form });
        setNotice("Event created. It is closed until you open it.");
      } else {
        await api(`/api/admin/events/${editing.id}`, { method: "PUT", body: form });
        setNotice("Event details saved.");
      }
      setEditing(null);
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSaving(false);
    }
  };

  const changeStatus = async (event) => {
    const status = event.status === "open" ? "closed" : "open";
    setError("");
    setNotice("");
    try {
      await api(`/api/admin/events/${event.id}/status`, { method: "PATCH", body: { status } });
      setNotice(status === "open"
        ? "Event opened. Participants with its QR code can capture and upload media."
        : "Event closed. The server will reject new media uploads.");
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  const deleteEvent = async (event) => {
    if (!window.confirm(`Delete “${event.name}” and all media stored for it? This cannot be undone.`)) return;
    setError("");
    setNotice("");
    try {
      await api(`/api/admin/events/${event.id}`, { method: "DELETE" });
      setNotice("Event and its server media were deleted.");
      await refresh();
    } catch (requestError) {
      setError(requestError.message);
    }
  };

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <AdminPageHeader title="Events" description="Create an event, then open it when participants are ready." />
      <div className="panel-toolbar">
        <h2>Event list</h2>
        <button className="button button-primary" type="button" onClick={startCreate}>Create event</button>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {loading ? <p className="admin-state" role="status">Loading events...</p>
        : events.length === 0 ? (
          <div className="admin-state">
            <p>No events have been created yet. Create one to generate a unique event ID and QR destination.</p>
            <button className="button button-primary" type="button" onClick={startCreate}>Create first event</button>
          </div>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr><th scope="col">Event</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Limits per session</th><th scope="col">Actions</th></tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <th scope="row">
                      <strong>{event.name}</strong>
                      <code>{event.id}</code>
                    </th>
                    <td data-label="Date"><time dateTime={event.date}>{event.date}</time></td>
                    <td data-label="Status"><span className={`status status-${event.status}`}>{event.status === "open" ? "Open" : "Closed"}</span></td>
                    <td data-label="Limits per session">{event.photoLimit} photos, {event.videoLimit} videos</td>
                    <td data-label="Actions">
                      <div className="row-actions">
                        <button type="button" onClick={() => startEdit(event)}>Edit</button>
                        <button type="button" onClick={() => changeStatus(event)}>{event.status === "open" ? "Close" : "Open"}</button>
                        <Link to={`${adminPath("qr")}?event=${encodeURIComponent(event.id)}`}>QR code</Link>
                        <button className="danger-action" type="button" onClick={() => deleteEvent(event)}>Delete</button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      {editing && (
        <form className="event-form" onSubmit={saveEvent}>
          <h2>{editing === "new" ? "Create event" : `Edit ${editing.name}`}</h2>
          <label>
            Event name
            <input maxLength="120" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} required />
          </label>
          <label>
            Event date
            <input type="date" value={form.date} onChange={(event) => setForm({ ...form, date: event.target.value })} required />
          </label>
          <p>Each anonymous session can save up to 10 photos and 3 videos. New events start closed.</p>
          <div className="form-actions">
            <button className="button button-primary" type="submit" disabled={saving}>{saving ? "Saving..." : "Save event"}</button>
            <button className="button button-secondary" type="button" onClick={() => setEditing(null)}>Cancel</button>
          </div>
        </form>
      )}
    </section>
  );
}
