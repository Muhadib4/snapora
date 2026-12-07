import { adminBlobRequest, adminRequest, getApiBaseUrl, uploadParticipantMedia } from "./api";

const MIME_EXTENSIONS = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/heic": "heic",
  "image/heif": "heif",
  "image/avif": "avif",
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov",
  "video/3gpp": "3gp",
  "video/3gpp2": "3g2",
  "video/x-m4v": "m4v",
  "video/x-matroska": "mkv",
};

export function fileExtension(mimeType) {
  return MIME_EXTENSIONS[mimeType] || "bin";
}

export async function uploadPendingCaptures(repository, eventId, { force = false } = {}) {
  const pending = await repository.pendingUploads(eventId, force);
  const results = { uploaded: 0, pending: 0, rejected: 0 };

  for (const item of pending) {
    try {
      const mimeType = item.blob.type;
      const file = new File([item.blob], `snapora-${item.id}.${fileExtension(mimeType)}`, { type: mimeType });
      await uploadParticipantMedia({
        eventId,
        participantId: item.sessionId,
        captureId: item.id,
        kind: item.kind,
        file,
      });
      await repository.updateUpload(item.id, { status: "uploaded" });
      results.uploaded += 1;
    } catch (error) {
      const permanent = [400, 404, 409, 413, 415].includes(error.status)
        && error.code !== "CAPTURE_IN_PROGRESS";
      const status = permanent ? "rejected" : "pending";
      await repository.updateUpload(item.id, {
        status,
        error: error.message,
        retry: !permanent,
      });
      results[status] += 1;
    }
  }

  return results;
}

export async function loadAdminMediaBlob(token, mediaId, download = false) {
  const suffix = download ? "download" : "content";
  return adminBlobRequest(token, `/api/admin/media/${encodeURIComponent(mediaId)}/${suffix}`);
}

export async function createAdminMediaArchiveUrl(token, mediaIds) {
  const result = await adminRequest(token, "/api/admin/media/archive-link", {
    method: "POST",
    body: { mediaIds },
  });
  return `${getApiBaseUrl()}${result.url}`;
}

export async function createAdminMediaStreamUrl(token, mediaId, download = false) {
  const query = download ? "?download=1" : "";
  const result = await adminRequest(
    token,
    `/api/admin/media/${encodeURIComponent(mediaId)}/stream-link${query}`,
  );
  return `${getApiBaseUrl()}${result.url}`;
}
