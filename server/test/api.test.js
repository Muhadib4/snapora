import assert from "node:assert/strict";
import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";

const FRONTEND_ORIGIN = "https://snapora.example";
const ADMIN = { username: "test-admin", password: "a-secure-test-password" };
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const MP4_BYTES = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom")]);

let storageDir;
let server;
let baseUrl;
let token;

async function startServer(directory = storageDir) {
  const config = loadConfig({
    ADMIN_USERNAME: ADMIN.username,
    ADMIN_PASSWORD: ADMIN.password,
    FRONTEND_ORIGINS: FRONTEND_ORIGIN,
    PORT: "0",
  });
  const { app } = await createApp({ config, storageDir: directory });
  const currentServer = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => currentServer.once("listening", resolve));
  const address = currentServer.address();
  return { server: currentServer, baseUrl: `http://127.0.0.1:${address.port}` };
}

async function request(pathname, { method = "GET", headers = {}, body } = {}) {
  return fetch(`${baseUrl}${pathname}`, {
    method,
    headers: { Origin: FRONTEND_ORIGIN, ...headers },
    body,
  });
}

async function login() {
  const response = await request("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(ADMIN),
  });
  assert.equal(response.status, 200);
  token = (await response.json()).token;
  assert.ok(token);
}

async function createEvent(name = "MACE 2027") {
  const response = await request("/api/admin/events", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ name, date: "2027-05-14" }),
  });
  assert.equal(response.status, 201);
  return (await response.json()).event;
}

async function uploadPhoto(eventId, participantId, bytes = PNG_BYTES, captureId = randomUUID()) {
  const body = new FormData();
  body.append("file", new Blob([bytes], { type: "image/png" }), "capture.png");
  return request(`/api/public/events/${eventId}/media`, {
    method: "POST",
    headers: {
      "X-Participant-Id": participantId,
      "X-Capture-Id": captureId,
      "X-Media-Kind": "photo",
    },
    body,
  });
}

async function uploadVideo(eventId, participantId, captureId = randomUUID()) {
  const body = new FormData();
  body.append("file", new Blob([MP4_BYTES], { type: "video/mp4" }), "capture.mp4");
  return request(`/api/public/events/${eventId}/media`, {
    method: "POST",
    headers: {
      "X-Participant-Id": participantId,
      "X-Capture-Id": captureId,
      "X-Media-Kind": "video",
    },
    body,
  });
}

beforeEach(async () => {
  storageDir = await mkdtemp(path.join(os.tmpdir(), "snapora-api-"));
  ({ server, baseUrl } = await startServer());
  token = null;
});

afterEach(async () => {
  if (server) {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
  await rm(storageDir, { recursive: true, force: true });
});

test("admin sessions protect APIs and logout invalidates the token", async () => {
  const unauthorized = await request("/api/admin/events");
  assert.equal(unauthorized.status, 401);
  assert.deepEqual((await unauthorized.json()).error.code, "AUTH_REQUIRED");

  const invalidLogin = await request("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: ADMIN.username, password: "wrong-password" }),
  });
  assert.equal(invalidLogin.status, 401);
  await login();
  const authenticated = await request("/api/admin/me", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(authenticated.status, 200);

  const logout = await request("/api/admin/logout", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(logout.status, 204);
  const expired = await request("/api/admin/events", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(expired.status, 401);
});

test("event CRUD, public QR destination validation, persisted uploads, gallery and participant summaries", async () => {
  await login();
  const invalid = await request("/api/admin/events", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "", date: "not-a-date" }),
  });
  assert.equal(invalid.status, 400);
  const invalidCalendarDate = await request("/api/admin/events", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "Bad date", date: "2027-02-31" }),
  });
  assert.equal(invalidCalendarDate.status, 400);

  const event = await createEvent();
  assert.match(event.id, /^[0-9a-f-]{36}$/i);
  assert.equal(event.status, "closed");
  assert.equal(event.photoLimit, 10);
  const publicEvent = await request(`/api/public/events/${event.id}`);
  assert.equal(publicEvent.status, 200);
  assert.equal((await publicEvent.json()).event.status, "closed");

  const participantId = "56928c35-d21d-4c71-9f60-1af15ed8790c";
  const rejectedClosed = await uploadPhoto(event.id, participantId);
  assert.equal(rejectedClosed.status, 409);
  assert.equal((await rejectedClosed.json()).error.code, "EVENT_CLOSED");

  const opened = await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });
  assert.equal(opened.status, 200);
  const captureId = randomUUID();
  const uploaded = await uploadPhoto(event.id, participantId, PNG_BYTES, captureId);
  assert.equal(uploaded.status, 201);
  const media = (await uploaded.json()).media;
  assert.equal(media.kind, "photo");
  assert.equal(media.participantId, participantId);
  const duplicateUpload = await uploadPhoto(event.id, participantId, PNG_BYTES, captureId);
  assert.equal(duplicateUpload.status, 200);
  assert.equal((await duplicateUpload.json()).media.id, media.id);

  const photoFiles = await readdir(path.join(storageDir, "photos"));
  assert.equal(photoFiles.length, 1);
  assert.ok(photoFiles[0].endsWith(".png"));
  assert.equal((await readdir(path.join(storageDir, "videos"))).length, 0);

  const gallery = await request(`/api/admin/media?eventId=${event.id}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(gallery.status, 200);
  assert.equal((await gallery.json()).media.length, 1);
  const content = await request(`/api/admin/media/${media.id}/content`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(content.status, 200);
  assert.equal(content.headers.get("content-type").split(";")[0], "image/png");
  const privateContent = await request(`/api/admin/media/${media.id}/content`);
  assert.equal(privateContent.status, 401);

  const participants = await request("/api/admin/participants", {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.deepEqual((await participants.json()).participants, [{
    eventId: event.id,
    participantId,
    photos: 1,
    videos: 0,
    lastUploadAt: media.createdAt,
    uploadStatus: "received",
    eventName: event.name,
  }]);

  const { server: firstServer } = { server };
  firstServer.closeAllConnections();
  await new Promise((resolve) => firstServer.close(resolve));
  ({ server, baseUrl } = await startServer(storageDir));
  await login();
  const persistedEvents = await request("/api/admin/events", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await persistedEvents.json()).events[0].id, event.id);
  const persistedGallery = await request("/api/admin/media", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await persistedGallery.json()).media.length, 1);
  const metadata = JSON.parse(await readFile(path.join(storageDir, "media.json"), "utf8"));
  assert.equal(metadata[0].filename, photoFiles[0]);

  const closed = await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "closed" }),
  });
  assert.equal(closed.status, 200);
  const rejectedAfterClose = await uploadPhoto(event.id, participantId);
  assert.equal(rejectedAfterClose.status, 409);

  const edited = await request(`/api/admin/events/${event.id}`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ name: "MACE 2027 revised", date: "2027-05-15" }),
  });
  assert.equal((await edited.json()).event.name, "MACE 2027 revised");

  const deleted = await request(`/api/admin/media/${media.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(deleted.status, 204);
  assert.equal((await readdir(path.join(storageDir, "photos"))).length, 0);
  const deleteEvent = await request(`/api/admin/events/${event.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(deleteEvent.status, 204);
  assert.equal((await request(`/api/public/events/${event.id}`)).status, 404);
});

test("upload validation enforces content type, participant quotas, and CORS allowlist", async () => {
  await login();
  const event = await createEvent();
  const participantId = "6a532ac8-1729-4be4-a4cb-b843f7008b49";
  await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });

  const invalidContent = await uploadPhoto(event.id, participantId, Buffer.from("<script>alert(1)</script>"));
  assert.equal(invalidContent.status, 415);
  assert.equal((await invalidContent.json()).error.code, "INVALID_MEDIA_CONTENT");

  for (let index = 0; index < 10; index += 1) {
    const response = await uploadPhoto(event.id, participantId);
    assert.equal(response.status, 201);
  }
  const overLimit = await uploadPhoto(event.id, participantId);
  assert.equal(overLimit.status, 409);
  assert.equal((await overLimit.json()).error.code, "UPLOAD_LIMIT_REACHED");

  const blockedOrigin = await fetch(`${baseUrl}/api/health`, { headers: { Origin: "https://attacker.example" } });
  assert.equal(blockedOrigin.status, 403);
});

test("video uploads retain their MIME extension and enforce the three-video session limit", async () => {
  await login();
  const event = await createEvent("Video event");
  const participantId = "ffec2025-8016-41db-a02e-f76a62bac7df";
  await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });
  for (let index = 0; index < 3; index += 1) {
    assert.equal((await uploadVideo(event.id, participantId)).status, 201);
  }
  const overLimit = await uploadVideo(event.id, participantId);
  assert.equal(overLimit.status, 409);
  assert.equal((await overLimit.json()).error.code, "UPLOAD_LIMIT_REACHED");
  const videos = await readdir(path.join(storageDir, "videos"));
  assert.equal(videos.length, 3);
  assert.ok(videos.every((filename) => filename.endsWith(".mp4")));
});

test("login attempts are rate limited and production requests require HTTPS", async () => {
  for (let index = 0; index < 5; index += 1) {
    const response = await request("/api/admin/login", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: ADMIN.username, password: "wrong-password" }),
    });
    assert.equal(response.status, 401);
  }
  const limited = await request("/api/admin/login", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username: ADMIN.username, password: ADMIN.password }),
  });
  assert.equal(limited.status, 429);

  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  const config = loadConfig({
    ADMIN_USERNAME: ADMIN.username,
    ADMIN_PASSWORD: ADMIN.password,
    FRONTEND_ORIGINS: FRONTEND_ORIGIN,
    TRUST_PROXY: "1",
    REQUIRE_HTTPS: "true",
  });
  const { app } = await createApp({ config, storageDir });
  server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
  assert.equal((await request("/api/health")).status, 426);
  assert.equal((await request("/api/health", { headers: { "X-Forwarded-Proto": "https" } })).status, 200);
});

test("server configuration rejects unsafe credentials and malformed origins", () => {
  assert.throws(() => loadConfig({ ADMIN_USERNAME: "admin", ADMIN_PASSWORD: "short" }), /at least 12 characters/);
  assert.throws(() => loadConfig({
    ADMIN_USERNAME: "admin",
    ADMIN_PASSWORD: "a-long-test-password",
    FRONTEND_ORIGINS: "https://snapora.example/path",
  }), /origins without paths/);
});
