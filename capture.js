const PHOTO_LIMIT = 10;
const VIDEO_LIMIT = 3;
const DATABASE_NAME = "snapora-captures";
const STORE_NAME = "media";

const stagePhoto = document.querySelector("#stage-photo");
const stageVideo = document.querySelector("#stage-video");
const cameraEmpty = document.querySelector("#camera-empty");
const shutterFlash = document.querySelector("#shutter-flash");
const cameraStatus = document.querySelector("#camera-status");
const cameraError = document.querySelector("#camera-error");
const captureAction = document.querySelector("#capture-action");
const photoMode = document.querySelector("#photo-mode");
const videoMode = document.querySelector("#video-mode");
const photoInput = document.querySelector("#photo-input");
const videoInput = document.querySelector("#video-input");
const galleryGrid = document.querySelector("#gallery-grid");
const galleryStatus = document.querySelector("#gallery-status");
const galleryError = document.querySelector("#storage-error");
const deleteSelected = document.querySelector("#delete-selected");
const showPhotos = document.querySelector("#show-photos");
const showVideos = document.querySelector("#show-videos");

let database;
let media = [];
let selectedMedia = new Set();
let activeKind = "photo";
let galleryKind = "photo";
let captureInProgress = false;
let objectUrls = [];
let stageObjectUrl = null;
let sessionId;
let shutterAudioContext = null;
let shutterFlashTimer = 0;

function getSessionId() {
  let id = localStorage.getItem("snapora-session-id");
  if (!id) {
    id = crypto.randomUUID();
    localStorage.setItem("snapora-session-id", id);
  }
  return id;
}

function openDatabase() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      store.createIndex("sessionId", "sessionId", { unique: false });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local storage."));
    request.onblocked = () => reject(new Error("Local storage is busy in another Snapora tab. Close that tab and try again."));
  });
}

function storeRequest(mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = operation(transaction.objectStore(STORE_NAME));
    let result;
    request.onsuccess = () => {
      result = request.result;
    };
    request.onerror = () => reject(request.error || new Error("Could not access your saved captures."));
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error("Could not access your saved captures."));
    transaction.onabort = () => reject(transaction.error || new Error("The capture could not be saved."));
  });
}

function currentCount(kind) {
  return media.filter((item) => item.kind === kind).length;
}

function setCameraError(message) {
  cameraError.textContent = message;
  cameraError.hidden = !message;
}

function updateQuotas() {
  const photoCount = currentCount("photo");
  const videoCount = currentCount("video");
  document.querySelector("#photo-count").textContent = String(photoCount);
  document.querySelector("#video-count").textContent = String(videoCount);
  document.querySelector("#photo-gallery-count").textContent = String(photoCount);
  document.querySelector("#video-gallery-count").textContent = String(videoCount);
  document.querySelector("#photo-progress").style.setProperty("--progress", photoCount / PHOTO_LIMIT);
  document.querySelector("#video-progress").style.setProperty("--progress", videoCount / VIDEO_LIMIT);

  const limit = activeKind === "photo" ? PHOTO_LIMIT : VIDEO_LIMIT;
  const full = currentCount(activeKind) >= limit;
  captureAction.textContent = activeKind === "photo" ? "Take photo" : "Record video";
  captureAction.disabled = !database || full || captureInProgress;
}

function setMode(kind) {
  activeKind = kind;
  photoMode.classList.toggle("is-active", kind === "photo");
  videoMode.classList.toggle("is-active", kind === "video");
  photoMode.setAttribute("aria-pressed", String(kind === "photo"));
  videoMode.setAttribute("aria-pressed", String(kind === "video"));
  setCameraError("");
  updateQuotas();
}

function playShutterSound() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!shutterAudioContext) shutterAudioContext = new AudioCtx();
    if (shutterAudioContext.state === "suspended") shutterAudioContext.resume().catch(() => {});

    const now = shutterAudioContext.currentTime;
    const duration = 0.035;
    const bufferSize = Math.floor(shutterAudioContext.sampleRate * duration);
    const buffer = shutterAudioContext.createBuffer(1, bufferSize, shutterAudioContext.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.28));
    }

    const noise = shutterAudioContext.createBufferSource();
    noise.buffer = buffer;

    const filter = shutterAudioContext.createBiquadFilter();
    filter.type = "bandpass";
    filter.frequency.setValueAtTime(1800, now);
    filter.Q.setValueAtTime(1.2, now);

    const gain = shutterAudioContext.createGain();
    gain.gain.setValueAtTime(0.28, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);

    noise.connect(filter);
    filter.connect(gain);
    gain.connect(shutterAudioContext.destination);
    noise.start(now);
    noise.stop(now + duration);
  } catch {
    // Audio feedback is optional and must never block saving.
  }
}

function triggerShutterFlash() {
  if (!shutterFlash) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  window.clearTimeout(shutterFlashTimer);
  shutterFlash.classList.add("is-flashing");
  void shutterFlash.offsetWidth;
  shutterFlashTimer = window.setTimeout(() => {
    shutterFlash.classList.remove("is-flashing");
  }, 16);
}

function isValidMediaFile(file, kind) {
  if (!file) return false;
  if (kind === "photo") {
    return file.type.startsWith("image/") || /\.(jpe?g|png|webp|heic|heif|avif)$/i.test(file.name || "");
  }
  return file.type.startsWith("video/") || /\.(mp4|webm|mov|3gp|mkv|m4v)$/i.test(file.name || "");
}

function addMedia(kind, blob) {
  return new Promise((resolve, reject) => {
    // The readwrite transaction serializes this check with other tabs using the same store.
    const transaction = database.transaction(STORE_NAME, "readwrite");
    const store = transaction.objectStore(STORE_NAME);
    const request = store.index("sessionId").getAll(sessionId);
    const limit = kind === "photo" ? PHOTO_LIMIT : VIDEO_LIMIT;
    let id;
    let limitError;

    request.onsuccess = () => {
      const count = request.result.filter((item) => item.kind === kind).length;
      if (count >= limit) {
        limitError = new Error(`The ${kind} limit is full.`);
        limitError.name = "QuotaExceededError";
        transaction.abort();
        return;
      }

      id = crypto.randomUUID();
      store.add({
        id,
        sessionId,
        kind,
        blob,
        createdAt: new Date().toISOString(),
      });
    };
    request.onerror = () => reject(request.error || new Error("Could not check the capture limit."));
    transaction.oncomplete = () => resolve(id);
    transaction.onerror = () => reject(limitError || transaction.error || new Error("The capture could not be saved."));
    transaction.onabort = () => reject(limitError || transaction.error || new Error("The capture could not be saved."));
  });
}

function updateStagePreview() {
  if (stageObjectUrl) {
    URL.revokeObjectURL(stageObjectUrl);
    stageObjectUrl = null;
  }

  const sorted = [...media].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  const latest = sorted[sorted.length - 1];

  if (!latest) {
    stagePhoto.hidden = true;
    stagePhoto.removeAttribute("src");
    stageVideo.hidden = true;
    stageVideo.removeAttribute("src");
    cameraEmpty.hidden = false;
    return;
  }

  const url = URL.createObjectURL(latest.blob);
  stageObjectUrl = url;
  cameraEmpty.hidden = true;

  if (latest.kind === "photo") {
    stageVideo.hidden = true;
    stageVideo.removeAttribute("src");
    stagePhoto.src = url;
    stagePhoto.hidden = false;
  } else {
    stagePhoto.hidden = true;
    stagePhoto.removeAttribute("src");
    stageVideo.src = url;
    stageVideo.hidden = false;
  }
}

async function handleCapturedFile(kind, file) {
  if (!file) return;
  if (!isValidMediaFile(file, kind)) {
    setCameraError(kind === "photo" ? "Select an image from your camera." : "Select a video from your camera.");
    return;
  }

  const limit = kind === "photo" ? PHOTO_LIMIT : VIDEO_LIMIT;
  if (currentCount(kind) >= limit) {
    cameraStatus.textContent = kind === "photo"
      ? "Your 10-photo limit is full. Delete a photo to make room."
      : "Your 3-video limit is full. Delete a video to make room.";
    updateQuotas();
    return;
  }

  captureInProgress = true;
  updateQuotas();
  setCameraError("");
  cameraStatus.textContent = kind === "photo" ? "Saving your photo." : "Saving your video.";

  if (kind === "photo") {
    playShutterSound();
    triggerShutterFlash();
  }

  let saved = false;
  try {
    await addMedia(kind, file);
    saved = true;
    galleryKind = kind;
    showPhotos.classList.toggle("is-active", kind === "photo");
    showVideos.classList.toggle("is-active", kind === "video");
    showPhotos.setAttribute("aria-pressed", String(kind === "photo"));
    showVideos.setAttribute("aria-pressed", String(kind === "video"));
    await loadMedia();
    cameraStatus.textContent = kind === "photo"
      ? `Photo saved (${currentCount("photo")} of ${PHOTO_LIMIT}).`
      : `Video saved (${currentCount("video")} of ${VIDEO_LIMIT}).`;
  } catch (error) {
    if (error?.name === "QuotaExceededError") {
      await refreshAfterQuota(kind);
    } else if (saved) {
      setStorageError("Your capture was saved, but the gallery could not be refreshed. Reload the page to see it.");
      cameraStatus.textContent = "Saved. Reload the page if it does not appear in the gallery.";
    } else {
      setCameraError(kind === "photo"
        ? "The photo could not be saved. Check available storage and try again."
        : "The video could not be saved. Check available storage and try again.");
      cameraStatus.textContent = "Capture failed to save.";
    }
  } finally {
    captureInProgress = false;
    updateQuotas();
  }
}

function openDeviceCamera() {
  if (!database || captureInProgress) return;
  const limit = activeKind === "photo" ? PHOTO_LIMIT : VIDEO_LIMIT;
  if (currentCount(activeKind) >= limit) {
    cameraStatus.textContent = activeKind === "photo"
      ? "Your 10-photo limit is full. Delete a photo to make room."
      : "Your 3-video limit is full. Delete a video to make room.";
    updateQuotas();
    return;
  }
  setCameraError("");
  const input = activeKind === "photo" ? photoInput : videoInput;
  input.value = "";
  input.click();
}

function setGalleryKind(kind) {
  galleryKind = kind;
  showPhotos.classList.toggle("is-active", kind === "photo");
  showVideos.classList.toggle("is-active", kind === "video");
  showPhotos.setAttribute("aria-pressed", String(kind === "photo"));
  showVideos.setAttribute("aria-pressed", String(kind === "video"));
  renderGallery();
}

function revokeObjectUrls() {
  objectUrls.forEach((url) => URL.revokeObjectURL(url));
  objectUrls = [];
  if (stageObjectUrl) {
    URL.revokeObjectURL(stageObjectUrl);
    stageObjectUrl = null;
  }
}

function fileExtension(type, kind) {
  if (kind === "photo") {
    if (type.includes("png")) return "png";
    if (type.includes("webp")) return "webp";
    return "jpg";
  }
  if (type.includes("mp4")) return "mp4";
  return "webm";
}

function renderGallery() {
  objectUrls.forEach((url) => URL.revokeObjectURL(url));
  objectUrls = [];
  galleryGrid.replaceChildren();
  const entries = media
    .filter((item) => item.kind === galleryKind)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty-gallery";
    const message = document.createElement("p");
    message.textContent = galleryKind === "photo"
      ? "No photos yet. Tap Take photo to capture with your phone."
      : "No videos yet. Choose Video above and tap Record video.";
    empty.append(message);
    galleryGrid.append(empty);
  }

  for (const item of entries) {
    const url = URL.createObjectURL(item.blob);
    objectUrls.push(url);
    const card = document.createElement("article");
    card.className = "media-card";
    card.setAttribute("aria-label", galleryKind === "photo" ? "Captured photo" : "Captured video");

    let preview;
    if (item.kind === "photo") {
      preview = document.createElement("img");
      preview.alt = "Photo captured in this Snapora session";
      preview.width = 720;
      preview.height = 960;
    } else {
      preview = document.createElement("video");
      preview.controls = true;
      preview.muted = true;
      preview.playsInline = true;
      preview.width = 720;
      preview.height = 960;
      preview.setAttribute("aria-label", "Captured video");
    }
    preview.className = item.kind === "photo"
      ? "media-card__preview media-card__preview--photo"
      : "media-card__preview";
    preview.src = url;

    const meta = document.createElement("div");
    meta.className = "media-card__meta";
    const label = document.createElement("label");
    label.className = "media-card__select";
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = selectedMedia.has(item.id);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedMedia.add(item.id);
      else selectedMedia.delete(item.id);
      updateSelection();
    });
    const selectionText = document.createElement("span");
    selectionText.textContent = "Select this capture";
    label.append(checkbox, selectionText);

    const saveLink = document.createElement("a");
    saveLink.className = "media-card__save";
    saveLink.href = url;
    saveLink.download = `snapora-${item.kind}-${item.id}.${fileExtension(item.blob.type || "", item.kind)}`;
    saveLink.textContent = item.kind === "photo" ? "Save photo" : "Save video";
    meta.append(label, saveLink);
    card.append(preview, meta);
    galleryGrid.append(card);
  }
  updateSelection();
}

function updateSelection() {
  const availableIds = new Set(media.map((item) => item.id));
  selectedMedia = new Set([...selectedMedia].filter((id) => availableIds.has(id)));
  deleteSelected.disabled = selectedMedia.size === 0;
  deleteSelected.textContent = selectedMedia.size
    ? `Delete selected (${selectedMedia.size})`
    : "Delete selected";
}

async function loadMedia() {
  const items = await storeRequest("readonly", (store) => store.getAll());
  media = items.filter((item) => item.sessionId === sessionId);
  updateQuotas();
  updateStagePreview();
  renderGallery();
}

async function removeSelected() {
  if (!selectedMedia.size) return;
  deleteSelected.disabled = true;
  const ids = [...selectedMedia];
  try {
    await Promise.all(ids.map((id) => storeRequest("readwrite", (store) => store.delete(id))));
    selectedMedia.clear();
    await loadMedia();
    galleryStatus.textContent = `${ids.length} capture${ids.length === 1 ? "" : "s"} deleted.`;
  } catch {
    galleryError.textContent = "Selected captures could not be deleted. Try again.";
    galleryError.hidden = false;
    deleteSelected.disabled = selectedMedia.size === 0;
  }
}

function setStorageError(message) {
  galleryError.textContent = message;
  galleryError.hidden = false;
  galleryStatus.textContent = "Your saved captures could not be loaded.";
}

async function refreshAfterQuota(kind) {
  try {
    await loadMedia();
  } catch (error) {
    setStorageError(error?.message || "Your saved captures could not be loaded.");
  }
  cameraStatus.textContent = kind === "photo"
    ? "Your 10-photo limit is full. Delete a photo to make room."
    : "Your 3-video limit is full. Delete a video to make room.";
}

photoMode.addEventListener("click", () => setMode("photo"));
videoMode.addEventListener("click", () => setMode("video"));
captureAction.addEventListener("click", openDeviceCamera);
photoInput.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  handleCapturedFile("photo", file);
});
videoInput.addEventListener("change", (event) => {
  const file = event.target.files?.[0];
  event.target.value = "";
  handleCapturedFile("video", file);
});
showPhotos.addEventListener("click", () => setGalleryKind("photo"));
showVideos.addEventListener("click", () => setGalleryKind("video"));
deleteSelected.addEventListener("click", removeSelected);

async function initialize() {
  try {
    sessionId = getSessionId();
    if (!window.indexedDB) throw new Error("This browser does not support local media storage.");
    database = await openDatabase();
    await loadMedia();
    cameraStatus.textContent = "Ready. Captures stay in this browser.";
    galleryStatus.textContent = media.length
      ? `${media.length} capture${media.length === 1 ? "" : "s"} saved in this session.`
      : "Your captures will appear here.";
  } catch (error) {
    setStorageError(error?.message || "Local storage is unavailable. Try another browser.");
    cameraStatus.textContent = "Local storage is unavailable.";
  }
  updateQuotas();
}

window.addEventListener("pagehide", revokeObjectUrls);

initialize();
