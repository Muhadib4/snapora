function cloneTables(tables) {
  return structuredClone(tables);
}

function result(rows = [], rowCount = rows.length) {
  return { rows, rowCount };
}

function normalize(sql) {
  return sql.trim().replace(/\s+/g, " ").toLowerCase();
}

function toLocalDate(dateString) {
  const [year, month, day] = String(dateString).split("-").map(Number);
  return new Date(year, month - 1, day);
}

function projectEventRow(row, statement) {
  if (statement.includes("to_char(event_date, 'yyyy-mm-dd')")) {
    return { ...row };
  }
  return { ...row, event_date: toLocalDate(row.event_date) };
}

function execute(tables, sql, values = []) {
  const statement = normalize(sql);
  if (statement.startsWith("create table") || statement.startsWith("create unique index")
    || statement.startsWith("create index") || statement.startsWith("select pg_advisory_xact_lock")) {
    return result();
  }
  if (statement.startsWith("select id from snapora_migrations")) {
    return result(tables.migrations.filter((migration) => migration.id === values[0]));
  }
  if (statement.startsWith("insert into snapora_migrations")) {
    const [id, completedAt] = values;
    if (tables.migrations.some((migration) => migration.id === id)) return result([], 0);
    const row = { id, completed_at: completedAt };
    tables.migrations.push(row);
    return result([], 1);
  }
  if (statement.startsWith("select (select count(*) from events)")) {
    return result([{
      events_count: String(tables.events.length),
      media_count: String(tables.media.length),
    }]);
  }
  if (statement.startsWith("select count(*) as media_count from media")) {
    const [eventId, participantId, kind] = values;
    const count = tables.media.filter((row) => row.event_id === eventId
      && row.participant_id === participantId && row.kind === kind).length;
    return result([{ media_count: String(count) }]);
  }
  if (statement.startsWith("select") && statement.includes("from events")) {
    const rows = [...tables.events];
    if (statement.includes("where id = $1")) {
      return result(rows.filter((row) => row.id === values[0]).slice(0, 1).map((row) => projectEventRow(row, statement)));
    }
    return result(
      rows
        .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.id.localeCompare(b.id))
        .map((row) => projectEventRow(row, statement)),
    );
  }
  if (statement.startsWith("select") && statement.includes("from media")) {
    let rows = [...tables.media];
    if (statement.includes("where id = $1")) rows = rows.filter((row) => row.id === values[0]);
    else if (statement.includes("where event_id = $1 and participant_id = $2 and client_media_id = $3")) {
      rows = rows.filter((row) => row.event_id === values[0]
        && row.participant_id === values[1] && row.client_media_id === values[2]);
    }
    return result(statement.includes("where") ? rows.slice(0, 1) : rows);
  }
  if (statement.startsWith("insert into events")) {
    const [id, name, eventDate, statusOrPhotoLimit, photoLimitOrVideoLimit, videoLimitOrCreatedAt, maybeCreatedAt, maybeUpdatedAt] = values;
    if (tables.events.some((row) => row.id === id)) return result([], 0);
    const status = values.length === 6 ? "closed" : statusOrPhotoLimit;
    const photoLimit = values.length === 6 ? statusOrPhotoLimit : photoLimitOrVideoLimit;
    const videoLimit = values.length === 6 ? photoLimitOrVideoLimit : videoLimitOrCreatedAt;
    const createdAt = values.length === 6 ? videoLimitOrCreatedAt : maybeCreatedAt;
    const updatedAt = values.length === 6 ? createdAt : maybeUpdatedAt;
    const row = {
      id, name, event_date: eventDate, status,
      photo_limit: photoLimit, video_limit: videoLimit,
      created_at: createdAt, updated_at: updatedAt,
    };
    tables.events.push(row);
    return result(statement.includes("returning") ? [projectEventRow(row, statement)] : [], 1);
  }
  if (statement.startsWith("insert into media")) {
    const [id, clientMediaId, eventId, participantId, kind, mimeType, objectId, size, createdAt, filename] = values;
    const duplicate = tables.media.some((row) => row.id === id || (clientMediaId && row.event_id === eventId
      && row.participant_id === participantId && row.client_media_id === clientMediaId));
    if (duplicate) return result([], 0);
    const row = {
      id, client_media_id: clientMediaId, event_id: eventId, participant_id: participantId,
      kind, mime_type: mimeType, object_id: objectId, size: String(size), created_at: createdAt, filename,
    };
    tables.media.push(row);
    return result(statement.includes("returning") ? [row] : [], 1);
  }
  if (statement.startsWith("update events set name")) {
    const [id, name, eventDate, updatedAt] = values;
    const row = tables.events.find((event) => event.id === id);
    if (!row) return result([], 0);
    Object.assign(row, { name, event_date: eventDate, updated_at: updatedAt });
    return result(statement.includes("returning") ? [projectEventRow(row, statement)] : [], 1);
  }
  if (statement.startsWith("update events set status")) {
    const [id, status, updatedAt] = values;
    const row = tables.events.find((event) => event.id === id);
    if (!row) return result([], 0);
    Object.assign(row, { status, updated_at: updatedAt });
    return result(statement.includes("returning") ? [projectEventRow(row, statement)] : [], 1);
  }
  if (statement.startsWith("update media set object_id")) {
    const [objectId, size, id] = values;
    const row = tables.media.find((media) => media.id === id && !media.object_id);
    if (!row) return result([], 0);
    Object.assign(row, { object_id: objectId, size: String(size), filename: null });
    return result(statement.includes("returning") ? [row] : [], 1);
  }
  if (statement.startsWith("update media set filename")) {
    const row = tables.media.find((media) => media.id === values[0]);
    if (!row) return result([], 0);
    row.filename = null;
    return result([], 1);
  }
  if (statement.startsWith("delete from media where event_id")) {
    const priorLength = tables.media.length;
    tables.media = tables.media.filter((row) => row.event_id !== values[0]);
    return result([], priorLength - tables.media.length);
  }
  if (statement.startsWith("delete from media where id = any")) {
    const ids = new Set(values[0] || []);
    const priorLength = tables.media.length;
    tables.media = tables.media.filter((row) => !ids.has(row.id));
    return result([], priorLength - tables.media.length);
  }
  if (statement.startsWith("delete from media where id")) {
    const priorLength = tables.media.length;
    tables.media = tables.media.filter((row) => row.id !== values[0]);
    return result([], priorLength - tables.media.length);
  }
  if (statement.startsWith("delete from events where id")) {
    const priorLength = tables.events.length;
    tables.events = tables.events.filter((row) => row.id !== values[0]);
    return result([], priorLength - tables.events.length);
  }
  throw new Error(`Fake PostgreSQL pool does not support query: ${statement}`);
}

class FakePostgresClient {
  constructor(pool) {
    this.pool = pool;
    this.tables = pool.tables;
    this.inTransaction = false;
  }

  async query(sql, values = []) {
    const statement = normalize(sql);
    if (statement === "begin") {
      this.tables = cloneTables(this.pool.tables);
      this.inTransaction = true;
      return result();
    }
    if (statement === "commit") {
      this.pool.tables = this.tables;
      this.inTransaction = false;
      return result();
    }
    if (statement === "rollback") {
      this.tables = this.pool.tables;
      this.inTransaction = false;
      return result();
    }
    return this.pool.execute(this.tables, sql, values);
  }

  release() {}
}

export class FakePostgresPool {
  constructor() {
    this.tables = { events: [], media: [], migrations: [] };
    this.failNextMatching = "";
    this.ended = false;
  }

  execute(tables, sql, values = []) {
    if (this.failNextMatching && normalize(sql).includes(this.failNextMatching.toLowerCase())) {
      this.failNextMatching = "";
      throw new Error("Simulated PostgreSQL query failure.");
    }
    return execute(tables, sql, values);
  }

  async query(sql, values = []) {
    return this.execute(this.tables, sql, values);
  }

  async connect() {
    return new FakePostgresClient(this);
  }

  async end() {
    this.ended = true;
  }
}
