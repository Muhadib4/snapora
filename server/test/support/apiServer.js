import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { loadConfig } from "../../src/config.js";
import { createApp } from "../../src/app.js";
import { FakeSiaStorage } from "./fakeSiaStorage.js";

const storageDir = await mkdtemp(path.join(os.tmpdir(), "snapora-e2e-"));
const config = loadConfig({
  ADMIN_USERNAME: "e2e-admin",
  ADMIN_PASSWORD: "e2e-shared-admin-password",
  FRONTEND_ORIGINS: "http://127.0.0.1:5173",
  PORT: "3001",
});
const mediaStorage = new FakeSiaStorage();
const { app } = await createApp({ config, storageDir, mediaStorage });
const server = app.listen(3001, "127.0.0.1");

async function shutdown() {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  await rm(storageDir, { recursive: true, force: true });
  process.exit(0);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
