import { AppKey, Builder, PinnedObject, initSia } from "@siafoundation/sia-storage";

const HEX_32_BYTE_KEY = /^[\da-f]{64}$/i;

export async function connectSiaStorage(config) {
  if (!HEX_32_BYTE_KEY.test(config.siaAppId || "") || !HEX_32_BYTE_KEY.test(config.siaAppKey || "")) {
    throw new Error("SIA_APP_ID and SIA_APP_KEY must each be a 32-byte hexadecimal value.");
  }

  await initSia();
  const appMeta = {
    id: Buffer.from(config.siaAppId, "hex"),
    name: "Snapora",
    description: "Private event photo and video storage",
    serviceUrl: config.siaServiceUrl,
  };
  const builder = new Builder(config.siaIndexerUrl, appMeta);
  const sdk = await builder.connected(new AppKey(Buffer.from(config.siaAppKey, "hex")));
  if (!sdk) throw new Error("Sia Storage rejected the configured application key.");
  return new SiaMediaStorage(sdk);
}

export class SiaMediaStorage {
  constructor(sdk, createPinnedObject = () => new PinnedObject()) {
    this.sdk = sdk;
    this.createPinnedObject = createPinnedObject;
  }

  async uploadFile(filePath) {
    let object;
    try {
      object = await this.sdk.uploadPath(this.createPinnedObject(), filePath);
      await this.sdk.pinObject(object);
      return object.id();
    } catch (error) {
      const cleanupErrors = [];
      if (object) {
        try {
          await this.sdk.deleteObject(object.id());
        } catch (cleanupError) {
          cleanupErrors.push(cleanupError);
        }
      }
      try {
        await this.sdk.pruneSlabs();
      } catch (cleanupError) {
        cleanupErrors.push(cleanupError);
      }
      if (cleanupErrors.length) {
        throw new AggregateError([error, ...cleanupErrors], "Sia upload failed and remote cleanup was incomplete.");
      }
      throw error;
    }
  }

  async streamObject(objectId, range) {
    const object = await this.sdk.object(objectId);
    const size = Number(object.size());
    if (!Number.isSafeInteger(size) || size < 0) {
      throw new Error("Sia returned an invalid object size.");
    }
    const options = range
      ? { offset: BigInt(range.start), length: BigInt(range.length) }
      : undefined;
    return { stream: this.sdk.download(object, options), size };
  }

  async deleteObjects(objectIds) {
    const targets = objectIds.filter((objectId) => typeof objectId === "string" && objectId.length > 0);
    if (targets.length === 0) return;
    const deletedObjectIds = [];
    const errors = [];
    for (const objectId of targets) {
      try {
        await this.sdk.deleteObject(objectId);
        deletedObjectIds.push(objectId);
      } catch (error) {
        errors.push(error);
      }
    }
    try {
      await this.sdk.pruneSlabs();
    } catch (error) {
      errors.push(error);
    }
    if (errors.length) {
      const aggregate = new AggregateError(errors, "Sia could not completely delete and unpin the media objects.");
      aggregate.deletedObjectIds = deletedObjectIds;
      throw aggregate;
    }
  }
}
