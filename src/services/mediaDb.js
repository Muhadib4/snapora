const DATABASE_NAME = "snapora-captures";
const STORE_NAME = "media";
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
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const store = request.result.createObjectStore(STORE_NAME, { keyPath: "id" });
      store.createIndex("sessionId", "sessionId", { unique: false });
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

export async function createMediaRepository() {
  if (!window.indexedDB) throw new Error("This browser does not support local media storage.");
  const database = await openDatabase();
  const sessionId = getSessionId();

  return {
    PHOTO_LIMIT,
    VIDEO_LIMIT,
    sessionId,
    async load() {
      const items = await runRequest(database, "readonly", (store) => store.getAll());
      return items.filter((item) => item.sessionId === sessionId);
    },
    async add(kind, blob) {
      return new Promise((resolve, reject) => {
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
          store.add({ id, sessionId, kind, blob, createdAt: new Date().toISOString() });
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
  };
}
