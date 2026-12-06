import { useCallback, useEffect, useRef, useState } from "react";
import { useAdminAuth, useAdminApi } from "../../../app/providers/AdminAuthProvider";
import { fileExtension, loadAdminMediaBlob } from "../../../services/mediaUploads";
import AdminPageHeader from "./AdminPageHeader";

const PAGE_SIZE = 8;

function MediaTile({ item, eventName, token, onPreview, onDownload, onDelete }) {
  const tileRef = useRef(null);
  const [thumbnail, setThumbnail] = useState("");
  const [thumbnailError, setThumbnailError] = useState("");

  useEffect(() => {
    if (item.kind !== "photo") return undefined;
    let active = true;
    let objectUrl = "";
    const loadThumbnail = async () => {
      try {
        const blob = await loadAdminMediaBlob(token, item.id);
        objectUrl = URL.createObjectURL(blob);
        if (active) setThumbnail(objectUrl);
        else URL.revokeObjectURL(objectUrl);
      } catch (error) {
        if (active) setThumbnailError(error.message);
      }
    };
    const observer = "IntersectionObserver" in window
      ? new IntersectionObserver((entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          observer.disconnect();
          loadThumbnail();
        }
      }, { rootMargin: "160px" })
      : null;
    if (observer && tileRef.current) observer.observe(tileRef.current);
    else loadThumbnail();
    return () => {
      active = false;
      observer?.disconnect();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [item.id, item.kind, token]);

  return (
    <article className="gallery-item" ref={tileRef}>
      <button className="gallery-preview-target" type="button" onClick={() => onPreview(item)} aria-label={`Preview ${item.kind} from ${eventName}`}>
        {thumbnail
          ? <img src={thumbnail} alt="" width="480" height="360" />
          : <span>{thumbnailError ? "Preview unavailable" : item.kind === "video" ? "Video capture" : "Loading photo"}</span>}
      </button>
      <div className="gallery-item-details">
        <div><strong>{eventName}</strong><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></div>
        <span className="media-kind">{item.kind}</span>
      </div>
      <div className="gallery-item-actions">
        <button type="button" onClick={() => onPreview(item)}>Preview</button>
        <button type="button" onClick={() => onDownload(item)}>Download</button>
        <button className="danger-action" type="button" onClick={() => onDelete(item)}>Delete</button>
      </div>
    </article>
  );
}

export default function AdminGallery() {
  const api = useAdminApi();
  const { token } = useAdminAuth();
  const [events, setEvents] = useState([]);
  const [eventId, setEventId] = useState("");
  const [kind, setKind] = useState("");
  const [media, setMedia] = useState([]);
  const [pagination, setPagination] = useState({ total: 0, limit: PAGE_SIZE, offset: 0 });
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewError, setPreviewError] = useState("");
  const dialogRef = useRef(null);

  const loadPage = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const eventResult = await api("/api/admin/events");
      setEvents(eventResult.events);
      const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: String(page * PAGE_SIZE) });
      if (eventId) params.set("eventId", eventId);
      if (kind) params.set("kind", kind);
      const result = await api(`/api/admin/media?${params}`);
      setMedia(result.media);
      setPagination(result.pagination);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, [api, eventId, kind, page]);

  useEffect(() => { loadPage(); }, [loadPage]);

  useEffect(() => {
    if (!preview) return undefined;
    let active = true;
    setPreviewUrl("");
    setPreviewError("");
    loadAdminMediaBlob(token, preview.id)
      .then((blob) => {
        const url = URL.createObjectURL(blob);
        if (active) setPreviewUrl(url);
        else URL.revokeObjectURL(url);
      })
      .catch((previewLoadError) => { if (active) setPreviewError(previewLoadError.message); });
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      active = false;
      if (dialog?.open) dialog.close();
    };
  }, [preview, token]);

  useEffect(() => () => {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
  }, [previewUrl]);

  const downloadMedia = async (item) => {
    setError("");
    try {
      const blob = await loadAdminMediaBlob(token, item.id, true);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `snapora-${item.kind}-${item.id}.${fileExtension(item.mimeType)}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (downloadError) {
      setError(downloadError.message);
    }
  };

  const deleteMedia = async (item) => {
    if (!window.confirm(`Permanently delete this ${item.kind} from the private event gallery?`)) return;
    setError("");
    try {
      await api(`/api/admin/media/${item.id}`, { method: "DELETE" });
      if (preview?.id === item.id) setPreview(null);
      await loadPage();
    } catch (deleteError) {
      setError(deleteError.message);
    }
  };

  const closePreview = () => {
    setPreview(null);
    setPreviewUrl("");
  };

  const eventNames = new Map(events.map((event) => [event.id, event.name]));
  const pageCount = Math.ceil(pagination.total / PAGE_SIZE);

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <AdminPageHeader title="Private gallery" description="Media stored on the organizer server. Only authenticated administrators can view these files." />
      <div className="gallery-filters">
        <label>
          Event
          <select value={eventId} onChange={(event) => { setEventId(event.target.value); setPage(0); }}>
            <option value="">All events</option>
            {events.map((event) => <option value={event.id} key={event.id}>{event.name}</option>)}
          </select>
        </label>
        <label>
          Media type
          <select value={kind} onChange={(event) => { setKind(event.target.value); setPage(0); }}>
            <option value="">Photos and videos</option>
            <option value="photo">Photos</option>
            <option value="video">Videos</option>
          </select>
        </label>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {loading ? <p className="admin-state" role="status">Loading private event media...</p>
        : media.length === 0 ? (
          <p className="admin-state">{pagination.total === 0
            ? "No media has been uploaded to this event gallery yet."
            : "No media appears on this page. Choose another page or filter."}</p>
        ) : (
          <>
            <div className="gallery-grid">
              {media.map((item) => (
                <MediaTile
                  key={item.id}
                  item={item}
                  eventName={eventNames.get(item.eventId) || "Event"}
                  token={token}
                  onPreview={setPreview}
                  onDownload={downloadMedia}
                  onDelete={deleteMedia}
                />
              ))}
            </div>
            {pageCount > 1 && (
              <nav className="pagination" aria-label="Gallery pages">
                <button className="button button-secondary" type="button" disabled={page === 0} onClick={() => setPage((current) => current - 1)}>Previous</button>
                <span>Page {page + 1} of {pageCount}, {pagination.total} items</span>
                <button className="button button-secondary" type="button" disabled={page + 1 >= pageCount} onClick={() => setPage((current) => current + 1)}>Next</button>
              </nav>
            )}
          </>
        )}
      {preview && (
        <dialog
          ref={dialogRef}
          className="admin-media-modal"
          aria-labelledby="media-preview-title"
          onCancel={(event) => { event.preventDefault(); closePreview(); }}
          onClose={closePreview}
        >
            <div className="modal-heading">
              <h2 id="media-preview-title">{eventNames.get(preview.eventId) || "Event"} / {preview.kind}</h2>
              <button className="button button-secondary" type="button" autoFocus onClick={closePreview}>Close preview</button>
            </div>
            {previewError ? <p className="admin-error" role="alert">{previewError}</p>
              : !previewUrl ? <p className="admin-state" role="status">Loading media preview...</p>
                : preview.kind === "photo"
                  ? <img className="admin-full-media" src={previewUrl} alt={`Participant photo from ${eventNames.get(preview.eventId) || "event"}`} />
                  : <video className="admin-full-media" src={previewUrl} controls playsInline aria-label={`Participant video from ${eventNames.get(preview.eventId) || "event"}`} />}
        </dialog>
      )}
    </section>
  );
}
