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
    if (this.failDeletes) throw new Error("Sia delete failed.");
    for (const objectId of objectIds) {
      this.deletedObjectIds.push(objectId);
      this.objects.delete(objectId);
    }
    if (objectIds.length) this.pruneCalls += 1;
  }
}
