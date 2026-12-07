import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { adminPath } from "../../../app/adminRoute";
import { useAdminApi } from "../../../app/providers/AdminAuthProvider";
import AdminPageHeader from "./AdminPageHeader";

const EMPTY_TOTALS = { events: 0, activeEvents: 0, participants: 0, photos: 0, videos: 0 };

export default function AdminDashboard() {
  const api = useAdminApi();
  const [data, setData] = useState(null);
  const [events, setEvents] = useState([]);
  const [error, setError] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([api("/api/admin/dashboard"), api("/api/admin/events")])
      .then(([dashboard, eventResult]) => {
        if (!active) return;
        setData(dashboard);
        setEvents(eventResult.events);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      });
    return () => { active = false; };
  }, [api]);

  const totals = data?.totals || EMPTY_TOTALS;
  const eventNames = new Map(events.map((event) => [event.id, event.name]));

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <AdminPageHeader title="Dashboard" description="Current event and upload activity from the organizer server." />
      {error && <p className="admin-error" role="alert">{error} Refresh the page after the server is available.</p>}
      {!data && !error && <p className="admin-state" role="status">Loading event activity...</p>}
      {data && (
        <>
          <dl className="admin-metrics">
            <div><dt>Events</dt><dd>{totals.events}</dd></div>
            <div><dt>Open events</dt><dd>{totals.activeEvents}</dd></div>
            <div><dt>Event participant sessions</dt><dd>{totals.participants}</dd></div>
            <div><dt>Photos received</dt><dd>{totals.photos}</dd></div>
            <div><dt>Videos received</dt><dd>{totals.videos}</dd></div>
          </dl>
          <section className="admin-content-panel" aria-labelledby="recent-uploads-heading">
            <div className="panel-toolbar">
              <h2 id="recent-uploads-heading">Recent uploads</h2>
              <Link className="admin-text-link" to={adminPath("gallery")}>Open gallery</Link>
            </div>
            {data.recentMedia.length === 0 ? (
              <p className="admin-state">No media has reached the server yet. Upload activity will appear here after the first participant capture.</p>
            ) : (
              <ul className="activity-list">
                {data.recentMedia.map((media) => (
                  <li key={media.id}>
                    <span>{media.kind === "photo" ? "Photo" : "Video"}</span>
                    <strong>{eventNames.get(media.eventId) || "Event"}</strong>
                    <time dateTime={media.createdAt}>{new Date(media.createdAt).toLocaleString()}</time>
                  </li>
                ))}
              </ul>
            )}
          </section>
          {events.length === 0 && (
            <p className="admin-first-action">There are no events yet. <Link to={adminPath("events")}>Create an event</Link> to issue its participant QR code.</p>
          )}
        </>
      )}
    </section>
  );
}
