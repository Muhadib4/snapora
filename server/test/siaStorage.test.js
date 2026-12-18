
import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SiaMediaStorage } from "../src/siaStorage.js";

async function createTempFile(name, content) {
  const directory = await mkdtemp(join(tmpdir(), "snapora-sia-"));
  const filePath = join(directory, name);
  await writeFile(filePath, content);
  return { directory, filePath };
}

test("Sia uploads from a disk path and pins the returned object before exposing its ID", async () => {
  const { directory, filePath } = await createTempFile("capture.mp4", "video-data");

  try {
    const pinnedObject = { id: () => "object-id" };
    const calls = [];

    const sdk = {
      upload: async (target, source) => {
        const content = Buffer.from(
          await new Response(source).arrayBuffer()
        ).toString();

        calls.push(["upload", target, content]);
        return pinnedObject;
      },
      pinObject: async (object) => calls.push(["pinObject", object]),
    };

    const storage = new SiaMediaStorage(sdk, () => ({ fresh: true }));

    assert.equal(await storage.uploadFile(filePath), "object-id");
    assert.deepEqual(calls, [
      ["upload", { fresh: true }, "video-data"],
      ["pinObject", pinnedObject],
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("failed Sia pinning deletes the object, prunes unused slabs, and rejects", async () => {
  const { directory, filePath } = await createTempFile("capture.png", "image-data");

  try {
    const calls = [];

    const sdk = {
      upload: async (_target, source) => {
        await new Response(source).arrayBuffer();
        return { id: () => "un-pinned-object" };
      },
      pinObject: async () => {
        throw new Error("indexer unavailable");
      },
      deleteObject: async (id) => calls.push(["deleteObject", id]),
      pruneSlabs: async () => calls.push(["pruneSlabs"]),
    };

    const storage = new SiaMediaStorage(sdk, () => ({}));

    await assert.rejects(storage.uploadFile(filePath), /indexer unavailable/);
    assert.deepEqual(calls, [
      ["deleteObject", "un-pinned-object"],
      ["pruneSlabs"],
    ]);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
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
          controller.enqueue(
            bytes.subarray(
              Number(options.offset),
              Number(options.offset + options.length)
            )
          );
          controller.close();
        },
      });
    },
    deleteObject: async (id) => calls.push(["deleteObject", id]),
    pruneSlabs: async () => calls.push(["pruneSlabs"]),
  };

  const storage = new SiaMediaStorage(sdk, () => ({}));
  const { stream, size } = await storage.streamObject("object-id", {
    start: 2,
    length: 4,
  });

  assert.equal(size, bytes.length);
  assert.deepEqual(
    Buffer.from(await new Response(stream).arrayBuffer()),
    Buffer.from("2345")
  );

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
    deleteObject: async () => {
      throw new Error("indexer delete failed");
    },
    pruneSlabs: async () => {
      throw new Error("slab pruning failed");
    },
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
      if (id === "second-id") {
        throw new Error("second delete failed");
      }
    },
    pruneSlabs: async () => calls.push(["pruneSlabs"]),
  };

  const storage = new SiaMediaStorage(sdk, () => ({}));

  await storage.deleteObjects([null, "", undefined]);
  assert.deepEqual(calls, []);

  await assert.rejects(
    storage.deleteObjects([null, "first-id", "second-id"]),
    (error) => {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.deletedObjectIds, ["first-id"]);
      return true;
    }
  );

  assert.deepEqual(calls, [
    ["deleteObject", "first-id"],
    ["deleteObject", "second-id"],
    ["pruneSlabs"],
  ]);
});
