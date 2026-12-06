import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { connectSiaStorage } from "./siaStorage.js";

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(serverDirectory, "..", ".env") });

try {
  const config = loadConfig();
  const mediaStorage = await connectSiaStorage(config);
  const { app } = await createApp({ config, mediaStorage });
  app.listen(config.port, "127.0.0.1", () => {
    console.log(`Snapora API listening on port ${config.port}.`);
    console.log(`Allowed frontend origins: ${[...config.allowedOrigins].join(", ")}`);
    console.log(`Metadata and upload staging: ${config.storageDir}`);
  });
} catch (error) {
  console.error(`Snapora API startup failed: ${error.message}`);
  process.exitCode = 1;
}
