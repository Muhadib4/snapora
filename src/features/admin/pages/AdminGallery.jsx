import { useCallback, useEffect, useRef, useState } from "react";
import { useAdminAuth, useAdminApi } from "../../../app/providers/AdminAuthProvider";
import MasonryGrid from "../../../components/ui/MasonryGrid";
import { createAdminMediaArchiveUrl, createAdminMediaStreamUrl } from "../../../services/mediaUploads";
import AdminPageHeader from "./AdminPageHeader";

const PAGE_SIZE = 8;
const MAX_BULK_DOWNLOAD = 500;

function MediaTile({ item, eventName, token, selected, selectionDisabled, onToggle, onPreview, onDownload, onDelete }) {
  const tileRef = useRef(null);
  const [thumbnail, setThumbnail] = useState("");
  const [thumbnailError, setThumbnailError] = useState("");

  useEffect(() => {
    let active = true;
    let visible = false;
    let loading = false;
    let streamUrl = "";
    const releaseThumbnail = () => {
      if (!streamUrl) return;
      streamUrl = "";
      setThumbnail("");
    };
    const loadPreview = async () => {
      if (loading || streamUrl) return;
      loading = true;
      try {
        const url = await createAdminMediaStreamUrl(token, item.id);
        if (active && visible) {
          streamUrl = url;
          setThumbnail(streamUrl);
          setThumbnailError("");
        }
      } catch (error) {
        if (active) setThumbnailError(error.message);
      } finally {
        loading = false;
      }
    };
    const observer = "IntersectionObserver" in window
      ? new IntersectionObserver((entries) => {
        const entry = entries.find((candidate) => candidate.target === tileRef.current);
        if (!entry) return;
        visible = entry.isIntersecting;
        if (visible) loadPreview();
        else releaseThumbnail();
      }, { rootMargin: "240px" })
      : null;
    if (observer && tileRef.current) observer.observe(tileRef.current);
    else {
      visible = true;
      loadPreview();
    }
    return () => {
      active = false;
      observer?.disconnect();
      streamUrl = "";
    };
  }, [item.id, item.kind, token]);

  return (
    <article className="gallery-item" data-media-id={item.id} ref={tileRef}>
      {item.kind === "photo" ? (
        <button className="gallery-preview-target" type="button" onClick={() => onPreview(item)} aria-label={`Preview photo from ${eventName}`}>
          {thumbnail
            ? <img src={thumbnail} alt="" width="480" height="360" loading="lazy" decoding="async" />
            : <span>{thumbnailError ? "Preview unavailable" : "Loading photo"}</span>}
        </button>
      ) : (
        <div className="gallery-video-target">
          {thumbnail
            ? <video src={thumbnail} controls muted playsInline preload="metadata" width="480" height="360" aria-label={`Video from ${eventName}`} />
            : <span>{thumbnailError ? "Video preview unavailable" : "Loading video preview"}</span>}
        </div>
      )}
      <div className="gallery-item-details">
        <div><strong>{eventName}</strong><time dateTime={item.createdAt}>{new Date(item.createdAt).toLocaleString()}</time></div>
        <span className="media-kind">{item.kind}</span>
      </div>
      <label className="gallery-item-select">
        <input type="checkbox" checked={selected} disabled={selectionDisabled} onChange={() => onToggle(item.id)} aria-label={`Select ${item.kind} from ${eventName}`} />
        <span>Select</span>
      </label>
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
  const [nextOffset, setNextOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState("");
  const [eventsError, setEventsError] = useState("");
  const [loadMoreError, setLoadMoreError] = useState("");
  const [selectedIds, setSelectedIds] = useState(() => new Set());
  const [bulkDownloading, setBulkDownloading] = useState(false);
  const [preview, setPreview] = useState(null);
  const [previewUrl, setPreviewUrl] = useState("");
  const [previewError, setPreviewError] = useState("");
  const dialogRef = useRef(null);
  const gallerySentinelRef = useRef(null);
  const requestGenerationRef = useRef(0);
  const loadingMoreRef = useRef(false);

  const loadEvents = useCallback(async () => {
    setEventsError("");
    try {
      const eventResult = await api("/api/admin/events");
      setEvents(eventResult.events);
    } catch (requestError) {
      setEventsError(requestError.message);
    }
  }, [api]);

  useEffect(() => {
    loadEvents();
  }, [loadEvents]);

  useEffect(() => {
    const requestId = ++requestGenerationRef.current;
    let active = true;
    setMedia([]);
    setPagination({ total: 0, limit: PAGE_SIZE, offset: 0 });
    setNextOffset(0);
    setSelectedIds(new Set());
    setLoading(true);
    setLoadMoreError("");
    setError("");

    const loadInitialPage = async () => {
      try {
        const params = new URLSearchParams({ limit: String(PAGE_SIZE), offset: "0" });
        if (eventId) params.set("eventId", eventId);
        if (kind) params.set("kind", kind);
        const result = await api(`/api/admin/media?${params}`);
        if (!active || requestId !== requestGenerationRef.current) return;
        setMedia(result.media);
        setPagination(result.pagination);
        setNextOffset(result.pagination.offset + result.media.length);
      } catch (requestError) {
        if (active && requestId === requestGenerationRef.current) setError(requestError.message);
      } finally {
        if (active && requestId === requestGenerationRef.current) setLoading(false);
      }
    };
    loadInitialPage();
    return () => {
      active = false;
      if (requestId === requestGenerationRef.current) requestGenerationRef.current += 1;
    };
  }, [api, eventId, kind]);

  const hasMore = nextOffset < pagination.total;
  const loadMore = useCallback(async () => {
    if (!hasMore || loadingMoreRef.current) return;
    loadingMoreRef.current = true;
    const requestId = requestGenerationRef.current;
    setLoadingMore(true);
    setLoadMoreError("");
    try {
      const params = new URLSearchParams({
        limit: String(PAGE_SIZE),
        offset: String(nextOffset),
      });
      if (eventId) params.set("eventId", eventId);
      if (kind) params.set("kind", kind);
      const result = await api(`/api/admin/media?${params}`);
      if (requestId !== requestGenerationRef.current) return;
      setMedia((current) => {
        const existingIds = new Set(current.map((item) => item.id));
        return [...current, ...result.media.filter((item) => !existingIds.has(item.id))];
      });
      setPagination(result.pagination);
      setNextOffset(result.pagination.offset + result.media.length);
    } catch (requestError) {
      if (requestId === requestGenerationRef.current) setLoadMoreError(requestError.message);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [api, eventId, kind, hasMore, nextOffset]);

  useEffect(() => {
    if (!hasMore || loadingMore || loadMoreError || !gallerySentinelRef.current) return undefined;
    if (!("IntersectionObserver" in window)) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: "280px" });
    observer.observe(gallerySentinelRef.current);
    return () => observer.disconnect();
  }, [hasMore, loadingMore, loadMoreError, loadMore]);

  useEffect(() => {
    if (!preview) return undefined;
    let active = true;
    setPreviewUrl("");
    setPreviewError("");
    createAdminMediaStreamUrl(token, preview.id)
      .then((url) => { if (active) setPreviewUrl(url); })
      .catch((previewLoadError) => { if (active) setPreviewError(previewLoadError.message); });
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => {
      active = false;
      if (dialog?.open) dialog.close();
    };
  }, [preview, token]);

  const downloadMedia = async (item) => {
    setError("");
    try {
      const url = await createAdminMediaStreamUrl(token, item.id, true);
      const link = document.createElement("a");
      link.href = url;
      link.click();
    } catch (downloadError) {
      setError(downloadError.message);
    }
  };

  const downloadSelected = async () => {
    const mediaIds = [...selectedIds];
    if (mediaIds.length === 0) return;
    setBulkDownloading(true);
    setError("");
    try {
      const url = await createAdminMediaArchiveUrl(token, mediaIds);
      const link = document.createElement("a");
      link.href = url;
      link.click();
    } catch (downloadError) {
      setError(downloadError.message);
    } finally {
      setBulkDownloading(false);
    }
  };

  const toggleSelection = (id) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const deleteMedia = async (item) => {
    if (!window.confirm(`Permanently delete this ${item.kind} from the private event gallery?`)) return;
    setError("");
    try {
      await api(`/api/admin/media/${item.id}`, { method: "DELETE" });
      if (preview?.id === item.id) setPreview(null);
      setMedia((current) => current.filter((entry) => entry.id !== item.id));
      setPagination((current) => ({ ...current, total: Math.max(0, current.total - 1) }));
      setNextOffset((current) => Math.max(0, current - 1));
      setSelectedIds((current) => {
        const next = new Set(current);
        next.delete(item.id);
        return next;
      });
    } catch (deleteError) {
      setError(deleteError.message);
    }
  };

  const closePreview = () => {
    setPreview(null);
    setPreviewUrl("");
  };

  const eventNames = new Map(events.map((event) => [event.id, event.name]));

  return (
    <section className="admin-section" aria-labelledby="admin-title">
      <AdminPageHeader title="Private gallery" description="Media stored on the organizer server. Only authenticated administrators can view these files." />
      <div className="gallery-filters">
        {eventsError && <p className="admin-error" role="alert">{eventsError} <button type="button" onClick={loadEvents}>Retry event list</button></p>}
        <label>
          Event
          <select value={eventId} onChange={(event) => setEventId(event.target.value)}>
            <option value="">All events</option>
            {events.map((event) => <option value={event.id} key={event.id}>{event.name}</option>)}
          </select>
        </label>
        <label>
          Media type
          <select value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">Photos and videos</option>
            <option value="photo">Photos</option>
            <option value="video">Videos</option>
          </select>
        </label>
      </div>
      {error && <p className="admin-error" role="alert">{error}</p>}
      {loading ? <p className="admin-state" role="status">Loading private event media...</p>
        : error ? null
          : media.length === 0 ? (
          <p className="admin-state">{pagination.total === 0
            ? "No media has been uploaded to this event gallery yet."
            : "No media appears in this result. Change the event or media filter."}</p>
        ) : (
          <>
            <div className="gallery-bulk-actions">
              <span>{selectedIds.size} selected</span>
              <button className="button button-secondary" type="button" disabled={selectedIds.size === 0 || bulkDownloading} onClick={downloadSelected}>
                {bulkDownloading ? "Preparing ZIP..." : `Download selected (${selectedIds.size}) as ZIP`}
              </button>
            </div>
            <MasonryGrid className="admin-gallery-grid">
              {media.map((item) => (
                <MediaTile
                  key={item.id}
                  item={item}
                  eventName={eventNames.get(item.eventId) || "Event"}
                  token={token}
                  selected={selectedIds.has(item.id)}
                  selectionDisabled={!selectedIds.has(item.id) && selectedIds.size >= MAX_BULK_DOWNLOAD}
                  onToggle={toggleSelection}
                  onPreview={setPreview}
                  onDownload={downloadMedia}
                  onDelete={deleteMedia}
                />
              ))}
            </MasonryGrid>
            {hasMore && <div ref={gallerySentinelRef} className="gallery-sentinel" aria-hidden="true" />}
            {loadingMore && <p className="admin-state gallery-loading" role="status">Loading more media...</p>}
            {loadMoreError && <p className="admin-error" role="alert">{loadMoreError}</p>}
            {hasMore && (
              <button className="button button-secondary gallery-load-more" type="button" disabled={loadingMore} onClick={loadMore}>
                {loadMoreError ? "Retry loading media" : "Load more media"}
              </button>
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
                ? <img className="admin-full-media" src={previewUrl} alt={`Participant photo from ${eventNames.get(preview.eventId) || "event"}`} width="1200" height="900" />
                : <video className="admin-full-media" src={previewUrl} controls playsInline aria-label={`Participant video from ${eventNames.get(preview.eventId) || "event"}`} width="1200" height="900" />}
        </dialog>
      )}
    </section>
  );
}
