import { randomBytes, randomUUID } from "node:crypto";
import { Readable } from "node:stream";
import { ZipArchive } from "archiver";
import cors from "cors";
import express from "express";
import { rateLimit } from "express-rate-limit";
import helmet from "helmet";
import multer from "multer";
import { AdminSessions, getBearerToken } from "./auth.js";
import { extensionForMime, hasValidSignature, mediaKindForMime, MAX_PHOTO_BYTES, MAX_VIDEO_BYTES, removeUploadedFile } from "./media.js";
import { EventMediaStore } from "./store.js";

const EVENT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const PARTICIPANT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ARCHIVE_ITEMS = 500;

class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function validateEventInput(body) {
  const name = typeof body?.name === "string" ? body.name.trim() : "";
  const date = typeof body?.date === "string" ? body.date : "";
  const parsedDate = /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
  if (!name || name.length > 120 || !/^\d{4}-\d{2}-\d{2}$/.test(date)
    || Number.isNaN(parsedDate?.getTime()) || parsedDate.toISOString().slice(0, 10) !== date) {
    throw new ApiError(400, "INVALID_EVENT", "Provide an event name and a valid event date.");
  }
  return { name, date };
}

function mediaPublic(record) {
  const publicRecord = { ...record };
  delete publicRecord.filename;
  delete publicRecord.clientMediaId;
  delete publicRecord.objectId;
  return publicRecord;
}

function byteRange(header, size) {
  if (!header) return { range: null, invalid: false };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match || size <= 0 || (!match[1] && !match[2])) return { range: null, invalid: true };

  let start;
  let end;
  if (!match[1]) {
    const suffixLength = Number(match[2]);
    if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return { range: null, invalid: true };
    start = Math.max(0, size - suffixLength);
    end = size - 1;
  } else {
    start = Number(match[1]);
    end = match[2] ? Number(match[2]) : size - 1;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) {
      return { range: null, invalid: true };
    }
    end = Math.min(end, size - 1);
  }
  return { range: { start, length: end - start + 1 }, invalid: false };
}

export async function createApp({ config, storageDir = config.storageDir, mediaStorage, databasePool } = {}) {
  if (!mediaStorage) throw new Error("A Sia media storage adapter is required.");
  if (!databasePool) throw new Error("A PostgreSQL connection pool is required.");
  const store = new EventMediaStore(storageDir, mediaStorage, databasePool);
  await store.initialize();
  const sessions = new AdminSessions(config);
  const app = express();
  const mediaCapabilities = new Map();
  app.disable("x-powered-by");
  app.set("trust proxy", config.trustProxy);
  app.use(helmet());
  app.use(cors({
    origin(origin, callback) {
      if (!origin || config.allowedOrigins.has(origin)) return callback(null, true);
      return callback(new ApiError(403, "ORIGIN_NOT_ALLOWED", "This frontend origin is not allowed."));
    },
    methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
    allowedHeaders: ["Authorization", "Content-Type", "X-Participant-Id", "X-Capture-Id", "X-Media-Kind"],
    maxAge: 600,
  }));
  app.use((req, res, next) => {
    if (config.requireHttps && !req.secure) {
      return next(new ApiError(426, "HTTPS_REQUIRED", "Use the HTTPS event link to access Snapora."));
    }
    return next();
  });
  app.use(express.json({ limit: "64kb" }));

  const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 5,
    skipSuccessfulRequests: true,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "LOGIN_RATE_LIMITED", message: "Too many login attempts. Try again later." } },
  });
  const uploadLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: { code: "UPLOAD_RATE_LIMITED", message: "Too many upload attempts. Try again later." } },
  });

  const authenticate = (req, res, next) => {
    const token = getBearerToken(req.get("authorization"));
    if (!token || !sessions.validate(token)) {
      return next(new ApiError(401, "AUTH_REQUIRED", "Admin authentication is required."));
    }
    req.adminToken = token;
    return next();
  };

  const streamMedia = async (req, res, next, item, attachment) => {
    try {
      const size = Number(item.size);
      if (!Number.isSafeInteger(size) || size < 0 || !item.objectId) {
        throw new ApiError(500, "MEDIA_METADATA_INVALID", "The media record is incomplete.");
      }
      const { range, invalid } = byteRange(req.get("range"), size);
      if (invalid) {
        res.set("Content-Range", `bytes */${size}`);
        throw new ApiError(416, "INVALID_RANGE", "The requested media range is not valid.");
      }
      const { stream, size: storedSize } = await mediaStorage.streamObject(item.objectId, range);
      if (storedSize !== size) throw new Error("Sia object size does not match the stored media metadata.");
      res.status(range ? 206 : 200);
      res.set("Cross-Origin-Resource-Policy", "cross-origin");
      res.set("Content-Type", item.mimeType);
      res.set("Accept-Ranges", "bytes");
      res.set("Cache-Control", "private, no-store");
      res.set("Content-Disposition", `${attachment ? "attachment" : "inline"}; filename="snapora-${item.kind}-${item.id}.${extensionForMime(item.mimeType)}"`);
      res.set("Content-Length", String(range?.length ?? size));
      if (range) res.set("Content-Range", `bytes ${range.start}-${range.start + range.length - 1}/${size}`);
      const source = Readable.fromWeb(stream);
      source.on("error", (error) => {
        if (!res.headersSent) next(error);
        else res.destroy(error);
      });
      source.pipe(res);
    } catch (error) {
      next(error);
    }
  };

  const issueMediaCapability = (capability) => {
    const now = Date.now();
    for (const [token, entry] of mediaCapabilities) {
      if (entry.expiresAt <= now) mediaCapabilities.delete(token);
    }
    while (mediaCapabilities.size >= 1000) {
      mediaCapabilities.delete(mediaCapabilities.keys().next().value);
    }
    const token = randomBytes(32).toString("base64url");
    mediaCapabilities.set(token, { ...capability, expiresAt: now + 2 * 60_000 });
    return `/api/media-stream/${token}`;
  };

  const streamArchive = (items, res, next) => {
    const archive = new ZipArchive({ zlib: { level: 0 } });
    let failed = false;
    const failArchive = (error) => {
      if (failed) return;
      failed = true;
      archive.abort();
      archive.unpipe(res);
      if (res.headersSent) res.destroy();
      else next(error);
    };
    archive.on("error", failArchive);
    res.set("Cross-Origin-Resource-Policy", "cross-origin");
    res.attachment(`snapora-gallery-${new Date().toISOString().slice(0, 10)}.zip`);
    archive.pipe(res);
    (async () => {
      for (const item of items) {
        const { stream, size } = await mediaStorage.streamObject(item.objectId);
        if (size !== Number(item.size)) throw new Error("Sia object size does not match the stored media metadata.");
        const filename = `snapora-${item.kind}-${item.id}.${extensionForMime(item.mimeType) || "bin"}`;
        archive.append(Readable.fromWeb(stream), { name: filename });
      }
      await archive.finalize();
    })().catch(failArchive);
  };

  app.get("/api/health", (req, res) => res.json({ status: "ok" }));

  app.post("/api/admin/login", loginLimiter, (req, res, next) => {
    const username = req.body?.username;
    const password = req.body?.password;
    if (!sessions.verifyCredentials(username, password)) {
      return next(new ApiError(401, "INVALID_CREDENTIALS", "Username or password is incorrect."));
    }
    return res.json(sessions.create());
  });

  app.use("/api/admin", authenticate);

  app.get("/api/admin/me", (req, res) => {
    res.json({ authenticated: true });
  });

  app.post("/api/admin/logout", (req, res) => {
    sessions.destroy(req.adminToken);
    res.status(204).end();
  });

  app.get("/api/admin/dashboard", (req, res) => {
    res.json(store.dashboard());
  });

  app.get("/api/admin/events", (req, res) => {
    res.json({ events: store.listEvents() });
  });

  app.post("/api/admin/events", async (req, res, next) => {
    try {
      const event = await store.createEvent(validateEventInput(req.body));
      res.status(201).json({ event });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/admin/events/:eventId", async (req, res, next) => {
    try {
      if (!EVENT_ID.test(req.params.eventId)) throw new ApiError(400, "INVALID_EVENT_ID", "The event ID is invalid.");
      const event = await store.updateEvent(req.params.eventId, validateEventInput(req.body));
      if (!event) throw new ApiError(404, "EVENT_NOT_FOUND", "This event does not exist.");
      res.json({ event });
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/admin/events/:eventId/status", async (req, res, next) => {
    try {
      if (!EVENT_ID.test(req.params.eventId)) throw new ApiError(400, "INVALID_EVENT_ID", "The event ID is invalid.");
      const status = req.body?.status;
      if (!["open", "closed"].includes(status)) throw new ApiError(400, "INVALID_STATUS", "Status must be open or closed.");
      const event = await store.updateEventStatus(req.params.eventId, status);
      if (!event) throw new ApiError(404, "EVENT_NOT_FOUND", "This event does not exist.");
      res.json({ event });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/admin/events/:eventId", async (req, res, next) => {
    try {
      if (!EVENT_ID.test(req.params.eventId)) throw new ApiError(400, "INVALID_EVENT_ID", "The event ID is invalid.");
      const result = await store.deleteEvent(req.params.eventId);
      if (result.error === "EVENT_NOT_FOUND") throw new ApiError(404, "EVENT_NOT_FOUND", "This event does not exist.");
      if (result.error === "UPLOADS_IN_PROGRESS") throw new ApiError(409, "UPLOADS_IN_PROGRESS", "Wait for in-progress uploads before deleting this event.");
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/admin/participants", (req, res, next) => {
    const eventId = req.query.eventId;
    if (eventId && !EVENT_ID.test(eventId)) return next(new ApiError(400, "INVALID_EVENT_ID", "The event ID is invalid."));
    return res.json({ participants: store.participants(eventId).map((participant) => ({
      ...participant,
      eventName: store.getEvent(participant.eventId)?.name || "Deleted event",
    })) });
  });

  app.get("/api/admin/media", (req, res, next) => {
    const { eventId, kind } = req.query;
    if (eventId && !EVENT_ID.test(eventId)) return next(new ApiError(400, "INVALID_EVENT_ID", "The event ID is invalid."));
    if (kind && !["photo", "video"].includes(kind)) return next(new ApiError(400, "INVALID_MEDIA_KIND", "Media type must be photo or video."));
    const limit = req.query.limit === undefined ? 50 : Number(req.query.limit);
    const offset = req.query.offset === undefined ? 0 : Number(req.query.offset);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) {
      return next(new ApiError(400, "INVALID_PAGINATION", "Media pagination parameters are invalid."));
    }
    const allMedia = store.listMedia({ eventId, kind });
    return res.json({
      media: allMedia.slice(offset, offset + limit),
      pagination: { total: allMedia.length, limit, offset },
    });
  });

  app.get("/api/admin/media/:mediaId/stream-link", (req, res, next) => {
    if (!EVENT_ID.test(req.params.mediaId)) return next(new ApiError(400, "INVALID_MEDIA_ID", "The media ID is invalid."));
    if (req.query.download !== undefined && !["0", "1"].includes(req.query.download)) {
      return next(new ApiError(400, "INVALID_DOWNLOAD_MODE", "The media download option is invalid."));
    }
    if (!store.getMedia(req.params.mediaId)) return next(new ApiError(404, "MEDIA_NOT_FOUND", "This media item does not exist."));
    const url = issueMediaCapability({
      type: "media",
      mediaId: req.params.mediaId,
      attachment: req.query.download === "1",
    });
    res.set("Cache-Control", "private, no-store");
    return res.json({ url });
  });

  app.post("/api/admin/media/archive-link", (req, res, next) => {
    const mediaIds = req.body?.mediaIds;
    if (!Array.isArray(mediaIds) || mediaIds.length < 1 || mediaIds.length > MAX_ARCHIVE_ITEMS
      || mediaIds.some((id) => typeof id !== "string" || !EVENT_ID.test(id))
      || new Set(mediaIds).size !== mediaIds.length) {
      return next(new ApiError(400, "INVALID_MEDIA_SELECTION", `Select between 1 and ${MAX_ARCHIVE_ITEMS} unique media items.`));
    }

    const items = mediaIds.map((id) => store.getMedia(id));
    if (items.some((item) => !item)) {
      return next(new ApiError(404, "MEDIA_NOT_FOUND", "One or more selected media items no longer exist."));
    }
    const url = issueMediaCapability({ type: "archive", mediaIds });
    res.set("Cache-Control", "private, no-store");
    return res.json({ url });
  });

  app.get("/api/admin/media/:mediaId/content", (req, res, next) => {
    if (!EVENT_ID.test(req.params.mediaId)) return next(new ApiError(400, "INVALID_MEDIA_ID", "The media ID is invalid."));
    const item = store.getMedia(req.params.mediaId);
    if (!item) return next(new ApiError(404, "MEDIA_NOT_FOUND", "This media item does not exist."));
    return streamMedia(req, res, next, item, false);
  });

  app.get("/api/admin/media/:mediaId/download", (req, res, next) => {
    if (!EVENT_ID.test(req.params.mediaId)) return next(new ApiError(400, "INVALID_MEDIA_ID", "The media ID is invalid."));
    const item = store.getMedia(req.params.mediaId);
    if (!item) return next(new ApiError(404, "MEDIA_NOT_FOUND", "This media item does not exist."));
    return streamMedia(req, res, next, item, true);
  });

  app.get("/api/media-stream/:token", (req, res, next) => {
    const capability = mediaCapabilities.get(req.params.token);
    if (!capability || capability.expiresAt <= Date.now()) {
      mediaCapabilities.delete(req.params.token);
      return next(new ApiError(404, "MEDIA_LINK_EXPIRED", "This private media link is no longer available."));
    }
    if (capability.type === "media") {
      const item = store.getMedia(capability.mediaId);
      if (!item) return next(new ApiError(404, "MEDIA_NOT_FOUND", "This media item no longer exists."));
      return streamMedia(req, res, next, item, capability.attachment);
    }
    const items = capability.mediaIds.map((id) => store.getMedia(id));
    if (items.some((item) => !item)) {
      return next(new ApiError(404, "MEDIA_NOT_FOUND", "One or more selected media items no longer exist."));
    }
    return streamArchive(items, res, next);
  });

  app.delete("/api/admin/media/:mediaId", async (req, res, next) => {
    try {
      if (!EVENT_ID.test(req.params.mediaId)) throw new ApiError(400, "INVALID_MEDIA_ID", "The media ID is invalid.");
      const deleted = await store.deleteMedia(req.params.mediaId);
      if (!deleted) throw new ApiError(404, "MEDIA_NOT_FOUND", "This media item does not exist.");
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/public/events/:eventId", (req, res, next) => {
    if (!EVENT_ID.test(req.params.eventId)) return next(new ApiError(400, "INVALID_EVENT_ID", "The event ID is invalid."));
    const event = store.getEvent(req.params.eventId);
    if (!event) return next(new ApiError(404, "EVENT_NOT_FOUND", "This event link is not valid."));
    return res.json({ event: { id: event.id, name: event.name, date: event.date, status: event.status } });
  });

  app.post("/api/public/events/:eventId/media", uploadLimiter, (req, res, next) => {
    const { eventId } = req.params;
    const participantId = req.get("X-Participant-Id") || "";
    const clientMediaId = req.get("X-Capture-Id") || "";
    const kind = req.get("X-Media-Kind") || "";
    if (!EVENT_ID.test(eventId)) return next(new ApiError(400, "INVALID_EVENT_ID", "The event ID is invalid."));
    if (!PARTICIPANT_ID.test(participantId)) return next(new ApiError(400, "INVALID_PARTICIPANT_ID", "The anonymous participant session ID is invalid."));
    if (!EVENT_ID.test(clientMediaId)) return next(new ApiError(400, "INVALID_CAPTURE_ID", "The capture ID is invalid."));
    if (!["photo", "video"].includes(kind)) return next(new ApiError(400, "INVALID_MEDIA_KIND", "Media type must be photo or video."));

    const existing = store.getMediaByClientId(eventId, participantId, clientMediaId);
    if (existing) {
      if (existing.kind !== kind) return next(new ApiError(409, "CAPTURE_ID_CONFLICT", "The capture ID was already used for a different media type."));
      return res.status(200).json({ media: mediaPublic(existing) });
    }
    const reservation = store.reserveUpload(eventId, participantId, kind, clientMediaId);
    if (reservation.error === "EVENT_NOT_FOUND") return next(new ApiError(404, "EVENT_NOT_FOUND", "This event link is not valid."));
    if (reservation.error === "EVENT_CLOSED") return next(new ApiError(409, "EVENT_CLOSED", "This event is closed and cannot receive new media."));
    if (reservation.error === "UPLOAD_LIMIT_REACHED") return next(new ApiError(409, "UPLOAD_LIMIT_REACHED", "This participant has reached the event media limit."));
    if (reservation.error === "CAPTURE_IN_PROGRESS") return next(new ApiError(409, "CAPTURE_IN_PROGRESS", "This capture is already being uploaded."));
    req.uploadReservation = reservation;
    req.participantId = participantId;
    req.clientMediaId = clientMediaId;
    req.mediaKind = kind;
    return next();
  }, (req, res, next) => {
    const upload = multer({
      storage: multer.diskStorage({
        destination: (request, file, callback) => callback(null, store.stagingDir),
        filename: (request, file, callback) => {
          const extension = extensionForMime(file.mimetype);
          callback(null, `${randomUUID()}.${extension || "bin"}`);
        },
      }),
      limits: {
        fileSize: req.mediaKind === "photo" ? MAX_PHOTO_BYTES : MAX_VIDEO_BYTES,
        files: 1,
        fields: 0,
        parts: 1,
      },
      fileFilter: (request, file, callback) => {
        if (mediaKindForMime(file.mimetype) !== req.mediaKind) {
          return callback(new ApiError(415, "UNSUPPORTED_MEDIA_TYPE", "The file type is not supported for this capture."));
        }
        return callback(null, true);
      },
    }).single("file");
    upload(req, res, (error) => {
      if (error) {
        req.uploadReservation.release();
        return next(error);
      }
      return next();
    });
  }, async (req, res, next) => {
    let objectId;
    let persisted = false;
    try {
      const file = req.file;
      if (!file) throw new ApiError(400, "FILE_REQUIRED", "Attach one photo or video file.");
      if (!(await hasValidSignature(file.path, file.mimetype))) {
        throw new ApiError(415, "INVALID_MEDIA_CONTENT", "The file content does not match its media type.");
      }
      const event = store.getEvent(req.params.eventId);
      if (!event || event.status !== "open") {
        throw new ApiError(event ? 409 : 404, event ? "EVENT_CLOSED" : "EVENT_NOT_FOUND",
          event ? "This event is closed and cannot receive new media." : "This event link is not valid.");
      }
      objectId = await mediaStorage.uploadFile(file.path);
      const record = {
        id: randomUUID(),
        clientMediaId: req.clientMediaId,
        eventId: req.params.eventId,
        participantId: req.participantId,
        kind: req.mediaKind,
        mimeType: file.mimetype,
        objectId,
        size: file.size,
        createdAt: new Date().toISOString(),
      };
      const result = await store.createMedia(record);
      if (result.error) {
        if (result.error === "UPLOAD_LIMIT_REACHED") {
          throw new ApiError(409, result.error, "This participant has reached the event media limit.");
        }
        throw new ApiError(result.error === "EVENT_CLOSED" ? 409 : 404,
          result.error, result.error === "EVENT_CLOSED"
            ? "This event is closed and cannot receive new media."
            : "This event link is not valid.");
      }
      persisted = result.media.objectId === objectId;
      if (!persisted) {
        const duplicateObjectId = objectId;
        objectId = null;
        await mediaStorage.deleteObjects([duplicateObjectId]);
      }
      return res.status(persisted ? 201 : 200).json({ media: mediaPublic(result.media) });
    } catch (error) {
      if (objectId && !persisted) {
        try {
          await mediaStorage.deleteObjects([objectId]);
        } catch (cleanupError) {
          console.error("Sia media cleanup failed after an unsuccessful upload.");
          error = new AggregateError([error, cleanupError], "Media upload failed and its Sia object could not be fully removed.");
        }
      }
      return next(error);
    } finally {
      req.uploadReservation.release();
      if (req.file?.path) {
        try {
          await removeUploadedFile(req.file.path);
        } catch {
          console.error("Temporary media staging cleanup failed.");
        }
      }
    }
  });

  app.use((req, res, next) => next(new ApiError(404, "NOT_FOUND", "The requested API route does not exist.")));

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    const status = error instanceof ApiError ? error.status
      : error instanceof multer.MulterError ? (error.code === "LIMIT_FILE_SIZE" ? 413 : 400)
        : error.type === "entity.parse.failed" ? 400
        : 500;
    const code = error instanceof ApiError ? error.code
      : error instanceof multer.MulterError ? (error.code === "LIMIT_FILE_SIZE" ? "FILE_TOO_LARGE" : "INVALID_UPLOAD")
        : error.type === "entity.parse.failed" ? "INVALID_JSON"
        : "INTERNAL_ERROR";
    const message = error instanceof ApiError ? error.message
      : error instanceof multer.MulterError ? (error.code === "LIMIT_FILE_SIZE"
        ? "The file exceeds the allowed size for this media type."
        : "The upload request is invalid.")
        : error.type === "entity.parse.failed" ? "The request body is not valid JSON."
        : "The server could not complete this request.";
    if (status === 500) console.error("API request failed:", error.message);
    return res.status(status).json({ error: { code, message } });
  });

  return { app, store, sessions };
}
