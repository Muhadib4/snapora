import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { Readable } from "node:stream";

export class FakeSiaStorage {
  constructor() {
    this.objects = new Map();
    this.deletedObjectIds = [];
    this.streamedObjectIds = [];
    this.pruneCalls = 0;
    this.failUploads = false;
    this.failDeletes = false;
    this.failDeleteIds = new Set();
  }

  async uploadFile(filePath) {
    if (this.failUploads) throw new Error("Sia upload failed.");
    const objectId = `sia-${randomUUID()}`;
    this.objects.set(objectId, await readFile(filePath));
    return objectId;
  }

  async streamObject(objectId, range) {
    const bytes = this.objects.get(objectId);
    if (!bytes) throw new Error("Sia object is unavailable.");
    this.streamedObjectIds.push(objectId);
    const body = range
      ? bytes.subarray(range.start, range.start + range.length)
      : bytes;
    return { stream: Readable.toWeb(Readable.from([body])), size: bytes.length };
  }

  async deleteObjects(objectIds) {
    const targets = objectIds.filter((objectId) => typeof objectId === "string" && objectId.length > 0);
    if (targets.length === 0) return;
    if (this.failDeletes) {
      const error = new Error("Sia delete failed.");
      error.deletedObjectIds = [];
      throw error;
    }
    const deletedObjectIds = [];
    const errors = [];
    for (const objectId of targets) {
      if (this.failDeleteIds.has(objectId)) {
        errors.push(new Error(`Sia delete failed for ${objectId}.`));
        continue;
      }
      this.deletedObjectIds.push(objectId);
      this.objects.delete(objectId);
      deletedObjectIds.push(objectId);
    }
    this.pruneCalls += 1;
    if (errors.length) {
      const aggregate = new AggregateError(errors, "Sia delete partially failed.");
      aggregate.deletedObjectIds = deletedObjectIds;
      throw aggregate;
    }
  }
}
