import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useCamera } from "../../hooks/useCamera";
import MasonryGrid from "../../components/ui/MasonryGrid";
import { validateParticipantEvent } from "../../services/api";
import { cropPhotoToRatio } from "../../services/captureImage";
import { createMediaRepository } from "../../services/mediaDb";
import { fileExtension, uploadPendingCaptures } from "../../services/mediaUploads";
import "../../styles/camera.css";

const RATIOS = [
  { id: "9:16", label: "9:16", value: "9 / 16" },
  { id: "3:4", label: "3:4", value: "3 / 4" },
  { id: "1:1", label: "1:1", value: "1 / 1" },
];
const MEDIA_PAGE_SIZE = 8;

function isValidMediaFile(file, kind) {
  if (!file) return false;
  if (kind === "photo") {
    return file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name || "");
  }
  return file.type.startsWith("video/") || /\.(mp4|webm|mov|3gp|mkv|m4v)$/i.test(file.name || "");
}

function normalizeVideoMime(file) {
  const extension = file.name?.split(".").pop()?.toLowerCase();
  const detectedTypes = {
    mp4: "video/mp4",
    m4v: "video/x-m4v",
    webm: "video/webm",
    mov: "video/quicktime",
    "3gp": "video/3gpp",
    "3g2": "video/3gpp2",
    mkv: "video/x-matroska",
  };
  const mimeType = file.type || detectedTypes[extension] || "";
  if (!mimeType.startsWith("video/")) throw new Error("This video format cannot be identified for upload.");
  return new Blob([file], { type: mimeType });
}

export default function CameraPage() {
  const camera = useCamera();
  const [searchParams] = useSearchParams();
  const eventId = searchParams.get("event");
  const [repository, setRepository] = useState(null);
  const [eventData, setEventData] = useState(null);
  const [eventState, setEventState] = useState(eventId ? "checking" : "missing");
  const [eventError, setEventError] = useState("");
  const [media, setMedia] = useState([]);
  const [captureCounts, setCaptureCounts] = useState({ photo: 0, video: 0 });
  const [hasMoreMedia, setHasMoreMedia] = useState(false);
  const [loadingMoreMedia, setLoadingMoreMedia] = useState(false);
  const [galleryError, setGalleryError] = useState("");
  const [activeKind, setActiveKind] = useState("photo");
  const [galleryKind, setGalleryKind] = useState("photo");
  const [ratio, setRatio] = useState("9:16");
  const [selected, setSelected] = useState(() => new Set());
  const [status, setStatus] = useState("Loading local storage.");
  const [error, setError] = useState("");
  const [captureBusy, setCaptureBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [objectUrls, setObjectUrls] = useState({});
  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const flashRef = useRef(null);
  const flashTimerRef = useRef(0);
  const pickerActiveRef = useRef(false);
  const pickerRecoveryRef = useRef(0);
  const uploadBusyRef = useRef(false);
  const mediaBusyRef = useRef(false);
  const loadedMediaCountRef = useRef(MEDIA_PAGE_SIZE);
  const mediaRequestRef = useRef(0);
  const gallerySentinelRef = useRef(null);
  const cameraStartRef = useRef(camera.start);
  const cameraStopRef = useRef(camera.stop);
  cameraStartRef.current = camera.start;
  cameraStopRef.current = camera.stop;

  const count = (kind) => captureCounts[kind];

  const loadMedia = useCallback(async (repo = repository, currentEventId = eventId) => {
    if (!repo) return;
    const requestId = ++mediaRequestRef.current;
    const [page, photoCount, videoCount] = await Promise.all([
      repo.loadPage(currentEventId || undefined, 0, Math.max(MEDIA_PAGE_SIZE, loadedMediaCountRef.current)),
      repo.count("photo", currentEventId || undefined),
      repo.count("video", currentEventId || undefined),
    ]);
    if (requestId !== mediaRequestRef.current) return;
    loadedMediaCountRef.current = page.items.length;
    setMedia(page.items);
    setHasMoreMedia(page.hasMore);
    setCaptureCounts({ photo: photoCount, video: videoCount });
  }, [repository, eventId]);

  useEffect(() => {
    let alive = true;
    createMediaRepository()
      .then(async (repo) => {
        if (!alive) return;
        setRepository(repo);
        const [page, photoCount, videoCount] = await Promise.all([
          repo.loadPage(eventId || undefined, 0, MEDIA_PAGE_SIZE),
          repo.count("photo", eventId || undefined),
          repo.count("video", eventId || undefined),
        ]);
        if (!alive) return;
        loadedMediaCountRef.current = page.items.length;
        setMedia(page.items);
        setHasMoreMedia(page.hasMore);
        setCaptureCounts({ photo: photoCount, video: videoCount });
        setStatus("Captures are saved on this device. Uploads retry when the connection returns.");
      })
      .catch((storageError) => {
        setStatus("Local storage is unavailable.");
        setError(storageError?.message || "Local storage could not be opened.");
        setGalleryError("Saved captures could not be loaded from this device.");
      });
    return () => {
      alive = false;
    };
  }, [eventId]);

  useEffect(() => {
    if (!eventId) {
      setEventState("missing");
      setEventError("Open Snapora using the QR code for your event.");
      return undefined;
    }

    let alive = true;
    const validate = async () => {
      try {
        const result = await validateParticipantEvent(eventId);
        if (!alive) return;
        setEventData(result.event);
        setEventState(result.event.status === "open" ? "open" : "closed");
        setEventError(result.event.status === "open" ? "" : "This event is closed and cannot receive new captures.");
      } catch (validationError) {
        if (!alive) return;
        if (validationError.status === 404 || validationError.code === "INVALID_EVENT_ID") {
          setEventState("invalid");
          setEventError("This event link is not valid. Ask the organizer for its current QR code.");
        } else {
          setEventState((current) => current === "open" ? "open" : "unavailable");
          setEventError(validationError.message);
        }
      }
    };

    validate();
    const timer = window.setInterval(validate, 30_000);
    window.addEventListener("online", validate);
    return () => {
      alive = false;
      window.clearInterval(timer);
      window.removeEventListener("online", validate);
    };
  }, [eventId]);

  useEffect(() => {
    if (eventState === "closed" || eventState === "invalid") cameraStopRef.current();
  }, [eventState]);

  const syncPendingUploads = useCallback(async (force = false) => {
    if (!repository || !eventId || uploadBusyRef.current) return { uploaded: 0, pending: 0, rejected: 0 };
    uploadBusyRef.current = true;
    setUploading(true);
    try {
      const result = await uploadPendingCaptures(repository, eventId, { force });
      await loadMedia(repository, eventId);
      return result;
    } finally {
      uploadBusyRef.current = false;
      setUploading(false);
    }
  }, [repository, eventId, loadMedia]);

  const loadMoreMedia = useCallback(async () => {
    if (!repository || !hasMoreMedia || mediaBusyRef.current) return;
    mediaBusyRef.current = true;
    const requestId = mediaRequestRef.current;
    setLoadingMoreMedia(true);
    setGalleryError("");
    try {
      const page = await repository.loadPage(
        eventId || undefined,
        loadedMediaCountRef.current,
        MEDIA_PAGE_SIZE,
      );
      if (requestId !== mediaRequestRef.current) return;
      setMedia((current) => {
        const existingIds = new Set(current.map((item) => item.id));
        const next = [...current, ...page.items.filter((item) => !existingIds.has(item.id))];
        loadedMediaCountRef.current = next.length;
        return next;
      });
      setHasMoreMedia(page.hasMore);
    } catch (loadError) {
      setGalleryError(loadError.message || "More saved captures could not be loaded.");
    } finally {
      mediaBusyRef.current = false;
      setLoadingMoreMedia(false);
    }
  }, [repository, eventId, hasMoreMedia]);

  useEffect(() => {
    if (!hasMoreMedia || loadingMoreMedia || galleryError || !gallerySentinelRef.current) return undefined;
    if (!("IntersectionObserver" in window)) return undefined;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreMedia();
    }, { rootMargin: "260px" });
    observer.observe(gallerySentinelRef.current);
    return () => observer.disconnect();
  }, [hasMoreMedia, loadingMoreMedia, galleryError, loadMoreMedia]);

  const retryPendingUploads = async () => {
    if (uploadBusyRef.current) {
      setStatus("An upload is already in progress.");
      return;
    }
    setStatus("Retrying pending uploads.");
    try {
      const result = await syncPendingUploads(true);
      if (result.uploaded > 0) {
        const remaining = result.pending > 0 ? ` ${result.pending} still waiting.` : "";
        setStatus(`${result.uploaded} pending capture${result.uploaded === 1 ? "" : "s"} sent to the event gallery.${remaining}`);
      } else if (result.rejected > 0) {
        setStatus(`${result.rejected} capture${result.rejected === 1 ? "" : "s"} could not be added to the event gallery.`);
      } else if (result.pending > 0) {
        setStatus(`${result.pending} capture${result.pending === 1 ? "" : "s"} remain queued for upload.`);
      } else {
        setStatus("There are no pending captures to retry.");
      }
    } catch {
      setStatus("Pending uploads could not be retried. They remain saved on this device.");
    }
  };

  useEffect(() => {
    if (!repository || !eventId) return undefined;
    const retry = () => syncPendingUploads().catch(() => {
      setStatus("Some captures are waiting to upload. They remain saved on this device.");
    });
    retry();
    const timer = window.setInterval(retry, 10_000);
    window.addEventListener("online", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [repository, eventId, syncPendingUploads]);

  useEffect(() => {
    document.body.classList.toggle("camera-immersive", immersive);
    return () => document.body.classList.remove("camera-immersive");
  }, [immersive]);

  useEffect(() => {
    return () => window.clearTimeout(flashTimerRef.current);
  }, []);

  useEffect(() => {
    const recoverCamera = () => {
      if (!pickerActiveRef.current) return;
      window.clearTimeout(pickerRecoveryRef.current);
      pickerRecoveryRef.current = window.setTimeout(() => {
        if (!pickerActiveRef.current || document.visibilityState === "hidden") return;
        pickerActiveRef.current = false;
        cameraStartRef.current();
      }, 1200);
    };
    window.addEventListener("focus", recoverCamera);
    return () => {
      window.removeEventListener("focus", recoverCamera);
      window.clearTimeout(pickerRecoveryRef.current);
    };
  }, []);

  const triggerShutter = () => {
    if (!flashRef.current) return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    window.clearTimeout(flashTimerRef.current);
    flashRef.current.classList.add("is-flashing");
    void flashRef.current.offsetWidth;
    flashTimerRef.current = window.setTimeout(() => {
      flashRef.current?.classList.remove("is-flashing");
    }, 16);
  };

  const openNativeCamera = () => {
    if (!repository || captureBusy || eventState !== "open" || !eventId) return;
    const limit = activeKind === "photo" ? repository.PHOTO_LIMIT : repository.VIDEO_LIMIT;
    if (count(activeKind) >= limit) {
      setStatus(activeKind === "photo"
        ? "Your 10-photo limit is full. Delete a photo to make room."
        : "Your 3-video limit is full. Delete a video to make room.");
      return;
    }
    setError("");
    camera.stop();
    const input = activeKind === "photo" ? photoInputRef.current : videoInputRef.current;
    if (input) {
      input.value = "";
      pickerActiveRef.current = true;
      input.click();
    } else {
      camera.start();
    }
  };

  const handleCapturedFile = async (kind, file) => {
    pickerActiveRef.current = false;
    window.clearTimeout(pickerRecoveryRef.current);
    if (!file) {
      if (eventState === "open") camera.start();
      return;
    }
    if (!isValidMediaFile(file, kind)) {
      setError(kind === "photo"
        ? "Select an image from your camera."
        : "Select a video from your camera.");
      if (eventState === "open") camera.start();
      return;
    }

    setCaptureBusy(true);
    setError("");
    setStatus(kind === "photo" ? "Saving your photo." : "Saving your video.");
    if (kind === "photo") triggerShutter();
    try {
      const savedBlob = kind === "photo" ? await cropPhotoToRatio(file, ratio) : normalizeVideoMime(file);
      await repository.add(kind, savedBlob, { eventId, ratio });
      await loadMedia(repository);
      setGalleryKind(kind);
      try {
        const uploadResult = await syncPendingUploads();
        if (uploadResult.rejected) {
          setStatus("Capture saved on this device, but the event server rejected its upload.");
        } else if (uploadResult.pending) {
          setStatus("Capture saved on this device. Upload is pending and will retry automatically.");
        } else {
          setStatus(kind === "photo"
            ? `Photo saved and sent to the event gallery (${count("photo") + 1} of ${repository.PHOTO_LIMIT}).`
            : `Video saved and sent to the event gallery (${count("video") + 1} of ${repository.VIDEO_LIMIT}).`);
        }
      } catch {
        setStatus("Capture saved on this device. Upload is pending and will retry automatically.");
      }
    } catch (saveError) {
      if (saveError?.name === "QuotaExceededError") {
        await loadMedia(repository);
        setStatus(kind === "photo"
          ? "Your 10-photo limit is full."
          : "Your 3-video limit is full.");
      } else {
        setError(kind === "photo"
          ? "The photo could not be saved. Check available storage and try again."
          : "The video could not be saved. Check available storage and try again.");
        setStatus("Capture failed to save.");
      }
    } finally {
      setCaptureBusy(false);
      if (eventState === "open") camera.start();
    }
  };

  const removeSelected = async () => {
    if (!repository || selected.size === 0) return;
    try {
      await Promise.all([...selected].map((id) => repository.remove(id)));
      setSelected(new Set());
      await loadMedia(repository, eventId);
      setStatus("Selected captures deleted.");
    } catch {
      setError("Selected captures could not be deleted. Try again.");
    }
  };

  const toggleSelected = (id) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const activeRatio = RATIOS.find((item) => item.id === ratio) || RATIOS[0];
  const photoLimitFull = count("photo") >= repository?.PHOTO_LIMIT;
  const videoLimitFull = count("video") >= repository?.VIDEO_LIMIT;
  const captureDisabled = !repository || captureBusy || eventState !== "open"
    || (activeKind === "photo" ? photoLimitFull : videoLimitFull);
  const galleryEntries = media
    .filter((item) => item.kind === galleryKind)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const pendingCount = media.filter((item) => item.uploadStatus === "pending").length;
  const rejectedCount = media.filter((item) => item.uploadStatus === "rejected").length;

  useEffect(() => {
    const entries = media.filter((item) => item.kind === galleryKind);
    const urls = {};
    entries.forEach((item) => {
      urls[item.id] = URL.createObjectURL(item.blob);
    });
    setObjectUrls((previous) => {
      Object.values(previous).forEach((url) => URL.revokeObjectURL(url));
      return urls;
    });
    return () => {
      Object.values(urls).forEach((url) => URL.revokeObjectURL(url));
    };
  }, [media, galleryKind]);

  const enterImmersive = async () => {
    setImmersive(true);
    try {
      if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen();
      }
    } catch {
      // CSS fullscreen remains available when the Fullscreen API is denied.
    }
  };

  const exitImmersive = async () => {
    setImmersive(false);
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        await document.exitFullscreen();
      }
    } catch {
      // CSS fullscreen is already cleared.
    }
  };

  return (
    <section className="camera-page" aria-labelledby="camera-title">
      <div className="camera-heading">
        <div>
          <p className="section-index">{eventData?.name || "Event camera"}</p>
          <h1 id="camera-title">Capture this moment.</h1>
          {eventState === "closed" && <p className="event-closed-message" role="status">{eventError}</p>}
          {eventState === "invalid" && <p className="camera-error" role="alert">{eventError}</p>}
          {eventState === "missing" && <p className="camera-error" role="alert">{eventError} <Link to="/">Return to Snapora.</Link></p>}
          {eventState === "unavailable" && <p className="camera-error" role="alert">{eventError}</p>}
          {eventState === "open" && eventError && <p className="camera-warning" role="status">{eventError} Captures remain saved here and upload when the connection returns.</p>}
        </div>
        <button className="immersive-button" type="button" onClick={immersive ? exitImmersive : enterImmersive}>
          {immersive ? "Exit fullscreen" : "Enter fullscreen"}
        </button>
      </div>

      <div className="camera-layout">
        <div className="camera-main">
          <div className="capture-stage" style={{ "--capture-ratio": activeRatio.value }}>
            {camera.status === "live" ? (
              <video ref={camera.videoRef} className="camera-preview" autoPlay muted playsInline aria-label="Live camera preview" />
            ) : (
              <div className="camera-empty">
                <span className="camera-empty-mark" aria-hidden="true" />
                <p>{camera.status === "requesting" ? "Opening live preview..." : camera.error || "Live preview is not active."}</p>
                <button className="button button-secondary" type="button" disabled={eventState !== "open" || camera.status === "requesting"} onClick={camera.start}>Enable preview</button>
              </div>
            )}
            <div ref={flashRef} className="shutter-flash" aria-hidden="true" />
            <div className="frame-guides" aria-hidden="true" />
          </div>

          <div className="camera-controls">
            <div className="mode-switch" role="group" aria-label="Capture type">
              <button className={activeKind === "photo" ? "is-active" : ""} type="button" aria-pressed={activeKind === "photo"} onClick={() => setActiveKind("photo")}>Photo</button>
              <button className={activeKind === "video" ? "is-active" : ""} type="button" aria-pressed={activeKind === "video"} onClick={() => setActiveKind("video")}>Video</button>
            </div>
            <div className="ratio-switch" role="group" aria-label="Photo aspect ratio">
              {RATIOS.map((item) => (
                <button key={item.id} className={ratio === item.id ? "is-active" : ""} type="button" aria-pressed={ratio === item.id} onClick={() => setRatio(item.id)}>{item.label}</button>
              ))}
            </div>
            <button className="button button-primary capture-action" type="button" disabled={captureDisabled} onClick={openNativeCamera}>
              {activeKind === "photo" ? "Take photo" : "Record video"}
            </button>
          </div>

          <input ref={photoInputRef} className="visually-hidden" type="file" accept="image/*" capture="environment" aria-label="Take photo with device camera" onChange={(event) => handleCapturedFile("photo", event.target.files?.[0])} onCancel={() => handleCapturedFile("photo", null)} />
          <input ref={videoInputRef} className="visually-hidden" type="file" accept="video/*" capture="environment" aria-label="Record video with device camera" onChange={(event) => handleCapturedFile("video", event.target.files?.[0])} onCancel={() => handleCapturedFile("video", null)} />
          <p className="camera-status" role="status">{status}</p>
          {error && <p className="camera-error" role="alert">{error}</p>}
          {camera.status === "denied" && <p className="camera-error" role="alert">{camera.error}</p>}
          {eventState === "checking" && <p className="camera-status" role="status">Checking this event with the organizer server.</p>}
          {pendingCount > 0 && (
            <button className="button button-secondary retry-uploads" type="button" disabled={uploading} onClick={retryPendingUploads}>
              Retry {pendingCount} pending upload{pendingCount === 1 ? "" : "s"}
            </button>
          )}
          {rejectedCount > 0 && <p className="camera-warning" role="status">{rejectedCount} capture{rejectedCount === 1 ? "" : "s"} could not be added to the event gallery. Local copies remain available below.</p>}
        </div>

        <aside className="session-panel" aria-labelledby="session-title">
          <p className="section-index">Local session</p>
          <h2 id="session-title">Capture limits</h2>
          <div className="quota-row">
            <span>Photos</span>
            <strong>{count("photo")} / 10</strong>
          </div>
          <div className="quota-track"><span style={{ "--progress": count("photo") / 10 }} /></div>
          <div className="quota-row">
            <span>Videos</span>
            <strong>{count("video")} / 3</strong>
          </div>
          <div className="quota-track"><span style={{ "--progress": count("video") / 3 }} /></div>
          <p>Each capture stays in this browser. A copy uploads to the event server when available.</p>
        </aside>
      </div>

      <section className="media-section" aria-labelledby="media-title">
        <div className="media-heading">
          <div>
            <p className="section-index">Local gallery</p>
            <h2 id="media-title">Review and save</h2>
          </div>
          <button className="button button-secondary" type="button" disabled={selected.size === 0} onClick={removeSelected}>
            Delete selected{selected.size ? ` (${selected.size})` : ""}
          </button>
        </div>
        <div className="gallery-filter" role="group" aria-label="Show captures">
          <button className={galleryKind === "photo" ? "is-active" : ""} type="button" aria-pressed={galleryKind === "photo"} onClick={() => setGalleryKind("photo")}>Photos <span>{count("photo")}</span></button>
          <button className={galleryKind === "video" ? "is-active" : ""} type="button" aria-pressed={galleryKind === "video"} onClick={() => setGalleryKind("video")}>Videos <span>{count("video")}</span></button>
        </div>
        {galleryEntries.length === 0 ? (
          <div className="empty-gallery">
            <p>{galleryError || (hasMoreMedia
              ? "Loading captures from this session..."
              : galleryKind === "photo" ? "No photos captured yet." : "No videos captured yet.")}</p>
          </div>
        ) : (
          <MasonryGrid className="participant-media-grid">
            {galleryEntries.map((item) => {
              const url = objectUrls[item.id];
              return (
                <article className="media-card" data-media-id={item.id} key={item.id}>
                  {item.kind === "photo" ? (
                    <img src={url} alt="Photo captured in this Snapora session" width="720" height="1280" loading="lazy" decoding="async" style={{ aspectRatio: (item.ratio || "9:16").replace(":", " / ") }} />
                  ) : (
                    <video src={url} controls muted playsInline preload="none" width="720" height="960" aria-label="Captured video" />
                  )}
                  <div className="media-card-meta">
                    <label>
                      <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggleSelected(item.id)} />
                      Select capture
                    </label>
                    <div className="media-save-row">
                      <a href={url} download={`snapora-${item.kind}-${item.id}.${fileExtension(item.blob.type)}`}>Save {item.kind}</a>
                      {item.uploadStatus === "uploaded" && <span>Sent to event gallery</span>}
                      {item.uploadStatus === "pending" && <span>Upload pending</span>}
                      {item.uploadStatus === "rejected" && <span title={item.uploadError || "Upload rejected"}>Not sent</span>}
                    </div>
                  </div>
                </article>
              );
            })}
          </MasonryGrid>
        )}
        {hasMoreMedia && <div ref={gallerySentinelRef} className="gallery-sentinel" aria-hidden="true" />}
        {loadingMoreMedia && <p className="gallery-loading" role="status">Loading more captures...</p>}
        {galleryError && galleryEntries.length > 0 && <p className="camera-error" role="alert">{galleryError}</p>}
        {hasMoreMedia && (
          <button className="button button-secondary gallery-load-more" type="button" disabled={loadingMoreMedia} onClick={loadMoreMedia}>
            {galleryError ? "Retry loading captures" : "Load more captures"}
          </button>
        )}
      </section>
    </section>
  );
}
