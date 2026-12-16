import { randomUUID } from "node:crypto";
import { lstat, mkdir, readdir, readFile, rm } from "node:fs/promises";
import path from "node:path";

const PHOTO_LIMIT = 10;
const VIDEO_LIMIT = 3;
const MIGRATION_LOCK_ID = "7410923052026";
const LEGACY_IMPORT_ID = "legacy-json-v1";

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS snapora_migrations (
    id TEXT PRIMARY KEY,
    completed_at TIMESTAMPTZ NOT NULL
  );
  CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    event_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('open', 'closed')),
    photo_limit INTEGER NOT NULL,
    video_limit INTEGER NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL
  );
  CREATE TABLE IF NOT EXISTS media (
    id TEXT PRIMARY KEY,
    client_media_id TEXT,
    event_id TEXT NOT NULL,
    participant_id TEXT NOT NULL,
    kind TEXT NOT NULL CHECK (kind IN ('photo', 'video')),
    mime_type TEXT NOT NULL,
    object_id TEXT,
    size BIGINT NOT NULL,
    created_at TIMESTAMPTZ NOT NULL,
    filename TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS media_capture_unique
    ON media (event_id, participant_id, client_media_id)
    WHERE client_media_id IS NOT NULL;
  CREATE INDEX IF NOT EXISTS media_created_at_idx ON media (created_at DESC, id);
  CREATE INDEX IF NOT EXISTS media_event_idx ON media (event_id, created_at DESC, id);
  CREATE INDEX IF NOT EXISTS media_participant_idx
    ON media (event_id, participant_id, kind);
`;

const EVENT_COLUMNS = `
  id, name, event_date, status, photo_limit, video_limit, created_at, updated_at
`;
const EVENT_SELECT_COLUMNS = `
  id, name, to_char(event_date, 'YYYY-MM-DD') AS event_date, status,
  photo_limit, video_limit, created_at, updated_at
`;
const MEDIA_COLUMNS = `
  id, client_media_id, event_id, participant_id, kind, mime_type,
  object_id, size, created_at, filename
`;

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

export function isoDate(value) {
  if (value instanceof Date) {
    const year = String(value.getFullYear()).padStart(4, "0");
    const month = String(value.getMonth() + 1).padStart(2, "0");
    const day = String(value.getDate()).padStart(2, "0");
    return `${year}-${month}-${day}`;
  }
  return String(value);
}

function isoTimestamp(value) {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function eventFromRow(row) {
  return {
    id: row.id,
    name: row.name,
    date: isoDate(row.event_date),
    status: row.status,
    photoLimit: Number(row.photo_limit),
    videoLimit: Number(row.video_limit),
    createdAt: isoTimestamp(row.created_at),
    updatedAt: isoTimestamp(row.updated_at),
  };
}

function mediaFromRow(row) {
  const media = {
    id: row.id,
    clientMediaId: row.client_media_id,
    eventId: row.event_id,
    participantId: row.participant_id,
    kind: row.kind,
    mimeType: row.mime_type,
    objectId: row.object_id,
    size: Number(row.size),
    createdAt: isoTimestamp(row.created_at),
  };
  if (row.filename) media.filename = row.filename;
  return media;
}

export class EventMediaStore {
  constructor(storageDir, mediaStorage, databasePool) {
    if (!databasePool) throw new Error("A PostgreSQL connection pool is required.");
    this.storageDir = storageDir;
    this.stagingDir = path.join(storageDir, "staging");
    this.legacyPhotosDir = path.join(storageDir, "photos");
    this.legacyVideosDir = path.join(storageDir, "videos");
    this.eventsPath = path.join(storageDir, "events.json");
    this.mediaPath = path.join(storageDir, "media.json");
    this.mediaStorage = mediaStorage;
    this.databasePool = databasePool;
    this.events = [];
    this.media = [];
    this.reservations = new Map();
    this.pendingCaptureIds = new Set();
    this.writeQueue = Promise.resolve();
  }

  async transaction(operation) {
    const client = await this.databasePool.connect();
    try {
      await client.query("BEGIN");
      const result = await operation(client);
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try {
        await client.query("ROLLBACK");
      } catch (rollbackError) {
        throw new AggregateError([error, rollbackError], "The PostgreSQL transaction failed and could not be rolled back.");
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async cleanupStaging() {
    const entries = await readdir(this.stagingDir, { withFileTypes: true });
    for (const entry of entries) {
      if (entry.isFile() || entry.isSymbolicLink()) {
        await rm(path.join(this.stagingDir, entry.name), { force: true });
      }
    }
  }

  async initialize() {
    await mkdir(this.stagingDir, { recursive: true });
    await this.cleanupStaging();
    const rows = await this.transaction(async (client) => {
      await client.query("SELECT pg_advisory_xact_lock($1::bigint)", [MIGRATION_LOCK_ID]);
      await client.query(SCHEMA);
      const counts = await client.query(`
        SELECT (SELECT COUNT(*) FROM events) AS events_count,
               (SELECT COUNT(*) FROM media) AS media_count
      `);
      const databaseIsEmpty = Number(counts.rows[0].events_count) === 0
        && Number(counts.rows[0].media_count) === 0;
      const migration = await client.query(
        "SELECT id FROM snapora_migrations WHERE id = $1",
        [LEGACY_IMPORT_ID],
      );

      if (migration.rows.length === 0) {
        if (databaseIsEmpty) {
          const [legacyEvents, legacyMedia] = await Promise.all([
            readJson(this.eventsPath),
            readJson(this.mediaPath),
          ]);
          for (const event of legacyEvents) {
            await client.query(`
              INSERT INTO events (${EVENT_COLUMNS})
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
              ON CONFLICT (id) DO NOTHING
            `, [
              event.id,
              event.name,
              event.date,
              event.status,
              event.photoLimit ?? PHOTO_LIMIT,
              event.videoLimit ?? VIDEO_LIMIT,
              event.createdAt,
              event.updatedAt ?? event.createdAt,
            ]);
          }
          for (const item of legacyMedia) {
            await client.query(`
              INSERT INTO media (${MEDIA_COLUMNS})
              VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)
              ON CONFLICT (id) DO NOTHING
            `, [
              item.id,
              item.clientMediaId || null,
              item.eventId,
              item.participantId,
              item.kind,
              item.mimeType,
              item.objectId || null,
              item.size ?? 0,
              item.createdAt,
              item.filename || null,
            ]);
          }
        }
        await client.query(
          "INSERT INTO snapora_migrations (id, completed_at) VALUES ($1, $2)",
          [LEGACY_IMPORT_ID, new Date().toISOString()],
        );
      }

      const [events, media] = await Promise.all([
        client.query(`SELECT ${EVENT_SELECT_COLUMNS} FROM events ORDER BY created_at ASC, id ASC`),
        client.query(`SELECT ${MEDIA_COLUMNS} FROM media ORDER BY created_at ASC, id ASC`),
      ]);
      return { events: events.rows.map(eventFromRow), media: media.rows.map(mediaFromRow) };
    });

    this.events = rows.events;
    this.media = rows.media;
    await this.migrateLegacyMedia();
  }

  async migrateLegacyMedia() {
    for (const item of [...this.media]) {
      if (item.objectId) {
        if (item.filename) {
          await rm(this.legacyMediaPath(item), { force: true });
          await this.databasePool.query("UPDATE media SET filename = NULL WHERE id = $1", [item.id]);
          this.media = this.media.map((record) => record.id === item.id
            ? withoutFilename(record)
            : record);
        }
        continue;
      }

      const filePath = this.legacyMediaPath(item);
      const fileInfo = await lstat(filePath);
      if (!fileInfo.isFile() || fileInfo.isSymbolicLink()) {
        throw new Error("A legacy media record does not reference a regular file.");
      }
      const resolvedSize = Number(item.size) > 0 ? Number(item.size) : fileInfo.size;
      const objectId = await this.mediaStorage.uploadFile(filePath);
      let updated;
      try {
        const result = await this.databasePool.query(`
          UPDATE media
          SET object_id = $1, size = $2, filename = NULL
          WHERE id = $3 AND object_id IS NULL
          RETURNING ${MEDIA_COLUMNS}
        `, [objectId, resolvedSize, item.id]);
        updated = result.rows[0] ? mediaFromRow(result.rows[0]) : null;
      } catch (error) {
        try {
          await this.mediaStorage.deleteObjects([objectId]);
        } catch (cleanupError) {
          throw new AggregateError([error, cleanupError], "Legacy media metadata could not be saved and its Sia object could not be removed.");
        }
        throw error;
      }

      if (!updated) {
        const current = await this.databasePool.query(`SELECT ${MEDIA_COLUMNS} FROM media WHERE id = $1`, [item.id]);
        try {
          await this.mediaStorage.deleteObjects([objectId]);
        } catch (cleanupError) {
          throw new Error("A concurrently migrated Sia object could not be removed.", { cause: cleanupError });
        }
        if (!current.rows[0]?.object_id) {
          throw new Error("Legacy media metadata disappeared during migration.");
        }
        this.media = this.media.map((record) => record.id === item.id ? mediaFromRow(current.rows[0]) : record);
        await rm(filePath, { force: true });
        continue;
      }

      this.media = this.media.map((record) => record.id === item.id ? updated : record);
      await rm(filePath, { force: true });
    }
  }

  legacyMediaPath(item) {
    if (!["photo", "video"].includes(item.kind) || typeof item.filename !== "string"
      || path.basename(item.filename) !== item.filename) {
      throw new Error("A legacy media record has an invalid local filename.");
    }
    return path.join(item.kind === "photo" ? this.legacyPhotosDir : this.legacyVideosDir, item.filename);
  }

  serialize(operation) {
    const pending = this.writeQueue.then(operation, operation);
    this.writeQueue = pending.then(() => undefined, () => undefined);
    return pending;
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
      const now = new Date().toISOString();
      const result = await this.databasePool.query(`
        INSERT INTO events (${EVENT_COLUMNS})
        VALUES ($1, $2, $3, 'closed', $4, $5, $6, $6)
        RETURNING ${EVENT_SELECT_COLUMNS}
      `, [randomUUID(), name, date, PHOTO_LIMIT, VIDEO_LIMIT, now]);
      const event = eventFromRow(result.rows[0]);
      this.events = [...this.events, event];
      return { ...event };
    });
  }

  updateEvent(id, { name, date }) {
    return this.serialize(async () => {
      const updatedAt = new Date().toISOString();
      const result = await this.databasePool.query(`
        UPDATE events SET name = $2, event_date = $3, updated_at = $4
        WHERE id = $1
        RETURNING ${EVENT_SELECT_COLUMNS}
      `, [id, name, date, updatedAt]);
      if (!result.rows[0]) return null;
      const updated = eventFromRow(result.rows[0]);
      this.events = this.events.map((event) => event.id === id ? updated : event);
      return { ...updated };
    });
  }

  updateEventStatus(id, status) {
    return this.serialize(async () => {
      const updatedAt = new Date().toISOString();
      const result = await this.databasePool.query(`
        UPDATE events SET status = $2, updated_at = $3
        WHERE id = $1
        RETURNING ${EVENT_SELECT_COLUMNS}
      `, [id, status, updatedAt]);
      if (!result.rows[0]) return null;
      const updated = eventFromRow(result.rows[0]);
      this.events = this.events.map((event) => event.id === id ? updated : event);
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
      if (typeof record.objectId !== "string" || !record.objectId) {
        throw new Error("Media metadata requires a Sia object ID.");
      }

      const outcome = await this.transaction(async (client) => {
        const existing = await client.query(`
          SELECT ${MEDIA_COLUMNS} FROM media
          WHERE event_id = $1 AND participant_id = $2 AND client_media_id = $3
        `, [record.eventId, record.participantId, record.clientMediaId]);
        if (existing.rows[0]) return { media: mediaFromRow(existing.rows[0]) };

        const eventResult = await client.query(`
          SELECT status, photo_limit, video_limit FROM events WHERE id = $1 FOR UPDATE
        `, [record.eventId]);
        const event = eventResult.rows[0];
        if (!event) return { error: "EVENT_NOT_FOUND" };
        if (event.status !== "open") return { error: "EVENT_CLOSED" };

        const countResult = await client.query(`
          SELECT COUNT(*) AS media_count FROM media
          WHERE event_id = $1 AND participant_id = $2 AND kind = $3
        `, [record.eventId, record.participantId, record.kind]);
        const limit = Number(record.kind === "photo" ? event.photo_limit : event.video_limit);
        if (Number(countResult.rows[0].media_count) >= limit) return { error: "UPLOAD_LIMIT_REACHED" };

        const inserted = await client.query(`
          INSERT INTO media (${MEDIA_COLUMNS})
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, NULL)
          ON CONFLICT (event_id, participant_id, client_media_id)
            WHERE client_media_id IS NOT NULL DO NOTHING
          RETURNING ${MEDIA_COLUMNS}
        `, [
          record.id,
          record.clientMediaId,
          record.eventId,
          record.participantId,
          record.kind,
          record.mimeType,
          record.objectId,
          record.size,
          record.createdAt,
        ]);
        if (inserted.rows[0]) return { media: mediaFromRow(inserted.rows[0]) };
        const racedDuplicate = await client.query(`
          SELECT ${MEDIA_COLUMNS} FROM media
          WHERE event_id = $1 AND participant_id = $2 AND client_media_id = $3
        `, [record.eventId, record.participantId, record.clientMediaId]);
        if (!racedDuplicate.rows[0]) {
          throw new Error("The media record could not be inserted or retrieved after a duplicate upload.");
        }
        return { media: mediaFromRow(racedDuplicate.rows[0]) };
      });

      if (outcome.error) return outcome;
      const media = outcome.media;
      if (!this.media.some((item) => item.id === media.id)) {
        this.media = [...this.media, media];
      }
      return { media: { ...media } };
    });
  }

  listMedia({ eventId, kind } = {}) {
    return this.media
      .filter((item) => (!eventId || item.eventId === eventId) && (!kind || item.kind === kind))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map(({ filename, clientMediaId, objectId, ...item }) => ({ ...item }));
  }

  getMedia(id) {
    const item = this.media.find((media) => media.id === id);
    return item ? { ...item } : null;
  }

  async deleteMedia(id) {
    return this.serialize(async () => {
      const item = this.media.find((media) => media.id === id);
      if (!item) return false;
      const deleted = await this.transaction(async (client) => {
        const result = await client.query("DELETE FROM media WHERE id = $1", [id]);
        if (result.rowCount === 0) return false;
        if (item.objectId) {
          await this.mediaStorage.deleteObjects([item.objectId]);
        }
        return true;
      });
      if (!deleted) return false;
      this.media = this.media.filter((media) => media.id !== id);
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
      const objectIds = records
        .map((media) => media.objectId)
        .filter((objectId) => typeof objectId === "string" && objectId.length > 0);

      let deleted;
      try {
        deleted = await this.transaction(async (client) => {
          await client.query("DELETE FROM media WHERE event_id = $1", [id]);
          const result = await client.query("DELETE FROM events WHERE id = $1", [id]);
          if (result.rowCount === 0) return false;
          if (objectIds.length > 0) {
            await this.mediaStorage.deleteObjects(objectIds);
          }
          return true;
        });
      } catch (error) {
        const deletedObjectIds = new Set(error.deletedObjectIds || []);
        if (deletedObjectIds.size > 0) {
          const removedMediaIds = records
            .filter((media) => deletedObjectIds.has(media.objectId))
            .map((media) => media.id);
          if (removedMediaIds.length > 0) {
            try {
              await this.databasePool.query("DELETE FROM media WHERE id = ANY($1::text[])", [removedMediaIds]);
              const removedSet = new Set(removedMediaIds);
              this.media = this.media.filter((media) => !removedSet.has(media.id));
            } catch (cleanupError) {
              throw new AggregateError(
                [error, cleanupError],
                "Partial Sia deletion occurred and deleted media metadata could not be reconciled.",
              );
            }
          }
        }
        throw error;
      }

      if (!deleted) return { error: "EVENT_NOT_FOUND" };
      this.events = this.events.filter((event) => event.id !== id);
      this.media = this.media.filter((media) => media.eventId !== id);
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

function withoutFilename(record) {
  const next = { ...record };
  delete next.filename;
  return next;
}
