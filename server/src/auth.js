import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

function digest(value) {
  return createHash("sha256").update(value).digest();
}

export class AdminSessions {
  constructor(config) {
    this.config = config;
    this.sessions = new Map();
  }

  verifyCredentials(username, password) {
    if (typeof username !== "string" || typeof password !== "string") return false;
    const usernameMatches = timingSafeEqual(digest(username), digest(this.config.username));
    const passwordMatches = timingSafeEqual(digest(password), digest(this.config.password));
    return usernameMatches && passwordMatches;
  }

  create() {
    const now = Date.now();
    for (const [token, expiresAt] of this.sessions) {
      if (expiresAt <= now) this.sessions.delete(token);
    }
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now + this.config.sessionTtlMs;
    this.sessions.set(token, expiresAt);
    return { token, expiresAt: new Date(expiresAt).toISOString() };
  }

  validate(token) {
    const expiresAt = this.sessions.get(token);
    if (!expiresAt) return false;
    if (expiresAt <= Date.now()) {
      this.sessions.delete(token);
      return false;
    }
    return true;
  }

  destroy(token) {
    this.sessions.delete(token);
  }
}

export function getBearerToken(header = "") {
  const match = /^Bearer ([A-Za-z0-9_-]{40,})$/.exec(header);
  return match?.[1] || null;
}
