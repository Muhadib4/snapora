const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || "").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
  }
}

async function request(path, { token, body, headers = {}, method = "GET", signal } = {}) {
  if (!API_BASE_URL) {
    throw new ApiError("The Snapora API URL is not configured. Set VITE_API_BASE_URL and restart the frontend.", 0, "API_NOT_CONFIGURED");
  }
  const requestHeaders = new Headers(headers);
  if (token) requestHeaders.set("Authorization", `Bearer ${token}`);
  const isFormData = body instanceof FormData;
  if (body !== undefined && !isFormData && !requestHeaders.has("Content-Type")) {
    requestHeaders.set("Content-Type", "application/json");
    body = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers: requestHeaders,
      body,
      signal,
    });
  } catch {
    throw new ApiError("The Snapora API is unavailable. Check the organizer laptop or network connection.", 0, "API_UNAVAILABLE");
  }
  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    throw new ApiError(
      payload?.error?.message || "The request could not be completed.",
      response.status,
      payload?.error?.code || "REQUEST_FAILED",
    );
  }
  return payload;
}

export function getApiBaseUrl() {
  return API_BASE_URL;
}

export function apiRequest(path, options) {
  return request(path, options);
}

export function adminRequest(token, path, options = {}) {
  return request(path, { ...options, token });
}

export async function adminBlobRequest(token, path, { method = "GET", body } = {}) {
  if (!API_BASE_URL) {
    throw new ApiError("The Snapora API URL is not configured. Set VITE_API_BASE_URL and restart the frontend.", 0, "API_NOT_CONFIGURED");
  }
  const headers = { Authorization: `Bearer ${token}` };
  let requestBody;
  if (body !== undefined) {
    headers["Content-Type"] = "application/json";
    requestBody = JSON.stringify(body);
  }
  let response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      method,
      headers,
      body: requestBody,
    });
  } catch {
    throw new ApiError("The Snapora API is unavailable. Check the organizer laptop or network connection.", 0, "API_UNAVAILABLE");
  }
  if (!response.ok) {
    const payload = await response.json().catch(() => null);
    const error = new ApiError(
      payload?.error?.message || "The media request could not be completed.",
      response.status,
      payload?.error?.code || "REQUEST_FAILED",
    );
    if (response.status === 401) window.dispatchEvent(new Event("snapora:admin-unauthorized"));
    throw error;
  }
  return response.blob();
}

export async function validateParticipantEvent(eventId) {
  return apiRequest(`/api/public/events/${encodeURIComponent(eventId)}`);
}

export async function uploadParticipantMedia({ eventId, participantId, captureId, kind, file }) {
  const body = new FormData();
  body.append("file", file, file.name || `capture.${kind === "photo" ? "jpg" : "mp4"}`);
  return request(`/api/public/events/${encodeURIComponent(eventId)}/media`, {
    method: "POST",
    headers: {
      "X-Participant-Id": participantId,
      "X-Capture-Id": captureId,
      "X-Media-Kind": kind,
    },
    body,
  });
}
