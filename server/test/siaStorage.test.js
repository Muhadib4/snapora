import assert from "node:assert/strict";
import { test } from "node:test";
import { SiaMediaStorage } from "../src/siaStorage.js";

test("Sia uploads from a disk path and pins the returned object before exposing its ID", async () => {
  const pinnedObject = { id: () => "object-id" };
  const calls = [];
  const sdk = {
    uploadPath: async (target, filePath) => {
      calls.push(["uploadPath", target, filePath]);
      return pinnedObject;
    },
    pinObject: async (object) => calls.push(["pinObject", object]),
  };
  const storage = new SiaMediaStorage(sdk, () => ({ fresh: true }));

  assert.equal(await storage.uploadFile("capture.mp4"), "object-id");
  assert.deepEqual(calls, [
    ["uploadPath", { fresh: true }, "capture.mp4"],
    ["pinObject", pinnedObject],
  ]);
});

test("failed Sia pinning deletes the object, prunes unused slabs, and rejects", async () => {
  const calls = [];
  const sdk = {
    uploadPath: async () => ({ id: () => "un-pinned-object" }),
    pinObject: async () => { throw new Error("indexer unavailable"); },
    deleteObject: async (id) => calls.push(["deleteObject", id]),
    pruneSlabs: async () => calls.push(["pruneSlabs"]),
  };
  const storage = new SiaMediaStorage(sdk, () => ({}));

  await assert.rejects(storage.uploadFile("capture.png"), /indexer unavailable/);
  assert.deepEqual(calls, [
    ["deleteObject", "un-pinned-object"],
    ["pruneSlabs"],
  ]);
});

test("Sia downloads use a bounded stream and deletion unpins orphaned slabs", async () => {
  const bytes = Buffer.from("0123456789");
  const pinnedObject = { size: () => BigInt(bytes.length) };
  const calls = [];
  const sdk = {
    object: async (id) => {
      calls.push(["object", id]);
      return pinnedObject;
    },
    download: (object, options) => {
      calls.push(["download", object, options]);
      return new ReadableStream({
        start(controller) {
          controller.enqueue(bytes.subarray(Number(options.offset), Number(options.offset + options.length)));
          controller.close();
        },
      });
    },
    deleteObject: async (id) => calls.push(["deleteObject", id]),
    pruneSlabs: async () => calls.push(["pruneSlabs"]),
  };
  const storage = new SiaMediaStorage(sdk, () => ({}));
  const { stream, size } = await storage.streamObject("object-id", { start: 2, length: 4 });
  assert.equal(size, bytes.length);
  assert.deepEqual(Buffer.from(await new Response(stream).arrayBuffer()), Buffer.from("2345"));
  await storage.deleteObjects(["object-id"]);
  assert.deepEqual(calls, [
    ["object", "object-id"],
    ["download", pinnedObject, { offset: 2n, length: 4n }],
    ["deleteObject", "object-id"],
    ["pruneSlabs"],
  ]);
});

test("Sia deletion reports both object removal and slab pruning failures", async () => {
  const sdk = {
    deleteObject: async () => { throw new Error("indexer delete failed"); },
    pruneSlabs: async () => { throw new Error("slab pruning failed"); },
  };
  const storage = new SiaMediaStorage(sdk, () => ({}));

  await assert.rejects(storage.deleteObjects(["object-id"]), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.equal(error.errors.length, 2);
    assert.deepEqual(error.deletedObjectIds, []);
    return true;
  });
});

test("Sia deletion skips null object IDs and records partially deleted IDs on error", async () => {
  const calls = [];
  const sdk = {
    deleteObject: async (id) => {
      calls.push(["deleteObject", id]);
      if (id === "second-id") throw new Error("second delete failed");
    },
    pruneSlabs: async () => calls.push(["pruneSlabs"]),
  };
  const storage = new SiaMediaStorage(sdk, () => ({}));

  await storage.deleteObjects([null, "", undefined]);
  assert.deepEqual(calls, []);

  await assert.rejects(storage.deleteObjects([null, "first-id", "second-id"]), (error) => {
    assert.ok(error instanceof AggregateError);
    assert.deepEqual(error.deletedObjectIds, ["first-id"]);
    return true;
  });
  assert.deepEqual(calls, [
    ["deleteObject", "first-id"],
    ["deleteObject", "second-id"],
    ["pruneSlabs"],
  ]);
});
