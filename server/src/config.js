import path from "node:path";
import { fileURLToPath } from "node:url";

const serverDirectory = path.dirname(fileURLToPath(import.meta.url));

export function loadConfig(env = process.env) {
  const username = env.ADMIN_USERNAME?.trim();
  const password = env.ADMIN_PASSWORD;
  const origins = (env.FRONTEND_ORIGINS || "http://localhost:5173")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean);

  if (!username || username.length > 100) {
    throw new Error("ADMIN_USERNAME must be set and no longer than 100 characters.");
  }
  if (!password || password.length < 12) {
    throw new Error("ADMIN_PASSWORD must contain at least 12 characters.");
  }
  if (origins.some((origin) => {
    try {
      return new URL(origin).origin !== origin;
    } catch {
      return true;
    }
  })) {
    throw new Error("FRONTEND_ORIGINS must contain comma-separated origins without paths.");
  }

  const trustProxy = env.TRUST_PROXY || "0";
  if (!/^(0|1|true|false|\d+)$/.test(trustProxy)) {
    throw new Error("TRUST_PROXY must be 0, 1, true, false, or a hop count.");
  }

  let siaIndexerUrl;
  try {
    siaIndexerUrl = new URL(env.SIA_INDEXER_URL || "https://sia.storage");
  } catch {
    throw new Error("SIA_INDEXER_URL must be a valid HTTPS URL.");
  }
  if (siaIndexerUrl.protocol !== "https:" || siaIndexerUrl.username || siaIndexerUrl.password) {
    throw new Error("SIA_INDEXER_URL must be a valid HTTPS URL.");
  }

  return {
    port: Number(env.PORT || 3001),
    databaseUrl: env.DATABASE_URL?.trim() || "",
    username,
    password,
    allowedOrigins: new Set(origins),
    storageDir: path.resolve(
    serverDirectory,
    "..",
    env.STORAGE_DIR?.trim() ||
        (env.NODE_ENV === "production" ? "/tmp/snapora-storage" : "storage"),
    ),
    siaAppId: env.SIA_APP_ID?.trim() || "",
    siaAppKey: env.SIA_APP_KEY?.trim() || "",
    siaIndexerUrl: `${siaIndexerUrl.origin}${siaIndexerUrl.pathname.replace(/\/$/, "")}`,
    siaServiceUrl: env.SIA_SERVICE_URL?.trim() || "https://snapora-mu.vercel.app",
    trustProxy: trustProxy === "true" ? true
      : trustProxy === "false" ? false
        : Number(trustProxy),
    requireHttps: env.REQUIRE_HTTPS === "true"
      || (env.REQUIRE_HTTPS !== "false" && env.NODE_ENV === "production"),
    sessionTtlMs: 8 * 60 * 60 * 1000,
  };
}
