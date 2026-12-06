import { useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import QRCode from "qrcode";
import { useAdminApi } from "../../../app/providers/AdminAuthProvider";
import AdminPageHeader from "./AdminPageHeader";

export default function AdminQrCodes() {
  const api = useAdminApi();
  const [searchParams, setSearchParams] = useSearchParams();
  const [events, setEvents] = useState([]);
  const [selectedId, setSelectedId] = useState(searchParams.get("event") || "");
  const [qrDataUrl, setQrDataUrl] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    api("/api/admin/events")
      .then((result) => {
        if (!active) return;
        setEvents(result.events);
        setSelectedId((current) => result.events.some((event) => event.id === current)
          ? current
          : result.events[0]?.id || "");
      })
      .catch((requestError) => { if (active) setError(requestError.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [api]);

  const selectedEvent = events.find((event) => event.id === selectedId);
  const participantUrl = useMemo(() => {
    if (!selectedEvent) return "";
    try {
      const base = (import.meta.env.VITE_PUBLIC_APP_URL || window.location.origin).replace(/\/+$/, "");
      const destination = new URL("/capture", base);
      destination.searchParams.set("event", selectedEvent.id);
      return destination.toString();
    } catch {
      return "";
    }
  }, [selectedEvent]);

  useEffect(() => {
    let active = true;
    setQrDataUrl("");
    setSearchParams(selectedId ? { event: selectedId } : {}, { replace: true });
    if (!participantUrl) return () => { active = false; };
    QRCode.toDataURL(participantUrl, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: "M",
      color: { dark: "#292631", light: "#F7F0E3" },
    })
      .then((dataUrl) => { if (active) setQrDataUrl(dataUrl); })
      .catch((qrError) => { if (active) setError(qrError.message); });
    return () => { active = false; };
  }, [participantUrl, selectedId, setSearchParams]);

  const downloadQr = () => {
    if (!qrDataUrl || !selectedEvent) return;
    const anchor = document.createElement("a");
    anchor.href = qrDataUrl;
    anchor.download = `snapora-event-${selectedEvent.id}-qr.png`;
    anchor.click();
  };

  const copyUrl = async () => {
    try {
      await navigator.clipboard.writeText(participantUrl);
      setNotice("Participant link copied.");
    } catch {
      setError("The link could not be copied. Select and copy the URL shown below.");
    }
  };

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <AdminPageHeader title="QR codes" description="Each code opens the participant camera for one specific event." />
      {error && <p className="admin-error" role="alert">{error}</p>}
      {notice && <p className="admin-notice" role="status">{notice}</p>}
      {loading ? <p className="admin-state" role="status">Loading events...</p>
        : events.length === 0 ? <p className="admin-state">No events exist yet. Create an event before generating its QR code.</p>
          : (
            <div className="qr-layout">
              <div className="qr-controls">
                <label htmlFor="qr-event-select">Event</label>
                <select id="qr-event-select" value={selectedId} onChange={(event) => setSelectedId(event.target.value)}>
                  {events.map((event) => <option value={event.id} key={event.id}>{event.name}</option>)}
                </select>
                {selectedEvent && (
                  <>
                    <p className={`status status-${selectedEvent.status}`}>{selectedEvent.status === "open" ? "Event open" : "Event closed"}</p>
                    <label htmlFor="participant-url">Participant destination</label>
                    <input id="participant-url" readOnly value={participantUrl} onFocus={(event) => event.target.select()} />
                    {selectedEvent.status === "closed" && <p>Opening this QR code will show that the event is closed. Open the event to accept captures.</p>}
                  </>
                )}
                <div className="qr-actions">
                  <button className="button button-primary" type="button" onClick={downloadQr} disabled={!qrDataUrl}>Download QR code</button>
                  <button className="button button-secondary" type="button" onClick={copyUrl} disabled={!participantUrl}>Copy participant link</button>
                </div>
              </div>
              <div className="qr-preview" aria-live="polite">
                {qrDataUrl
                  ? <img src={qrDataUrl} alt={`Event access QR code for ${selectedEvent?.name || "selected event"}`} width="360" height="360" />
                  : <p>{selectedEvent ? "Preparing event QR code..." : "Select an event."}</p>}
              </div>
            </div>
          )}
    </section>
  );
}
