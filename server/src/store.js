import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import path from "node:path";

const PHOTO_LIMIT = 10;
const VIDEO_LIMIT = 3;

async function readJson(filePath) {
  try {
    const contents = await readFile(filePath, "utf8");
    const value = JSON.parse(contents);
    if (!Array.isArray(value)) throw new Error(`Invalid data in ${path.basename(filePath)}.`);
    return value;
  } catch (error) {
    if (error.code === "ENOENT") return [];
    throw error;
  }
}

export class EventMediaStore {
  constructor(storageDir) {
    this.storageDir = storageDir;
    this.photosDir = path.join(storageDir, "photos");
    this.videosDir = path.join(storageDir, "videos");
    this.eventsPath = path.join(storageDir, "events.json");
    this.mediaPath = path.join(storageDir, "media.json");
    this.events = [];
    this.media = [];
    this.reservations = new Map();
    this.pendingCaptureIds = new Set();
    this.writeQueue = Promise.resolve();
  }

  async initialize() {
    await mkdir(this.photosDir, { recursive: true });
    await mkdir(this.videosDir, { recursive: true });
    this.events = await readJson(this.eventsPath);
    this.media = await readJson(this.mediaPath);
  }

  serialize(operation) {
    const pending = this.writeQueue.then(operation, operation);
    this.writeQueue = pending.then(() => undefined, () => undefined);
    return pending;
  }

  async persist(filePath, value) {
    const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
    try {
      await rename(temporaryPath, filePath);
    } catch (error) {
      await rm(temporaryPath, { force: true });
      throw error;
    }
  }

  listEvents() {
    return this.events.map((event) => ({ ...event }));
  }

  getEvent(id) {
    const event = this.events.find((item) => item.id === id);
    return event ? { ...event } : null;
  }

  createEvent({ name, date }) {
    return this.serialize(async () => {
      const event = {
        id: randomUUID(),
        name,
        date,
        status: "closed",
        photoLimit: PHOTO_LIMIT,
        videoLimit: VIDEO_LIMIT,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      const next = [...this.events, event];
      await this.persist(this.eventsPath, next);
      this.events = next;
      return { ...event };
    });
  }

  updateEvent(id, { name, date }) {
    return this.serialize(async () => {
      const current = this.events.find((event) => event.id === id);
      if (!current) return null;
      const updated = { ...current, name, date, updatedAt: new Date().toISOString() };
      const next = this.events.map((event) => event.id === id ? updated : event);
      await this.persist(this.eventsPath, next);
      this.events = next;
      return { ...updated };
    });
  }

  updateEventStatus(id, status) {
    return this.serialize(async () => {
      const current = this.events.find((event) => event.id === id);
      if (!current) return null;
      const updated = { ...current, status, updatedAt: new Date().toISOString() };
      const next = this.events.map((event) => event.id === id ? updated : event);
      await this.persist(this.eventsPath, next);
      this.events = next;
      return { ...updated };
    });
  }

  reserveUpload(eventId, participantId, kind, clientMediaId) {
    const event = this.events.find((item) => item.id === eventId);
    if (!event) return { error: "EVENT_NOT_FOUND" };
    if (event.status !== "open") return { error: "EVENT_CLOSED" };

    const key = `${eventId}:${participantId}:${kind}`;
    const captureKey = `${eventId}:${participantId}:${clientMediaId}`;
    if (this.pendingCaptureIds.has(captureKey)) return { error: "CAPTURE_IN_PROGRESS" };
    const storedCount = this.media.filter((item) => (
      item.eventId === eventId && item.participantId === participantId && item.kind === kind
    )).length;
    const limit = kind === "photo" ? event.photoLimit : event.videoLimit;
    const reservedCount = this.reservations.get(key) || 0;
    if (storedCount + reservedCount >= limit) return { error: "UPLOAD_LIMIT_REACHED" };
    this.reservations.set(key, reservedCount + 1);
    this.pendingCaptureIds.add(captureKey);
    let released = false;
    return {
      error: null,
      release: () => {
        if (released) return;
        released = true;
        this.pendingCaptureIds.delete(captureKey);
        const remaining = (this.reservations.get(key) || 1) - 1;
        if (remaining === 0) this.reservations.delete(key);
        else this.reservations.set(key, remaining);
      },
    };
  }

  getMediaByClientId(eventId, participantId, clientMediaId) {
    const item = this.media.find((media) => (
      media.eventId === eventId
      && media.participantId === participantId
      && media.clientMediaId === clientMediaId
    ));
    return item ? { ...item } : null;
  }

  async createMedia(record) {
    return this.serialize(async () => {
      const duplicate = this.getMediaByClientId(record.eventId, record.participantId, record.clientMediaId);
      if (duplicate) return { media: duplicate };
      const event = this.events.find((item) => item.id === record.eventId);
      if (!event) return { error: "EVENT_NOT_FOUND" };
      if (event.status !== "open") return { error: "EVENT_CLOSED" };
      const next = [...this.media, record];
      await this.persist(this.mediaPath, next);
      this.media = next;
      return { media: { ...record } };
    });
  }

  listMedia({ eventId, kind } = {}) {
    return this.media
      .filter((item) => (!eventId || item.eventId === eventId) && (!kind || item.kind === kind))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ filename, clientMediaId, ...item }) => ({ ...item }));
  }

  getMedia(id) {
    const item = this.media.find((media) => media.id === id);
    return item ? { ...item } : null;
  }

  getMediaPath(item) {
    const directory = item.kind === "photo" ? this.photosDir : this.videosDir;
    return path.join(directory, item.filename);
  }

  async deleteMedia(id) {
    return this.serialize(async () => {
      const item = this.media.find((media) => media.id === id);
      if (!item) return false;
      await rm(this.getMediaPath(item), { force: true });
      const next = this.media.filter((media) => media.id !== id);
      await this.persist(this.mediaPath, next);
      this.media = next;
      return true;
    });
  }

  async deleteEvent(id) {
    return this.serialize(async () => {
      if ([...this.reservations.keys()].some((key) => key.startsWith(`${id}:`))) {
        return { error: "UPLOADS_IN_PROGRESS" };
      }
      if (!this.events.some((event) => event.id === id)) return { error: "EVENT_NOT_FOUND" };
      const records = this.media.filter((media) => media.eventId === id);
      await Promise.all(records.map((media) => rm(this.getMediaPath(media), { force: true })));
      const events = this.events.filter((event) => event.id !== id);
      const media = this.media.filter((record) => record.eventId !== id);
      await this.persist(this.eventsPath, events);
      await this.persist(this.mediaPath, media);
      this.events = events;
      this.media = media;
      return { deleted: true };
    });
  }

  dashboard() {
    const participants = this.participants();
    return {
      totals: {
        events: this.events.length,
        activeEvents: this.events.filter((event) => event.status === "open").length,
        participants: participants.length,
        photos: this.media.filter((item) => item.kind === "photo").length,
        videos: this.media.filter((item) => item.kind === "video").length,
      },
      recentMedia: this.listMedia().slice(0, 8),
    };
  }

  participants(eventId) {
    const groups = new Map();
    for (const media of this.media) {
      if (eventId && media.eventId !== eventId) continue;
      const key = `${media.eventId}:${media.participantId}`;
      const participant = groups.get(key) || {
        eventId: media.eventId,
        participantId: media.participantId,
        photos: 0,
        videos: 0,
        lastUploadAt: media.createdAt,
        uploadStatus: "received",
      };
      participant[media.kind === "photo" ? "photos" : "videos"] += 1;
      if (media.createdAt > participant.lastUploadAt) participant.lastUploadAt = media.createdAt;
      groups.set(key, participant);
    }
    return [...groups.values()].sort((a, b) => b.lastUploadAt.localeCompare(a.lastUploadAt));
  }
}
