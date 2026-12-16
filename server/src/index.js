import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Pool } from "pg";
import { loadConfig } from "./config.js";
import { createApp } from "./app.js";
import { connectSiaStorage } from "./siaStorage.js";

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(serverDirectory, "..", ".env") });

let databasePool;
let server;
let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;
  console.log(`Snapora API shutting down after ${signal}.`);
  try {
    if (server) {
      await new Promise((resolve, reject) => {
        const forceCloseTimer = setTimeout(() => {
          server.closeAllConnections?.();
        }, 5_000);
        forceCloseTimer.unref();
        server.close((error) => {
          clearTimeout(forceCloseTimer);
          if (error) reject(error);
          else resolve();
        });
        server.closeIdleConnections?.();
      });
    }
    console.log("Snapora API shutdown complete.");
  } catch (error) {
    console.error(`Snapora API shutdown failed: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await databasePool?.end().catch((error) => {
      console.error(`PostgreSQL pool shutdown failed: ${error.message}`);
      process.exitCode = 1;
    });
  }
}

process.once("SIGINT", () => {
  void shutdown("SIGINT");
});
process.once("SIGTERM", () => {
  void shutdown("SIGTERM");
});

try {
  const config = loadConfig();
  if (!config.databaseUrl) {
    throw new Error("DATABASE_URL must be configured.");
  }
  databasePool = new Pool({
    connectionString: config.databaseUrl,
    max: 10,
    connectionTimeoutMillis: 10_000,
  });
  databasePool.on("error", () => {
    console.error("Unexpected error from an idle PostgreSQL connection.");
  });
  const mediaStorage = await connectSiaStorage(config);
  const { app } = await createApp({ config, mediaStorage, databasePool });
  server = app.listen(config.port, "0.0.0.0", () => {
    console.log(`Snapora API listening on port ${config.port}.`);
    console.log(
      `Allowed frontend origins: ${[...config.allowedOrigins].join(", ")}`,
    );
    console.log(`Media staging: ${config.storageDir}`);
  });
} catch (error) {
  console.error(`Snapora API startup failed: ${error.message}`);
  await databasePool?.end().catch(() => {});
  process.exitCode = 1;
}
