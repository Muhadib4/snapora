import { useEffect, useRef, useState } from "react";
import { useCamera } from "../../hooks/useCamera";
import { createMediaRepository } from "../../services/mediaDb";
import "../../styles/camera.css";

const RATIOS = [
  { id: "9:16", label: "9:16", value: "9 / 16" },
  { id: "3:4", label: "3:4", value: "3 / 4" },
  { id: "1:1", label: "1:1", value: "1 / 1" },
];

function fileExtension(type, kind) {
  if (kind === "photo") {
    if (type.includes("png")) return "png";
    if (type.includes("webp")) return "webp";
    return "jpg";
  }
  if (type.includes("mp4")) return "mp4";
  return "webm";
}

function isValidMediaFile(file, kind) {
  if (!file) return false;
  if (kind === "photo") {
    return file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name || "");
  }
  return file.type.startsWith("video/") || /\.(mp4|webm|mov|3gp|mkv|m4v)$/i.test(file.name || "");
}

export default function CameraPage() {
  const camera = useCamera();
  const [repository, setRepository] = useState(null);
  const [media, setMedia] = useState([]);
  const [activeKind, setActiveKind] = useState("photo");
  const [galleryKind, setGalleryKind] = useState("photo");
  const [ratio, setRatio] = useState("9:16");
  const [selected, setSelected] = useState(() => new Set());
  const [status, setStatus] = useState("Loading local storage.");
  const [error, setError] = useState("");
  const [captureBusy, setCaptureBusy] = useState(false);
  const [immersive, setImmersive] = useState(false);
  const [objectUrls, setObjectUrls] = useState({});
  const photoInputRef = useRef(null);
  const videoInputRef = useRef(null);
  const flashRef = useRef(null);
  const flashTimerRef = useRef(0);

  const count = (kind) => media.filter((item) => item.kind === kind).length;

  const loadMedia = async (repo) => {
    const items = await repo.load();
    setMedia(items);
  };

  useEffect(() => {
    let alive = true;
    createMediaRepository()
      .then(async (repo) => {
        if (!alive) return;
        setRepository(repo);
        await loadMedia(repo);
        setStatus("Ready. Captures stay in this browser.");
        camera.start();
      })
      .catch((storageError) => {
        setStatus("Local storage is unavailable.");
        setError(storageError?.message || "Local storage could not be opened.");
      });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    document.body.classList.toggle("camera-immersive", immersive);
    return () => document.body.classList.remove("camera-immersive");
  }, [immersive]);

  useEffect(() => {
    return () => window.clearTimeout(flashTimerRef.current);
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
    if (!repository || captureBusy) return;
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
      input.click();
    }
  };

  const handleCapturedFile = async (kind, file) => {
    if (!file) {
      camera.start();
      return;
    }
    if (!isValidMediaFile(file, kind)) {
      setError(kind === "photo"
        ? "Select an image from your camera."
        : "Select a video from your camera.");
      camera.start();
      return;
    }

    setCaptureBusy(true);
    setError("");
    setStatus(kind === "photo" ? "Saving your photo." : "Saving your video.");
    if (kind === "photo") triggerShutter();
    try {
      await repository.add(kind, file);
      await loadMedia(repository);
      setGalleryKind(kind);
      setStatus(kind === "photo"
        ? `Photo saved (${count("photo") + 1} of ${repository.PHOTO_LIMIT}).`
        : `Video saved (${count("video") + 1} of ${repository.VIDEO_LIMIT}).`);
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
      camera.start();
    }
  };

  const removeSelected = async () => {
    if (!repository || selected.size === 0) return;
    try {
      await Promise.all([...selected].map((id) => repository.remove(id)));
      setSelected(new Set());
      await loadMedia(repository);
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
  const captureDisabled = !repository || captureBusy || (activeKind === "photo" ? photoLimitFull : videoLimitFull);
  const galleryEntries = media
    .filter((item) => item.kind === galleryKind)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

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
        <p className="section-index">Camera</p>
        <h1 id="camera-title">Capture this moment.</h1>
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
                <p>{camera.error || "Live preview is not active."}</p>
                <button className="button button-secondary" type="button" onClick={camera.start}>Enable preview</button>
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

          <input ref={photoInputRef} className="visually-hidden" type="file" accept="image/*" capture="environment" aria-label="Take photo with device camera" onChange={(event) => handleCapturedFile("photo", event.target.files?.[0])} />
          <input ref={videoInputRef} className="visually-hidden" type="file" accept="video/*" capture="environment" aria-label="Record video with device camera" onChange={(event) => handleCapturedFile("video", event.target.files?.[0])} />
          <p className="camera-status" role="status">{status}</p>
          {error && <p className="camera-error" role="alert">{error}</p>}
          {camera.status === "denied" && <p className="camera-error" role="alert">{camera.error}</p>}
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
          <p>Stored in this browser. Nothing is uploaded.</p>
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
            <p>{galleryKind === "photo" ? "No photos captured yet." : "No videos captured yet."}</p>
          </div>
        ) : (
          <div className="gallery-grid">
            {galleryEntries.map((item) => {
              const url = objectUrls[item.id];
              return (
                <article className="media-card" key={item.id}>
                  {item.kind === "photo" ? (
                    <img src={url} alt="Photo captured in this Snapora session" width="720" height="960" style={{ aspectRatio: activeRatio.value }} />
                  ) : (
                    <video src={url} controls muted playsInline width="720" height="960" aria-label="Captured video" />
                  )}
                  <div className="media-card-meta">
                    <label>
                      <input type="checkbox" checked={selected.has(item.id)} onChange={() => toggleSelected(item.id)} />
                      Select capture
                    </label>
                    <a href={url} download={`snapora-${item.kind}-${item.id}.${fileExtension(item.blob.type || "", item.kind)}`}>Save {item.kind}</a>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </section>
  );
}
