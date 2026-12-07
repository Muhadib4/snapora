const DATABASE_NAME = "snapora-captures";
const STORE_NAME = "media";
const DATABASE_VERSION = 3;
const PHOTO_LIMIT = 10;
const VIDEO_LIMIT = 3;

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
    const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
    request.onupgradeneeded = () => {
      const database = request.result;
      const store = database.objectStoreNames.contains(STORE_NAME)
        ? request.transaction.objectStore(STORE_NAME)
        : database.createObjectStore(STORE_NAME, { keyPath: "id" });
      if (!store.indexNames.contains("sessionId")) {
        store.createIndex("sessionId", "sessionId", { unique: false });
      }
      if (!store.indexNames.contains("eventId")) {
        store.createIndex("eventId", "eventId", { unique: false });
      }
      if (!store.indexNames.contains("sessionCreatedAt")) {
        store.createIndex("sessionCreatedAt", ["sessionId", "createdAt"], { unique: false });
      }
      if (!store.indexNames.contains("sessionEventCreatedAt")) {
        store.createIndex("sessionEventCreatedAt", ["sessionId", "eventId", "createdAt"], { unique: false });
      }
      if (!store.indexNames.contains("sessionKind")) {
        store.createIndex("sessionKind", ["sessionId", "kind"], { unique: false });
      }
      if (!store.indexNames.contains("sessionEventKind")) {
        store.createIndex("sessionEventKind", ["sessionId", "eventId", "kind"], { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Could not open local storage."));
    request.onblocked = () => reject(new Error("Local storage is busy in another Snapora tab."));
  });
}

function runRequest(database, mode, operation) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, mode);
    const request = operation(transaction.objectStore(STORE_NAME));
    let result;
    request.onsuccess = () => {
      result = request.result;
    };
    request.onerror = () => reject(request.error || new Error("Could not access saved captures."));
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(transaction.error || new Error("Could not access saved captures."));
    transaction.onabort = () => reject(transaction.error || new Error("The capture operation was cancelled."));
  });
}

function readPage(database, indexName, lower, upper, offset, limit) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, "readonly");
    const request = transaction.objectStore(STORE_NAME)
      .index(indexName)
      .openCursor(IDBKeyRange.bound(lower, upper), "prev");
    const items = [];
    let skipped = 0;
    let hasMore = false;

    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      if (skipped < offset) {
        skipped += 1;
        cursor.continue();
        return;
      }
      if (items.length === limit) {
        hasMore = true;
        return;
      }
      items.push(cursor.value);
      cursor.continue();
    };
    request.onerror = () => reject(request.error || new Error("Could not read saved captures."));
    transaction.oncomplete = () => resolve({ items, hasMore });
    transaction.onerror = () => reject(transaction.error || new Error("Could not read saved captures."));
    transaction.onabort = () => reject(transaction.error || new Error("The capture query was cancelled."));
  });
}

export async function createMediaRepository() {
  if (!window.indexedDB) throw new Error("This browser does not support local media storage.");
  const database = await openDatabase();
  const sessionId = getSessionId();

  return {
    PHOTO_LIMIT,
    VIDEO_LIMIT,
    sessionId,
    async load(eventId) {
      const items = await runRequest(database, "readonly", (store) => store.getAll());
      return items.filter((item) => item.sessionId === sessionId && (!eventId || item.eventId === eventId));
    },
    async loadPage(eventId, offset, limit) {
      if (!Number.isInteger(offset) || offset < 0 || !Number.isInteger(limit) || limit < 1) {
        throw new RangeError("Capture page offset and limit must be non-negative integers.");
      }
      const indexName = eventId ? "sessionEventCreatedAt" : "sessionCreatedAt";
      const lower = eventId ? [sessionId, eventId, ""] : [sessionId, ""];
      const upper = eventId ? [sessionId, eventId, "\uffff"] : [sessionId, "\uffff"];
      return readPage(database, indexName, lower, upper, offset, limit);
    },
    async count(kind, eventId) {
      const indexName = eventId ? "sessionEventKind" : "sessionKind";
      const key = eventId ? [sessionId, eventId, kind] : [sessionId, kind];
      return runRequest(database, "readonly", (store) => store.index(indexName).count(key));
    },
    async add(kind, blob, { eventId, ratio } = {}) {
      return new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const request = store.index("sessionId").getAll(sessionId);
        const limit = kind === "photo" ? PHOTO_LIMIT : VIDEO_LIMIT;
        let id;
        let limitError;

        request.onsuccess = () => {
          const count = request.result.filter((item) => (
            item.kind === kind && (!eventId || item.eventId === eventId)
          )).length;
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
            eventId: eventId || null,
            kind,
            blob,
            ratio: kind === "photo" ? ratio || "9:16" : null,
            uploadStatus: eventId ? "pending" : "local-only",
            uploadAttempts: 0,
            nextUploadAt: 0,
            uploadError: null,
            createdAt: new Date().toISOString(),
          });
        };
        request.onerror = () => reject(request.error || new Error("Could not check the capture limit."));
        transaction.oncomplete = () => resolve(id);
        transaction.onerror = () => reject(limitError || transaction.error || new Error("The capture could not be saved."));
        transaction.onabort = () => reject(limitError || transaction.error || new Error("The capture could not be saved."));
      });
    },
    async remove(id) {
      await runRequest(database, "readwrite", (store) => store.delete(id));
    },
    async pendingUploads(eventId, force = false) {
      const items = await this.load(eventId);
      const now = Date.now();
      return items.filter((item) => item.uploadStatus === "pending" && (force || (item.nextUploadAt || 0) <= now));
    },
    async updateUpload(id, { status, error = null, retry = false }) {
      return new Promise((resolve, reject) => {
        const transaction = database.transaction(STORE_NAME, "readwrite");
        const store = transaction.objectStore(STORE_NAME);
        const request = store.get(id);
        let updated;
        request.onsuccess = () => {
          if (!request.result || request.result.sessionId !== sessionId) {
            transaction.abort();
            return;
          }
          const item = request.result;
          const attempts = retry ? (item.uploadAttempts || 0) + 1 : item.uploadAttempts || 0;
          const delay = Math.min(5 * 60_000, 5_000 * (2 ** Math.min(attempts - 1, 6)));
          updated = {
            ...item,
            uploadStatus: status,
            uploadAttempts: attempts,
            uploadError: error,
            uploadedAt: status === "uploaded" ? new Date().toISOString() : item.uploadedAt || null,
            nextUploadAt: retry ? Date.now() + delay : 0,
          };
          store.put(updated);
        };
        request.onerror = () => reject(request.error || new Error("Could not read the capture upload status."));
        transaction.oncomplete = () => resolve(updated);
        transaction.onerror = () => reject(transaction.error || new Error("Could not update the capture upload status."));
        transaction.onabort = () => reject(transaction.error || new Error("The capture upload status update was cancelled."));
      });
    },
  };
}
