const PHOTO_LIMIT = 10;
const VIDEO_LIMIT = 3;
const PHOTO_COOLDOWN_MS = 600;
const MAX_DIGITAL_ZOOM = 3;
const DATABASE_NAME = "snapora-captures";
const STORE_NAME = "media";

const PHOTO_FILTERS = [
  { id: "normal", label: "Normal", css: "none" },
  { id: "vintage", label: "Vintage", css: "sepia(0.36) contrast(1.06) brightness(0.97) saturate(0.88)" },
  { id: "mono", label: "Mono", css: "grayscale(1) contrast(1.1)" },
  { id: "cool", label: "Cool", css: "hue-rotate(12deg) saturate(1.08) brightness(1.02) contrast(1.03)" },
  { id: "warm", label: "Warm", css: "sepia(0.2) saturate(1.16) brightness(1.02)" },
  { id: "fade", label: "Fade", css: "contrast(0.84) brightness(1.08) saturate(0.82)" },
  { id: "clear", label: "Clear", css: "contrast(1.14) saturate(1.12) brightness(1.03)" },
];

const cameraPreview = document.querySelector("#camera-preview");
const cameraEmpty = document.querySelector("#camera-empty");
const cameraToggle = document.querySelector("#camera-toggle");
const cameraTools = document.querySelector("#camera-tools");
const cameraExit = document.querySelector("#camera-exit");
const cameraSwitch = document.querySelector("#camera-switch");
const liveView = document.querySelector("#live-view");
const cameraLiveStatus = document.querySelector("#camera-live-status");
const cameraStatus = document.querySelector("#camera-status");
const cameraError = document.querySelector("#camera-error");
const captureAction = document.querySelector("#capture-action");
const photoMode = document.querySelector("#photo-mode");
const videoMode = document.querySelector("#video-mode");
const aspectRatioControls = document.querySelector("#aspect-ratio-controls");
const shutterFlash = document.querySelector("#shutter-flash");
const zoomControls = document.querySelector("#zoom-controls");
const filterStrip = document.querySelector("#filter-strip");
const recordingIndicator = document.querySelector("#recording-indicator");
const galleryGrid = document.querySelector("#gallery-grid");
const galleryStatus = document.querySelector("#gallery-status");
const galleryError = document.querySelector("#storage-error");
const deleteSelected = document.querySelector("#delete-selected");
const showPhotos = document.querySelector("#show-photos");
const showVideos = document.querySelector("#show-videos");

let database;
let cameraStream;
let microphoneStream;
let recorder;
let recordingChunks = [];
let media = [];
let selectedMedia = new Set();
let activeKind = "photo";
let photoCaptureInProgress = false;
let photoCooldownUntil = 0;
let photoCooldownTimer = 0;
let galleryKind = "photo";
let objectUrls = [];
let sessionId;
let cameraFacingMode = "environment";
let cameraRequestId = 0;
let cameraImmersive = false;
let fullscreenWasEntered = false;
let photoRatio = { width: 9, height: 16 };
let activeFilterId = "normal";
let activeZoom = 1;
let digitalZoom = 1;
let hardwareZoomRange = null;
let ultrawideDeviceId = null;
let standardBackDeviceId = null;
let activeDeviceId = null;
let shutterAudioContext = null;
let shutterFlashTimer = 0;
const activePointers = new Map();
let pinchStartDistance = 0;
let pinchStartZoom = 1;

function getSessionId() {
  let sessionId = localStorage.getItem("snapora-session-id");
  if (!sessionId) {
    sessionId = crypto.randomUUID();
    localStorage.setItem("snapora-session-id", sessionId);
  }
  return sessionId;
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
  if (recorder?.state === "recording") {
    captureAction.textContent = "Stop video";
    captureAction.disabled = false;
  } else {
    captureAction.textContent = activeKind === "photo" ? "Take photo" : "Start video";
    const photoCooldownActive = photoCaptureInProgress || performance.now() < photoCooldownUntil;
    captureAction.disabled = !database || !cameraStream || full || photoCooldownActive;
  }
}

function setCameraError(message) {
  cameraError.textContent = message;
  cameraError.hidden = !message;
  syncCameraLiveStatus();
}

function syncCameraLiveStatus() {
  if (!cameraImmersive) {
    cameraLiveStatus.hidden = true;
    return;
  }
  const error = cameraError.hidden ? "" : cameraError.textContent;
  const status = cameraStatus.textContent;
  const isTransient = /^(Waiting for|Switching camera|Saving your photo|Photo saved|Recording video|Video saved|Video is not recording|The photo could not|The video could not|Your \d+-(photo|video) limit is full)/.test(status);
  cameraLiveStatus.textContent = error || status;
  cameraLiveStatus.hidden = !error && !isTransient;
}

function describeCameraError(error) {
  if (!window.isSecureContext) {
    return "Camera access needs a secure connection. Open Snapora over HTTPS and try again.";
  }
  if (!navigator.mediaDevices?.getUserMedia) {
    return "This browser does not support camera access. Try a current browser.";
  }
  if (error?.name === "NotAllowedError" || error?.name === "PermissionDeniedError") {
    return "Camera access was blocked. Allow camera access in your browser settings, then try again.";
  }
  if (error?.name === "NotFoundError" || error?.name === "DevicesNotFoundError") {
    return "No camera was found on this device. Connect a camera or use another device.";
  }
  if (error?.name === "OverconstrainedError" || error?.name === "ConstraintNotSatisfiedError") {
    return "A compatible camera could not be found. Try switching cameras or use another device.";
  }
  if (error?.name === "NotReadableError" || error?.name === "TrackStartError") {
    return "The camera is in use by another app. Close that app and try again.";
  }
  return "The camera could not start. Check your browser permissions and try again.";
}

function enterCameraMode() {
  if (!window.matchMedia("(max-width: 760px)").matches) return;

  cameraImmersive = true;
  document.body.classList.add("is-camera-immersive");
  updateCameraFrameSize();
  syncCameraLiveStatus();
  if (!document.fullscreenEnabled || !document.documentElement.requestFullscreen) return;

  try {
    const request = document.documentElement.requestFullscreen();
    request?.catch(() => {});
  } catch {
    // CSS fullscreen remains available when the browser rejects the native request.
  }
}

function leaveCameraMode() {
  cameraImmersive = false;
  document.body.classList.remove("is-camera-immersive");
  syncCameraLiveStatus();
  updateCameraFrameSize();
  if (document.fullscreenElement && document.exitFullscreen) {
    const request = document.exitFullscreen();
    request?.catch(() => {});
  }
}

function updateCameraFrameSize() {
  const viewportHeight = window.visualViewport?.height || window.innerHeight;
  const immersive = document.body.classList.contains("is-camera-immersive");
  const panel = liveView.parentElement;
  const panelStyles = window.getComputedStyle(panel);
  const padLeft = parseFloat(panelStyles.paddingLeft) || 0;
  const padRight = parseFloat(panelStyles.paddingRight) || 0;
  const padTop = parseFloat(panelStyles.paddingTop) || 0;
  const padBottom = parseFloat(panelStyles.paddingBottom) || 0;
  const maxFrameWidth = Math.max(0, panel.clientWidth - padLeft - padRight);

  let maxFrameHeight;
  if (immersive) {
    const controls = panel.querySelector(".camera-panel__controls");
    const controlsHeight = controls ? controls.offsetHeight : 0;
    const gap = parseFloat(panelStyles.rowGap || panelStyles.gap) || 12;
    maxFrameHeight = Math.max(120, viewportHeight - padTop - padBottom - controlsHeight - gap);
  } else {
    maxFrameHeight = Math.min(viewportHeight * 0.62, 620);
  }

  const ratio = photoRatio.width / photoRatio.height;
  liveView.style.setProperty("--camera-frame-width", `${Math.min(maxFrameWidth, maxFrameHeight * ratio)}px`);
}

async function requestBestResolution(track) {
  const capabilities = track.getCapabilities?.();
  if (!capabilities?.width?.max || !capabilities?.height?.max || !track.applyConstraints) return "";

  const width = Math.min(capabilities.width.max, 3840);
  const height = Math.min(capabilities.height.max, 2160);
  try {
    await track.applyConstraints({
      width: { ideal: width },
      height: { ideal: height },
    });
    const settings = track.getSettings?.();
    return settings?.width && settings?.height ? "" : "Using the camera's current supported resolution. ";
  } catch {
    return "Using the camera's current supported resolution. ";
  }
}

async function openCamera(facingMode, requestId, preferredDeviceId = null) {
  const videoConstraints = preferredDeviceId
    ? {
        deviceId: { exact: preferredDeviceId },
        width: { ideal: 3840 },
        height: { ideal: 2160 },
      }
    : {
        facingMode: { ideal: facingMode },
        width: { ideal: 3840 },
        height: { ideal: 2160 },
      };
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: videoConstraints,
  });
  if (requestId !== cameraRequestId) {
    stream.getTracks().forEach((track) => track.stop());
    return false;
  }

  const track = stream.getVideoTracks()[0];
  if (!track) {
    stream.getTracks().forEach((item) => item.stop());
    const error = new Error("No video camera track is available.");
    error.name = "NotFoundError";
    throw error;
  }
  const actualFacingMode = track.getSettings?.().facingMode;
  if (actualFacingMode && actualFacingMode !== facingMode) {
    stream.getTracks().forEach((item) => item.stop());
    const error = new Error("The requested camera is not available.");
    error.name = "NotFoundError";
    throw error;
  }

  cameraStream = stream;
  cameraFacingMode = facingMode;
  const resolutionNote = await requestBestResolution(track);
  if (requestId !== cameraRequestId) {
    stream.getTracks().forEach((item) => item.stop());
    cameraStream = null;
    return false;
  }
  cameraPreview.srcObject = stream;
  cameraPreview.hidden = false;
  cameraEmpty.hidden = true;
  await cameraPreview.play();
  if (requestId !== cameraRequestId) {
    stream.getTracks().forEach((item) => item.stop());
    cameraStream = null;
    cameraPreview.srcObject = null;
    return false;
  }

  cameraTools.hidden = false;
  cameraSwitch.disabled = false;
  cameraToggle.textContent = "Turn camera off";
  cameraStatus.textContent = `${resolutionNote}Camera is ready. Choose photo or video.`;
  setCameraError("");
  await configureZoomForStream(stream, preferredDeviceId);
  syncPreviewFilter();
  refreshFilterThumbnails();
  updateQuotas();
  return true;
}

async function startCamera() {
  cameraToggle.disabled = true;
  cameraStatus.textContent = "Waiting for camera permission.";
  setCameraError("");
  enterCameraMode();
  cameraTools.hidden = false;
  cameraSwitch.disabled = true;
  const requestId = ++cameraRequestId;

  try {
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      throw new Error("Secure camera access is unavailable.");
    }
    await openCamera(cameraFacingMode, requestId);
  } catch (error) {
    if (requestId !== cameraRequestId) return;
    cameraStream?.getTracks().forEach((track) => track.stop());
    cameraStream = null;
    cameraPreview.srcObject = null;
    cameraPreview.hidden = true;
    cameraEmpty.hidden = false;
    cameraTools.hidden = true;
    cameraToggle.textContent = "Allow camera";
    cameraStatus.textContent = "Camera is off.";
    leaveCameraMode();
    setCameraError(describeCameraError(error));
  } finally {
    if (requestId === cameraRequestId) cameraToggle.disabled = false;
  }
}

async function switchCamera() {
  if (!cameraStream || recorder?.state === "recording") return;
  const nextFacingMode = cameraFacingMode === "environment" ? "user" : "environment";
  cameraSwitch.disabled = true;
  captureAction.disabled = true;
  cameraStatus.textContent = "Switching camera.";
  setCameraError("");
  cameraStream.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraPreview.srcObject = null;
  const requestId = ++cameraRequestId;

  try {
    await openCamera(nextFacingMode, requestId);
  } catch (error) {
    if (requestId !== cameraRequestId) return;
    cameraPreview.hidden = true;
    cameraEmpty.hidden = false;
    cameraTools.hidden = true;
    cameraToggle.textContent = "Allow camera";
    cameraStatus.textContent = "Camera is off.";
    leaveCameraMode();
    setCameraError(describeCameraError(error));
  } finally {
    if (requestId === cameraRequestId) {
      cameraSwitch.disabled = false;
      updateQuotas();
    }
  }
}

function stopCamera() {
  cameraRequestId += 1;
  cameraToggle.disabled = false;
  cameraSwitch.disabled = true;
  if (recorder?.state === "recording") recorder.stop();
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  if (microphoneStream) {
    microphoneStream.getTracks().forEach((track) => track.stop());
    microphoneStream = null;
  }
  cameraPreview.srcObject = null;
  cameraPreview.hidden = true;
  cameraEmpty.hidden = false;
  cameraTools.hidden = true;
  resetZoomState();
  cameraToggle.textContent = "Allow camera";
  cameraStatus.textContent = "Camera is off. Tap Allow camera when you are ready.";
  leaveCameraMode();
  updateQuotas();
}

function setMode(kind) {
  if (recorder?.state === "recording") return;
  activeKind = kind;
  photoMode.classList.toggle("is-active", kind === "photo");
  videoMode.classList.toggle("is-active", kind === "video");
  photoMode.setAttribute("aria-pressed", String(kind === "photo"));
  videoMode.setAttribute("aria-pressed", String(kind === "video"));
  aspectRatioControls.hidden = kind !== "photo";
  filterStrip.hidden = kind !== "photo";
  syncPreviewFilter();
  updateCameraFrameSize();
  updateQuotas();
}

function setPhotoRatio(button) {
  const [width, height] = button.dataset.ratio.split(":").map(Number);
  photoRatio = { width, height };
  liveView.style.setProperty("--camera-aspect", `${width} / ${height}`);
  updateCameraFrameSize();
  aspectRatioControls.querySelectorAll(".ratio-button").forEach((option) => {
    const selected = option === button;
    option.classList.toggle("is-active", selected);
    option.setAttribute("aria-pressed", String(selected));
  });
}

function currentFilter() {
  return PHOTO_FILTERS.find((item) => item.id === activeFilterId) || PHOTO_FILTERS[0];
}

function syncPreviewFilter() {
  cameraPreview.style.filter = activeKind === "photo" ? currentFilter().css : "none";
}

function renderFilterStrip() {
  if (!filterStrip) return;
  filterStrip.replaceChildren();
  for (const filter of PHOTO_FILTERS) {
    const button = document.createElement("button");
    button.type = "button";
    button.className = `filter-chip${filter.id === activeFilterId ? " is-active" : ""}`;
    button.dataset.filter = filter.id;
    button.setAttribute("aria-pressed", String(filter.id === activeFilterId));

    const thumb = document.createElement("span");
    thumb.className = "filter-chip__thumb";
    thumb.setAttribute("aria-hidden", "true");
    thumb.style.filter = filter.css;

    const name = document.createElement("span");
    name.className = "filter-chip__name";
    name.textContent = filter.label;

    button.append(thumb, name);
    filterStrip.append(button);
  }
}

function refreshFilterThumbnails() {
  if (!filterStrip || !cameraPreview.videoWidth || !cameraPreview.videoHeight) return;
  const size = 72;
  const side = Math.min(cameraPreview.videoWidth, cameraPreview.videoHeight);
  const sx = (cameraPreview.videoWidth - side) / 2;
  const sy = (cameraPreview.videoHeight - side) / 2;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) return;
  context.drawImage(cameraPreview, sx, sy, side, side, 0, 0, size, size);
  const dataUrl = canvas.toDataURL("image/jpeg", 0.72);
  filterStrip.querySelectorAll(".filter-chip__thumb").forEach((thumb) => {
    thumb.style.backgroundImage = `url("${dataUrl}")`;
  });
}

function setPhotoFilter(filterId) {
  if (!PHOTO_FILTERS.some((item) => item.id === filterId)) return;
  activeFilterId = filterId;
  filterStrip?.querySelectorAll(".filter-chip").forEach((button) => {
    const selected = button.dataset.filter === filterId;
    button.classList.toggle("is-active", selected);
    button.setAttribute("aria-pressed", String(selected));
  });
  syncPreviewFilter();
}

function resetZoomState() {
  activeZoom = 1;
  digitalZoom = 1;
  hardwareZoomRange = null;
  ultrawideDeviceId = null;
  standardBackDeviceId = null;
  activeDeviceId = null;
  activePointers.clear();
  pinchStartDistance = 0;
  liveView.classList.remove("has-zoom");
  liveView.style.setProperty("--camera-digital-zoom", "1");
  if (zoomControls) zoomControls.hidden = true;
}

function updateZoomButtons() {
  if (!zoomControls) return;
  zoomControls.querySelectorAll(".zoom-button").forEach((button) => {
    const preset = Number(button.dataset.zoom);
    const active = Math.abs(activeZoom - preset) < 0.08;
    button.classList.toggle("is-active", active);
    button.setAttribute("aria-pressed", String(active));
  });
}

async function detectUltrawideDevice(currentDeviceId) {
  if (cameraFacingMode !== "environment" || !navigator.mediaDevices?.enumerateDevices) return null;
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    const match = devices.find(
      (device) =>
        device.kind === "videoinput" &&
        device.deviceId &&
        device.deviceId !== currentDeviceId &&
        /ultra\s*-?\s*wide|0\.6|0\.5|wide\s*angle/i.test(device.label || ""),
    );
    return match?.deviceId || null;
  } catch {
    return null;
  }
}

async function configureZoomForStream(stream, preferredDeviceId) {
  const track = stream.getVideoTracks()[0];
  const caps = track?.getCapabilities?.();
  hardwareZoomRange =
    caps?.zoom && typeof caps.zoom.min === "number" && typeof caps.zoom.max === "number"
      ? caps.zoom
      : null;
  activeDeviceId = track?.getSettings?.()?.deviceId || null;

  if (!preferredDeviceId) {
    standardBackDeviceId = cameraFacingMode === "environment" ? activeDeviceId : null;
    ultrawideDeviceId = await detectUltrawideDevice(activeDeviceId);
  }

  const supportsUltrawide = Boolean(
    (hardwareZoomRange && hardwareZoomRange.min <= 0.6) ||
      (cameraFacingMode === "environment" && ultrawideDeviceId),
  );

  const btn06 = zoomControls?.querySelector('[data-zoom="0.6"]');
  if (btn06) {
    btn06.disabled = !supportsUltrawide;
    btn06.title = supportsUltrawide ? "0.6x ultra-wide" : "Ultra-wide camera unavailable";
    btn06.setAttribute(
      "aria-label",
      supportsUltrawide ? "0.6x ultra-wide zoom" : "0.6x ultra-wide unavailable on this camera",
    );
  }

  activeZoom = activeDeviceId && activeDeviceId === ultrawideDeviceId ? 0.6 : 1;
  digitalZoom = 1;
  liveView.style.setProperty("--camera-digital-zoom", "1");
  liveView.classList.add("has-zoom");
  if (zoomControls) zoomControls.hidden = false;
  updateZoomButtons();
}

async function switchCameraDevice(deviceId) {
  if (!cameraStream || recorder?.state === "recording") return;
  cameraStream.getTracks().forEach((track) => track.stop());
  cameraStream = null;
  cameraPreview.srcObject = null;
  const requestId = ++cameraRequestId;
  try {
    await openCamera(cameraFacingMode, requestId, deviceId);
  } catch (error) {
    if (requestId !== cameraRequestId) return;
    if (deviceId === ultrawideDeviceId) {
      ultrawideDeviceId = null;
      const btn06 = zoomControls?.querySelector('[data-zoom="0.6"]');
      if (btn06) {
        btn06.disabled = true;
        btn06.title = "Ultra-wide camera unavailable";
        btn06.setAttribute("aria-label", "0.6x ultra-wide unavailable on this camera");
      }
      if (standardBackDeviceId) {
        try {
          await openCamera(cameraFacingMode, requestId, standardBackDeviceId);
          return;
        } catch {
          // Fall through to standard error reporting if reopening also fails.
        }
      }
    }
    setCameraError(describeCameraError(error));
  }
}

function setZoom(targetZoom, { fromPinch = false } = {}) {
  if (!cameraStream) return;
  const supportsUltrawide = Boolean(
    (hardwareZoomRange && hardwareZoomRange.min <= 0.6) ||
      (cameraFacingMode === "environment" && ultrawideDeviceId),
  );
  const minZoom = hardwareZoomRange && hardwareZoomRange.min < 1
    ? hardwareZoomRange.min
    : supportsUltrawide
      ? 0.6
      : 1;
  const maxZoom = Math.max(MAX_DIGITAL_ZOOM, hardwareZoomRange?.max || 1);
  const clamped = Math.min(maxZoom, Math.max(minZoom, targetZoom));

  if (!fromPinch && clamped <= 0.6 && ultrawideDeviceId && (!hardwareZoomRange || hardwareZoomRange.min > 0.6)) {
    if (activeDeviceId !== ultrawideDeviceId) {
      switchCameraDevice(ultrawideDeviceId);
      return;
    }
  } else if (!fromPinch && clamped >= 1 && activeDeviceId === ultrawideDeviceId && standardBackDeviceId) {
    switchCameraDevice(standardBackDeviceId);
    return;
  }

  const track = cameraStream.getVideoTracks()[0];
  if (hardwareZoomRange && track?.applyConstraints) {
    const hwTarget = Math.min(Math.max(clamped, hardwareZoomRange.min), hardwareZoomRange.max);
    track.applyConstraints({ advanced: [{ zoom: hwTarget }] }).catch(() => {});
    digitalZoom = clamped > hwTarget ? clamped / hwTarget : 1;
  } else {
    digitalZoom = Math.max(1, clamped);
  }

  activeZoom = clamped;
  liveView.style.setProperty("--camera-digital-zoom", String(digitalZoom));
  updateZoomButtons();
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
    // Audio feedback is optional and must never block capture.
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

function cropDimensions(width, height, targetRatio, zoom = 1) {
  let cropWidth = width;
  let cropHeight = height;
  if (width / height > targetRatio) cropWidth = height * targetRatio;
  else cropHeight = width / targetRatio;
  const safeZoom = Math.max(1, zoom);
  cropWidth /= safeZoom;
  cropHeight /= safeZoom;
  return {
    x: (width - cropWidth) / 2,
    y: (height - cropHeight) / 2,
    width: cropWidth,
    height: cropHeight,
  };
}

function canvasToJpeg(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob?.type === "image/jpeg") resolve(blob);
      else reject(new Error("The photo could not be created as a JPEG."));
    }, "image/jpeg", 0.96);
  });
}

function supportsCanvasFilter(context) {
  if (!("filter" in context)) return false;
  try {
    context.filter = "grayscale(1)";
    const supported = context.filter === "grayscale(1)";
    context.filter = "none";
    return supported;
  } catch {
    return false;
  }
}

function applyPixelFilterFallback(context, width, height, filterCss) {
  if (!filterCss || filterCss === "none") return;
  try {
    const imageData = context.getImageData(0, 0, width, height);
    const data = imageData.data;
    const isMono = filterCss.includes("grayscale(1)");
    const isVintage = filterCss.includes("sepia(0.36)");
    const isWarm = filterCss.includes("sepia(0.2)");
    const isCool = filterCss.includes("hue-rotate");
    const isFade = filterCss.includes("contrast(0.84)");
    const isClear = filterCss.includes("contrast(1.14)");

    for (let i = 0; i < data.length; i += 4) {
      let r = data[i];
      let g = data[i + 1];
      let b = data[i + 2];

      if (isMono) {
        const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        r = g = b = (lum - 128) * 1.1 + 128;
      } else if (isVintage) {
        const nr = r * 0.8 + g * 0.24 + b * 0.07;
        const ng = r * 0.14 + g * 0.76 + b * 0.06;
        const nb = r * 0.1 + g * 0.18 + b * 0.54;
        r = (nr - 128) * 1.06 + 125;
        g = (ng - 128) * 1.06 + 123;
        b = (nb - 128) * 1.06 + 118;
      } else if (isWarm) {
        r *= 1.08;
        g *= 1.02;
        b *= 0.92;
      } else if (isCool) {
        r *= 0.94;
        g *= 1.01;
        b *= 1.08;
      } else if (isFade) {
        r = (r - 128) * 0.84 + 138;
        g = (g - 128) * 0.84 + 138;
        b = (b - 128) * 0.84 + 138;
      } else if (isClear) {
        r = (r - 128) * 1.14 + 132;
        g = (g - 128) * 1.14 + 132;
        b = (b - 128) * 1.14 + 132;
      }

      data[i] = Math.min(255, Math.max(0, r));
      data[i + 1] = Math.min(255, Math.max(0, g));
      data[i + 2] = Math.min(255, Math.max(0, b));
    }
    context.putImageData(imageData, 0, 0);
  } catch {
    // Never fail photo capture if pixel fallback is unsupported.
  }
}

async function cropToJpeg(source, width, height, targetRatio, filterCss = "none", zoom = 1) {
  const crop = cropDimensions(width, height, targetRatio, zoom);
  const outputWidth = Math.max(1, Math.floor(crop.width));
  const outputHeight = Math.max(1, Math.floor(crop.height));
  const canvas = document.createElement("canvas");
  canvas.width = outputWidth;
  canvas.height = outputHeight;
  const context = canvas.getContext("2d", { alpha: false });
  if (!context) throw new Error("Photo capture is unavailable.");
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = "high";
  const useCanvasFilter = supportsCanvasFilter(context);
  if (useCanvasFilter) context.filter = filterCss || "none";
  context.drawImage(
    source,
    crop.x,
    crop.y,
    crop.width,
    crop.height,
    0,
    0,
    outputWidth,
    outputHeight,
  );
  if (!useCanvasFilter && filterCss && filterCss !== "none") {
    applyPixelFilterFallback(context, outputWidth, outputHeight, filterCss);
  }
  return canvasToJpeg(canvas);
}

async function cropStillPhoto(blob, previewRatio, targetRatio, filterCss, zoom) {
  if (window.createImageBitmap) {
    try {
      const bitmap = await createImageBitmap(blob, { imageOrientation: "from-image" });
      try {
        if (Math.abs(bitmap.width / bitmap.height - previewRatio) > 0.02) return null;
        return await cropToJpeg(bitmap, bitmap.width, bitmap.height, targetRatio, filterCss, zoom);
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (error?.name === "SecurityError") throw error;
    }
  }

  const url = URL.createObjectURL(blob);
  try {
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error("The camera photo could not be decoded."));
      image.src = url;
    });
    if (Math.abs(image.naturalWidth / image.naturalHeight - previewRatio) > 0.02) return null;
    return await cropToJpeg(image, image.naturalWidth, image.naturalHeight, targetRatio, filterCss, zoom);
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function capturePhotoBlob(targetRatio, filterCss, zoom, useStillCapture) {
  const track = cameraStream?.getVideoTracks()[0];
  if (useStillCapture && track && window.ImageCapture) {
    try {
      const photo = await new ImageCapture(track).takePhoto();
      if (!photo?.type.startsWith("image/")) throw new Error("Still photo capture returned no image.");
      const previewRatio = cameraPreview.videoWidth / cameraPreview.videoHeight;
      const croppedPhoto = await cropStillPhoto(photo, previewRatio, targetRatio, filterCss, zoom);
      if (croppedPhoto) return croppedPhoto;
    } catch {
      if (cameraPreview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) throw new Error("The camera photo could not be captured.");
    }
  }

  const width = cameraPreview.videoWidth;
  const height = cameraPreview.videoHeight;
  if (!width || !height) throw new Error("The camera preview is not ready yet.");
  return cropToJpeg(cameraPreview, width, height, targetRatio, filterCss, zoom);
}

function schedulePhotoCooldownUnlock() {
  window.clearTimeout(photoCooldownTimer);
  photoCooldownTimer = 0;
  const remaining = photoCooldownUntil - performance.now();
  if (remaining <= 0) return;
  photoCooldownTimer = window.setTimeout(() => {
    photoCooldownTimer = 0;
    if (performance.now() < photoCooldownUntil) {
      schedulePhotoCooldownUnlock();
      return;
    }
    updateQuotas();
  }, Math.ceil(remaining));
}

async function takePhoto() {
  if (photoCaptureInProgress || performance.now() < photoCooldownUntil) return;
  if (!cameraStream || cameraPreview.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    cameraStatus.textContent = "The camera preview is not ready yet. Wait a moment and try again.";
    return;
  }
  if (currentCount("photo") >= PHOTO_LIMIT) {
    cameraStatus.textContent = "Your 10-photo limit is full. Delete a photo to make room.";
    updateQuotas();
    return;
  }

  captureAction.disabled = true;
  photoCaptureInProgress = true;
  photoCooldownUntil = performance.now() + PHOTO_COOLDOWN_MS;
  const targetRatio = photoRatio.width / photoRatio.height;
  const filterCss = currentFilter().css;
  const zoomAtTap = digitalZoom;
  const useStillCapture = zoomAtTap <= 1 && Math.abs(activeZoom - 1) < 0.01;
  playShutterSound();
  triggerShutterFlash();
  cameraStatus.textContent = "Saving your photo.";
  setCameraError("");
  let captured = false;
  let saved = false;
  try {
    const blob = await capturePhotoBlob(targetRatio, filterCss, zoomAtTap, useStillCapture);
    captured = true;
    await addMedia("photo", blob);
    saved = true;
    await loadMedia();
    cameraStatus.textContent = `Photo saved. ${currentCount("photo")} of ${PHOTO_LIMIT} photos used.`;
  } catch (error) {
    if (error?.name === "QuotaExceededError") {
      await refreshAfterQuota("photo");
    } else if (saved) {
      setStorageError("Your photo was saved, but the gallery could not be refreshed. Reload the page to see it.");
      cameraStatus.textContent = "Photo saved. Reload the page if it does not appear in the gallery.";
    } else if (!captured) {
      cameraStatus.textContent = "The photo could not be captured. Wait for the preview and try again.";
    } else {
      cameraStatus.textContent = "The photo could not be saved. Check available browser storage and try again.";
    }
  } finally {
    photoCaptureInProgress = false;
    schedulePhotoCooldownUnlock();
    updateQuotas();
  }
}

function supportedVideoType() {
  if (!window.MediaRecorder) return "";
  return [
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
    "video/mp4",
  ].find((type) => MediaRecorder.isTypeSupported(type)) || "";
}

async function startRecording() {
  if (!cameraStream) return;
  if (currentCount("video") >= VIDEO_LIMIT) {
    cameraStatus.textContent = "Your 3-video limit is full. Delete a video to make room.";
    updateQuotas();
    return;
  }
  if (!window.MediaRecorder) {
    setCameraError("Video recording is not supported by this browser. You can still take photos.");
    return;
  }

  captureAction.disabled = true;
  cameraStatus.textContent = "Waiting for microphone permission.";
  setCameraError("");
  try {
    microphoneStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    const stream = new MediaStream([
      ...cameraStream.getVideoTracks(),
      ...microphoneStream.getAudioTracks(),
    ]);
    const type = supportedVideoType();
    recorder = type ? new MediaRecorder(stream, { mimeType: type }) : new MediaRecorder(stream);
    recordingChunks = [];
    recorder.addEventListener("dataavailable", (event) => {
      if (event.data.size) recordingChunks.push(event.data);
    });
    recorder.addEventListener("stop", saveRecording, { once: true });
    recorder.start();
    recordingIndicator.hidden = false;
    cameraStatus.textContent = "Recording video. Tap Stop video when you are done.";
    updateQuotas();
  } catch (error) {
    if (microphoneStream) microphoneStream.getTracks().forEach((track) => track.stop());
    microphoneStream = null;
    recorder = null;
    setCameraError(error?.name === "NotAllowedError"
      ? "Microphone access was blocked. Allow microphone access to record video, then try again."
      : "Video could not start. Check camera and microphone access, then try again.");
    cameraStatus.textContent = "Video is not recording.";
    updateQuotas();
  }
}

async function saveRecording() {
  recordingIndicator.hidden = true;
  if (microphoneStream) {
    microphoneStream.getTracks().forEach((track) => track.stop());
    microphoneStream = null;
  }
  const activeRecorder = recorder;
  recorder = null;
  if (!recordingChunks.length) {
    cameraStatus.textContent = "No video was recorded. Try again when ready.";
    updateQuotas();
    return;
  }

  const blob = new Blob(recordingChunks, { type: activeRecorder?.mimeType || "video/webm" });
  recordingChunks = [];
  if (currentCount("video") >= VIDEO_LIMIT) {
    cameraStatus.textContent = "Your 3-video limit is full. Delete a video to make room.";
    updateQuotas();
    return;
  }
  try {
    await addMedia("video", blob);
    await loadMedia();
    cameraStatus.textContent = `Video saved. ${currentCount("video")} of ${VIDEO_LIMIT} videos used.`;
  } catch (error) {
    if (error?.name === "QuotaExceededError") {
      await refreshAfterQuota("video");
    } else {
      cameraStatus.textContent = "The video could not be saved. Check available browser storage and try again.";
    }
  }
  updateQuotas();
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
}

function renderGallery() {
  revokeObjectUrls();
  galleryGrid.replaceChildren();
  const entries = media
    .filter((item) => item.kind === galleryKind)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  if (!entries.length) {
    const empty = document.createElement("div");
    empty.className = "empty-gallery";
    const message = document.createElement("p");
    message.textContent = galleryKind === "photo"
      ? "No photos yet. Allow camera access and take your first photo."
      : "No videos yet. Choose Video above and start recording when you are ready.";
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
    saveLink.download = `snapora-${item.kind}-${item.id}.${fileExtension(item.blob.type, item.kind)}`;
    saveLink.textContent = item.kind === "photo" ? "Save photo" : "Save video";
    meta.append(label, saveLink);
    card.append(preview, meta);
    galleryGrid.append(card);
  }
  updateSelection();
}

function fileExtension(type, kind) {
  if (kind === "photo") return "jpg";
  if (type.includes("mp4")) return "mp4";
  return "webm";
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
    galleryStatus.textContent = `${ids.length} capture${ids.length === 1 ? "" : "s"} deleted. You can capture again.`;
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

cameraToggle.addEventListener("click", () => {
  if (cameraStream) stopCamera();
  else startCamera();
});

cameraExit.addEventListener("click", stopCamera);
cameraSwitch.addEventListener("click", switchCamera);
photoMode.addEventListener("click", () => setMode("photo"));
videoMode.addEventListener("click", () => setMode("video"));
aspectRatioControls.addEventListener("click", (event) => {
  const button = event.target.closest(".ratio-button");
  if (button) setPhotoRatio(button);
});
zoomControls?.addEventListener("click", (event) => {
  const button = event.target.closest(".zoom-button");
  if (button && !button.disabled) setZoom(Number(button.dataset.zoom));
});
filterStrip?.addEventListener("click", (event) => {
  const button = event.target.closest(".filter-chip");
  if (button) setPhotoFilter(button.dataset.filter);
});

function pointerDistance(a, b) {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

liveView.addEventListener("pointerdown", (event) => {
  if (!cameraStream || event.target.closest("button, a, input, .camera-tools, .zoom-controls")) return;
  activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (activePointers.size === 2) {
    const [first, second] = [...activePointers.values()];
    pinchStartDistance = pointerDistance(first, second);
    pinchStartZoom = activeZoom;
  }
});

liveView.addEventListener("pointermove", (event) => {
  if (!activePointers.has(event.pointerId)) return;
  activePointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (activePointers.size === 2 && pinchStartDistance > 0) {
    const [first, second] = [...activePointers.values()];
    const currentDistance = pointerDistance(first, second);
    setZoom(pinchStartZoom * (currentDistance / pinchStartDistance), { fromPinch: true });
  }
});

function releasePointer(event) {
  activePointers.delete(event.pointerId);
  if (activePointers.size < 2) pinchStartDistance = 0;
}

liveView.addEventListener("pointerup", releasePointer);
liveView.addEventListener("pointercancel", releasePointer);
captureAction.addEventListener("click", () => {
  if (recorder?.state === "recording") recorder.stop();
  else if (activeKind === "photo") takePhoto();
  else startRecording();
});
showPhotos.addEventListener("click", () => setGalleryKind("photo"));
showVideos.addEventListener("click", () => setGalleryKind("video"));
deleteSelected.addEventListener("click", removeSelected);

document.addEventListener("fullscreenchange", () => {
  if (document.fullscreenElement && cameraImmersive) {
    fullscreenWasEntered = true;
    updateCameraFrameSize();
  } else if (document.fullscreenElement && !cameraImmersive) {
    document.exitFullscreen?.().catch(() => {});
  } else if (!document.fullscreenElement && fullscreenWasEntered) {
    fullscreenWasEntered = false;
    cameraImmersive = false;
    document.body.classList.remove("is-camera-immersive");
    syncCameraLiveStatus();
    updateCameraFrameSize();
  }
});

const cameraStatusObserver = new MutationObserver(syncCameraLiveStatus);
cameraStatusObserver.observe(cameraStatus, { childList: true, characterData: true, subtree: true });

window.addEventListener("resize", updateCameraFrameSize);
window.visualViewport?.addEventListener("resize", updateCameraFrameSize);

async function initialize() {
  renderFilterStrip();
  try {
    sessionId = getSessionId();
    if (!window.indexedDB) throw new Error("This browser does not support local media storage.");
    database = await openDatabase();
    await loadMedia();
    galleryStatus.textContent = media.length
      ? `${media.length} capture${media.length === 1 ? "" : "s"} saved in this session.`
      : "Your captures will appear here.";
  } catch (error) {
    setStorageError(error?.message || "Local storage is unavailable. Try another browser.");
    cameraToggle.disabled = true;
  }
  updateCameraFrameSize();
  updateQuotas();
}

window.addEventListener("pagehide", () => {
  if (recorder?.state === "recording") recorder.stop();
  stopCamera();
  revokeObjectUrls();
});

initialize();
