import { useCallback, useEffect, useState } from "react";
import { useAdminApi } from "../../../app/providers/AdminAuthProvider";
import AdminPageHeader from "./AdminPageHeader";

export default function AdminParticipants() {
  const api = useAdminApi();
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState("");
  const [participants, setParticipants] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadData = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const [eventResult, participantResult] = await Promise.all([
        api("/api/admin/events"),
        api(`/api/admin/participants${eventId ? `?eventId=${encodeURIComponent(eventId)}` : ""}`),
      ]);
      setEvents(eventResult.events);
      setParticipants(participantResult.participants);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [api, eventId]);

  useEffect(() => { loadData(); }, [loadData]);

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <AdminPageHeader title="Participants" description="Anonymous browser sessions that have uploaded media to an event." />
      {error && <p className="admin-error" role="alert">{error}</p>}
      <div className="panel-toolbar">
        <h2>Uploaded sessions</h2>
        <label className="admin-filter">
          Filter by event
          <select value={eventId} onChange={(event) => setEventId(event.target.value)}>
            <option value="">All events</option>
            {events.map((event) => <option key={event.id} value={event.id}>{event.name}</option>)}
          </select>
        </label>
      </div>
      {loading ? <p className="admin-state" role="status">Loading participant sessions...</p>
        : participants.length === 0 ? (
          <p className="admin-state">No participant sessions have uploaded media{eventId ? " for this event" : ""}. Session IDs are anonymous and do not identify a person.</p>
        ) : (
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead><tr><th scope="col">Anonymous session ID</th><th scope="col">Event</th><th scope="col">Photos</th><th scope="col">Videos</th><th scope="col">Upload status</th><th scope="col">Last upload</th></tr></thead>
              <tbody>
                {participants.map((participant) => (
                  <tr key={`${participant.eventId}:${participant.participantId}`}>
                    <th scope="row"><code>{participant.participantId}</code></th>
                    <td data-label="Event">{participant.eventName}</td>
                    <td data-label="Photos">{participant.photos}</td>
                    <td data-label="Videos">{participant.videos}</td>
                    <td data-label="Upload status"><span className="status status-open">Received</span></td>
                    <td data-label="Last upload"><time dateTime={participant.lastUploadAt}>{new Date(participant.lastUploadAt).toLocaleString()}</time></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
    </section>
  );
}
