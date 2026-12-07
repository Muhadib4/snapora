import assert from "node:assert/strict";
import { access, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, test } from "node:test";
import { randomUUID } from "node:crypto";
import { loadConfig } from "../src/config.js";
import { createApp } from "../src/app.js";
import { EventMediaStore } from "../src/store.js";
import { FakeSiaStorage } from "./support/fakeSiaStorage.js";

const FRONTEND_ORIGIN = "https://snapora.example";
const ADMIN = { username: "test-admin", password: "a-secure-test-password" };
const PNG_BYTES = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0]);
const MP4_BYTES = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom")]);

let storageDir;
let server;
let baseUrl;
let token;
let mediaStorage;

async function startServer(directory = storageDir, storage = mediaStorage) {
  const config = loadConfig({
    ADMIN_USERNAME: ADMIN.username,
    ADMIN_PASSWORD: ADMIN.password,
    FRONTEND_ORIGINS: FRONTEND_ORIGIN,
    PORT: "0",
  });
  const { app } = await createApp({ config, storageDir: directory, mediaStorage: storage });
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
  mediaStorage = new FakeSiaStorage();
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
  const unauthorizedArchive = await request("/api/admin/media/archive-link", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mediaIds: [randomUUID()] }),
  });
  assert.equal(unauthorizedArchive.status, 401);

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
  const objectId = [...mediaStorage.objects.keys()][0];
  assert.ok(objectId);
  assert.equal(media.kind, "photo");
  assert.equal(media.participantId, participantId);
  const duplicateUpload = await uploadPhoto(event.id, participantId, PNG_BYTES, captureId);
  assert.equal(duplicateUpload.status, 200);
  assert.equal((await duplicateUpload.json()).media.id, media.id);

  assert.equal(mediaStorage.objects.size, 1);
  assert.ok(mediaStorage.objects.has(objectId));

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
  assert.deepEqual(Buffer.from(await content.arrayBuffer()), PNG_BYTES);
  const rangedContent = await request(`/api/admin/media/${media.id}/content`, {
    headers: { Authorization: `Bearer ${token}`, Range: "bytes=2-5" },
  });
  assert.equal(rangedContent.status, 206);
  assert.equal(rangedContent.headers.get("content-range"), `bytes 2-5/${PNG_BYTES.length}`);
  assert.deepEqual(Buffer.from(await rangedContent.arrayBuffer()), PNG_BYTES.subarray(2, 6));
  const invalidRange = await request(`/api/admin/media/${media.id}/content`, {
    headers: { Authorization: `Bearer ${token}`, Range: "bytes=99-100" },
  });
  assert.equal(invalidRange.status, 416);
  const privateContent = await request(`/api/admin/media/${media.id}/content`);
  assert.equal(privateContent.status, 401);

  const streamLinkResponse = await request(`/api/admin/media/${media.id}/stream-link`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(streamLinkResponse.status, 200);
  const streamLink = (await streamLinkResponse.json()).url;
  assert.match(streamLink, /^\/api\/media-stream\/[A-Za-z0-9_-]{40,}$/);
  const publicStream = await request(streamLink, { headers: { Range: "bytes=0-3" } });
  assert.equal(publicStream.status, 206);
  assert.equal(publicStream.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.equal(publicStream.headers.get("content-range"), `bytes 0-3/${PNG_BYTES.length}`);
  assert.deepEqual(Buffer.from(await publicStream.arrayBuffer()), PNG_BYTES.subarray(0, 4));

  const downloadLinkResponse = await request(`/api/admin/media/${media.id}/stream-link?download=1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const downloadLink = (await downloadLinkResponse.json()).url;
  const streamedDownload = await request(downloadLink);
  assert.equal(streamedDownload.headers.get("content-disposition").startsWith("attachment;"), true);

  const archiveLinkResponse = await request("/api/admin/media/archive-link", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ mediaIds: [media.id] }),
  });
  assert.equal(archiveLinkResponse.status, 200);
  const archiveLink = (await archiveLinkResponse.json()).url;
  const archiveResponse = await request(archiveLink);
  assert.equal(archiveResponse.status, 200);
  assert.equal(archiveResponse.headers.get("cross-origin-resource-policy"), "cross-origin");
  assert.match(archiveResponse.headers.get("content-type"), /application\/zip/);
  assert.match(archiveResponse.headers.get("content-disposition"), /\.zip/);
  const archiveBytes = Buffer.from(await archiveResponse.arrayBuffer());
  assert.equal(archiveBytes.readUInt32LE(0), 0x04034b50);
  assert.ok(archiveBytes.includes(Buffer.from(`snapora-photo-${media.id}.png`)));
  assert.deepEqual(mediaStorage.streamedObjectIds.slice(-1), [objectId]);
  const duplicateArchiveIds = await request("/api/admin/media/archive-link", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ mediaIds: [media.id, media.id] }),
  });
  assert.equal(duplicateArchiveIds.status, 400);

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
  ({ server, baseUrl } = await startServer(storageDir, mediaStorage));
  await login();
  const persistedEvents = await request("/api/admin/events", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await persistedEvents.json()).events[0].id, event.id);
  const persistedGallery = await request("/api/admin/media", { headers: { Authorization: `Bearer ${token}` } });
  const persistedGalleryBody = await persistedGallery.json();
  assert.equal(persistedGalleryBody.media.length, 1);
  assert.equal("objectId" in persistedGalleryBody.media[0], false);
  const metadata = JSON.parse(await readFile(path.join(storageDir, "media.json"), "utf8"));
  assert.equal(metadata[0].objectId, objectId);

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
  assert.equal(mediaStorage.objects.size, 0);
  assert.deepEqual(mediaStorage.deletedObjectIds, [objectId]);
  assert.equal(mediaStorage.pruneCalls, 1);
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
    const body = await response.json();
    assert.equal(response.status, 201, JSON.stringify(body));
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
  assert.equal(mediaStorage.objects.size, 3);
  assert.ok([...mediaStorage.objects.values()].every((bytes) => bytes.equals(MP4_BYTES)));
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
  const { app } = await createApp({ config, storageDir, mediaStorage });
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

test("failed Sia uploads leave neither media metadata nor staged files", async () => {
  await login();
  const event = await createEvent("Failed storage");
  await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });
  mediaStorage.failUploads = true;
  const response = await uploadPhoto(event.id, randomUUID());
  assert.equal(response.status, 500);
  const gallery = await request("/api/admin/media", { headers: { Authorization: `Bearer ${token}` } });
  assert.deepEqual((await gallery.json()).media, []);
  assert.equal(mediaStorage.objects.size, 0);
  assert.deepEqual(await readdir(path.join(storageDir, "staging")), []);
});

test("metadata persistence failure removes the pinned Sia object instead of reporting success", async () => {
  await login();
  const event = await createEvent("Metadata failure");
  await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });
  await mkdir(path.join(storageDir, "media.json"));

  const response = await uploadPhoto(event.id, randomUUID());
  assert.equal(response.status, 500);
  assert.equal(mediaStorage.objects.size, 0);
  assert.equal(mediaStorage.deletedObjectIds.length, 1);
  assert.equal(mediaStorage.pruneCalls, 1);
  const gallery = await request("/api/admin/media", { headers: { Authorization: `Bearer ${token}` } });
  assert.deepEqual((await gallery.json()).media, []);
});

test("Sia deletion failures retain the media metadata for another retry", async () => {
  await login();
  const event = await createEvent("Delete failure");
  await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });
  const uploadResponse = await uploadPhoto(event.id, randomUUID());
  const media = (await uploadResponse.json()).media;
  const objectId = [...mediaStorage.objects.keys()][0];
  mediaStorage.failDeletes = true;

  const response = await request(`/api/admin/media/${media.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 500);
  assert.equal(mediaStorage.objects.has(objectId), true);
  const gallery = await request("/api/admin/media", { headers: { Authorization: `Bearer ${token}` } });
  assert.equal((await gallery.json()).media.length, 1);
  const metadata = JSON.parse(await readFile(path.join(storageDir, "media.json"), "utf8"));
  assert.equal(metadata[0].objectId, objectId);
});

test("deleting an event deletes all Sia objects and prunes their unused slabs", async () => {
  await login();
  const event = await createEvent("Event media cleanup");
  await request(`/api/admin/events/${event.id}/status`, {
    method: "PATCH",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ status: "open" }),
  });
  const participantId = randomUUID();
  assert.equal((await uploadPhoto(event.id, participantId)).status, 201);
  assert.equal((await uploadVideo(event.id, participantId)).status, 201);
  const objectIds = [...mediaStorage.objects.keys()];
  const firstPage = await request(`/api/admin/media?eventId=${event.id}&limit=1&offset=0`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const secondPage = await request(`/api/admin/media?eventId=${event.id}&limit=1&offset=1`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  const firstPageBody = await firstPage.json();
  const secondPageBody = await secondPage.json();
  assert.equal(firstPageBody.pagination.total, 2);
  assert.equal(secondPageBody.media.length, 1);
  assert.notEqual(secondPageBody.media[0].id, firstPageBody.media[0].id);

  const response = await request(`/api/admin/events/${event.id}`, {
    method: "DELETE",
    headers: { Authorization: `Bearer ${token}` },
  });
  assert.equal(response.status, 204);
  assert.equal(mediaStorage.objects.size, 0);
  assert.deepEqual(mediaStorage.deletedObjectIds, objectIds);
  assert.equal(mediaStorage.pruneCalls, 1);
  assert.equal(JSON.parse(await readFile(path.join(storageDir, "media.json"), "utf8")).length, 0);
});

test("legacy local media is pinned to Sia before its filesystem copy is removed", async () => {
  const mediaId = randomUUID();
  const eventId = randomUUID();
  const participantId = randomUUID();
  const filename = "legacy-photo.png";
  const filePath = path.join(storageDir, "photos", filename);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, PNG_BYTES);
  await writeFile(path.join(storageDir, "events.json"), "[]\n");
  await writeFile(path.join(storageDir, "media.json"), `${JSON.stringify([{
    id: mediaId,
    clientMediaId: randomUUID(),
    eventId,
    participantId,
    kind: "photo",
    mimeType: "image/png",
    filename,
    size: PNG_BYTES.length,
    createdAt: new Date().toISOString(),
  }])}\n`);

  const store = new EventMediaStore(storageDir, mediaStorage);
  await store.initialize();
  const migrated = store.getMedia(mediaId);
  assert.match(migrated.objectId, /^sia-/);
  assert.equal("filename" in migrated, false);
  assert.deepEqual(mediaStorage.objects.get(migrated.objectId), PNG_BYTES);
  await assert.rejects(access(filePath), { code: "ENOENT" });
  const metadata = JSON.parse(await readFile(path.join(storageDir, "media.json"), "utf8"));
  assert.equal(metadata[0].objectId, migrated.objectId);
  assert.equal("filename" in metadata[0], false);
});

test("failed legacy migration preserves the original file and metadata", async () => {
  const filename = "legacy-photo.png";
  const filePath = path.join(storageDir, "photos", filename);
  await mkdir(path.dirname(filePath), { recursive: true });
  await writeFile(filePath, PNG_BYTES);
  const legacyRecord = {
    id: randomUUID(),
    eventId: randomUUID(),
    participantId: randomUUID(),
    kind: "photo",
    mimeType: "image/png",
    filename,
    size: PNG_BYTES.length,
    createdAt: new Date().toISOString(),
  };
  await writeFile(path.join(storageDir, "media.json"), `${JSON.stringify([legacyRecord])}\n`);
  mediaStorage.failUploads = true;

  const store = new EventMediaStore(storageDir, mediaStorage);
  await assert.rejects(store.initialize(), /Sia upload failed/);
  assert.deepEqual(JSON.parse(await readFile(path.join(storageDir, "media.json"), "utf8")), [legacyRecord]);
  assert.deepEqual(await readFile(filePath), PNG_BYTES);
});
