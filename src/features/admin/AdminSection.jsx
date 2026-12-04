import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import QRCode from "qrcode";

const INITIAL_EVENTS = [
  { id: "mace-2027", name: "MACE 2027", date: "2027-05-14", status: "Active", photoLimit: 10, videoLimit: 3, participants: 48 },
  { id: "campus-day", name: "Campus Day", date: "2027-04-22", status: "Scheduled", photoLimit: 10, videoLimit: 3, participants: 0 },
];

const PARTICIPANTS = [
  { id: "device-01", label: "Device 01", event: "MACE 2027", photos: 4, videos: 1, usage: "Browser local" },
  { id: "device-02", label: "Device 02", event: "MACE 2027", photos: 7, videos: 2, usage: "Browser local" },
  { id: "device-03", label: "Device 03", event: "MACE 2027", photos: 2, videos: 0, usage: "Browser local" },
];

const GALLERY = [
  { id: "mock-photo-1", kind: "photo", event: "MACE 2027", tone: "purple" },
  { id: "mock-photo-2", kind: "photo", event: "MACE 2027", tone: "green" },
  { id: "mock-video-1", kind: "video", event: "MACE 2027", tone: "blue" },
  { id: "mock-photo-3", kind: "photo", event: "Campus Day", tone: "lime" },
];

const titles = {
  dashboard: ["Dashboard", "A mock overview of event activity"],
  events: ["Events", "Create and maintain frontend event records"],
  qr: ["QR codes", "Generate participant destinations"],
  participants: ["Participants", "Simulated device usage"],
  gallery: ["Private gallery", "Demonstration media for an administrator"],
};

export default function AdminSection() {
  const { section = "dashboard" } = useParams();
  const [title, subtitle] = titles[section] || titles.dashboard;
  const [events, setEvents] = useState(INITIAL_EVENTS);
  const [editing, setEditing] = useState(null);
  const [eventForm, setEventForm] = useState({ name: "", date: "", status: "Scheduled", photoLimit: 10, videoLimit: 3 });
  const [selectedEvent, setSelectedEvent] = useState(INITIAL_EVENTS[0].id);
  const [qrUrl, setQrUrl] = useState("");
  const [galleryFilter, setGalleryFilter] = useState("all");
  const [preview, setPreview] = useState(null);

  useEffect(() => {
    const event = events.find((item) => item.id === selectedEvent) || events[0];
    if (!event) return;
    const destination = `${window.location.origin}/capture?event=${encodeURIComponent(event.id)}`;
    QRCode.toDataURL(destination, { width: 260, margin: 2, color: { dark: "#292631", light: "#F7F0E3" } })
      .then(setQrUrl)
      .catch(() => setQrUrl(""));
  }, [selectedEvent, events]);

  useEffect(() => {
    if (!preview) return undefined;
    const handleKeyDown = (event) => {
      if (event.key === "Escape") setPreview(null);
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [preview]);

  const openCreate = () => {
    setEditing("new");
    setEventForm({ name: "", date: "", status: "Scheduled", photoLimit: 10, videoLimit: 3 });
  };

  const openEdit = (item) => {
    setEditing(item.id);
    setEventForm({ name: item.name, date: item.date, status: item.status, photoLimit: item.photoLimit, videoLimit: item.videoLimit });
  };

  const submitEvent = (event) => {
    event.preventDefault();
    if (!eventForm.name.trim() || !eventForm.date) return;
    if (editing === "new") {
      setEvents((current) => [
        ...current,
        { id: `event-${Date.now()}`, name: eventForm.name.trim(), date: eventForm.date, status: eventForm.status, photoLimit: Number(eventForm.photoLimit), videoLimit: Number(eventForm.videoLimit), participants: 0 },
      ]);
    } else {
      setEvents((current) => current.map((item) => item.id === editing ? { ...item, ...eventForm, photoLimit: Number(eventForm.photoLimit), videoLimit: Number(eventForm.videoLimit) } : item));
    }
    setEditing(null);
  };

  const deleteEvent = (id) => {
    setEvents((current) => current.filter((item) => item.id !== id));
  };

  const downloadQr = () => {
    if (!qrUrl) return;
    const link = document.createElement("a");
    link.href = qrUrl;
    link.download = `snapora-${selectedEvent}-qr.png`;
    link.click();
  };

  const galleryItems = GALLERY.filter((item) => galleryFilter === "all" || item.kind === galleryFilter);

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <header className="admin-heading">
        <div>
          <p className="section-index">Snapora admin / Demo</p>
          <h1 id="admin-title">{title}</h1>
          <p>{subtitle}</p>
        </div>
      </header>

      {section === "dashboard" && (
        <div className="dashboard">
          <div className="metric-grid">
            <article><span>Mock events</span><strong>{events.length}</strong></article>
            <article><span>Active events</span><strong>{events.filter((item) => item.status === "Active").length}</strong></article>
            <article><span>Mock participants</span><strong>48</strong></article>
            <article><span>Mock photos</span><strong>36</strong></article>
            <article><span>Mock videos</span><strong>8</strong></article>
          </div>
          <div className="activity-panel">
            <h2>Recent mock activity</h2>
            <ul>
              <li><span>Demo</span><strong>MACE 2027 QR code viewed</strong><time>Today</time></li>
              <li><span>Demo</span><strong>Three mock participants added</strong><time>Today</time></li>
              <li><span>Demo</span><strong>Campus Day event scheduled</strong><time>Yesterday</time></li>
            </ul>
          </div>
        </div>
      )}

      {section === "events" && (
        <div className="admin-content-panel">
          <div className="panel-toolbar">
            <h2>Event records</h2>
            <button className="button button-primary" type="button" onClick={openCreate}>Create event</button>
          </div>
          <div className="event-table" role="table" aria-label="Mock events">
            <div className="event-row event-row-head" role="row">
              <span>Event</span><span>Date</span><span>Status</span><span>Limits</span><span>Actions</span>
            </div>
            {events.map((item) => (
              <div className="event-row" role="row" key={item.id}>
                <strong>{item.name}</strong>
                <span>{item.date}</span>
                <span className={`status status-${item.status.toLowerCase()}`}>{item.status}</span>
                <span>{item.photoLimit} photos / {item.videoLimit} videos</span>
                <span className="row-actions">
                  <button type="button" onClick={() => openEdit(item)}>Edit</button>
                  <button type="button" onClick={() => deleteEvent(item.id)}>Delete</button>
                </span>
              </div>
            ))}
          </div>
          {editing && (
            <form className="event-form" onSubmit={submitEvent}>
              <h2>{editing === "new" ? "Create event" : "Edit event"}</h2>
              <label>Name<input value={eventForm.name} onChange={(event) => setEventForm({ ...eventForm, name: event.target.value })} required /></label>
              <label>Date<input type="date" value={eventForm.date} onChange={(event) => setEventForm({ ...eventForm, date: event.target.value })} required /></label>
              <label>Status<select value={eventForm.status} onChange={(event) => setEventForm({ ...eventForm, status: event.target.value })}><option>Scheduled</option><option>Active</option><option>Ended</option></select></label>
              <label>Photo limit<input type="number" min="1" max="100" value={eventForm.photoLimit} onChange={(event) => setEventForm({ ...eventForm, photoLimit: event.target.value })} /></label>
              <label>Video limit<input type="number" min="1" max="100" value={eventForm.videoLimit} onChange={(event) => setEventForm({ ...eventForm, videoLimit: event.target.value })} /></label>
              <div className="form-actions"><button className="button button-primary" type="submit">Save event</button><button className="button button-secondary" type="button" onClick={() => setEditing(null)}>Cancel</button></div>
            </form>
          )}
        </div>
      )}

      {section === "qr" && (
        <div className="qr-layout">
          <div className="qr-controls">
            <label>Event<select value={selectedEvent} onChange={(event) => setSelectedEvent(event.target.value)}>{events.map((item) => <option value={item.id} key={item.id}>{item.name}</option>)}</select></label>
            <p>Participant destination</p>
            <code>{window.location.origin}/capture?event={encodeURIComponent(selectedEvent)}</code>
            <button className="button button-primary" type="button" onClick={downloadQr} disabled={!qrUrl}>Download QR code</button>
          </div>
          <div className="qr-preview">
            {qrUrl ? <img src={qrUrl} alt={`QR code for ${selectedEvent}`} width="260" height="260" /> : <p>Generating QR code.</p>}
            <span>Prototype QR</span>
          </div>
        </div>
      )}

      {section === "participants" && (
        <div className="admin-content-panel">
          <h2>Mock participants</h2>
          <div className="participant-table">
            <div className="participant-row participant-head"><span>Device</span><span>Event</span><span>Media</span><span>Usage</span></div>
            {PARTICIPANTS.map((item) => (
              <div className="participant-row" key={item.id}>
                <strong>{item.label}</strong><span>{item.event}</span><span>{item.photos} photos / {item.videos} videos</span><span>{item.usage}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {section === "gallery" && (
        <div className="admin-content-panel">
          <div className="panel-toolbar">
            <h2>Mock private gallery</h2>
            <select aria-label="Filter mock media" value={galleryFilter} onChange={(event) => setGalleryFilter(event.target.value)}>
              <option value="all">All media</option><option value="photo">Photos</option><option value="video">Videos</option>
            </select>
          </div>
          <p className="gallery-prototype-note">Demonstration media only. No participant media is uploaded or publicly accessible.</p>
          <div className="mock-gallery">
            {galleryItems.map((item) => (
              <article key={item.id}>
                <button className={`mock-media mock-media-${item.tone}`} type="button" onClick={() => setPreview(item)} aria-label={`Preview mock ${item.kind}`}>
                  <span>{item.kind === "video" ? "Video mock" : "Photo mock"}</span>
                </button>
                <div><strong>{item.event}</strong><span>{item.kind}</span></div>
                <div className="mock-actions"><button type="button" onClick={() => setPreview(item)}>Preview</button><button type="button" disabled>Download mock</button><button type="button" disabled>Delete mock</button></div>
              </article>
            ))}
          </div>
          {preview && (
            <div className="mock-preview" role="dialog" aria-modal="true" aria-labelledby="mock-preview-title">
              <button className="preview-close" type="button" onClick={() => setPreview(null)} aria-label="Close preview">Close</button>
              <div className={`mock-preview-media mock-media-${preview.tone}`}><span>{preview.kind} mock preview</span></div>
              <h2 id="mock-preview-title">{preview.event}</h2>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
