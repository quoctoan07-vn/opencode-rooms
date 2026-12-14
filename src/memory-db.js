import fs from "node:fs/promises"
import path from "node:path"

/**
 * SQLite-backed memory index. `node:sqlite` is available on Node 22.5+; when it
 * is unavailable the store falls back to the legacy JSON memory files.
 */
export class MemoryDb {
  constructor({ file, limits = {} } = {}) {
    this.file = path.resolve(file)
    this.limits = limits
    this.db = null
    this.enabled = false
  }

  async init() {
    await fs.mkdir(path.dirname(this.file), { recursive: true })
    try {
      const { DatabaseSync } = await import("node:sqlite")
      this.db = new DatabaseSync(this.file)
      this.db.exec(`
        PRAGMA journal_mode = WAL;
        CREATE TABLE IF NOT EXISTS memory (
          id TEXT PRIMARY KEY,
          scope TEXT NOT NULL,
          project TEXT NOT NULL,
          room_id TEXT,
          kind TEXT,
          text TEXT NOT NULL,
          tags TEXT,
          created_by TEXT,
          created_at TEXT,
          updated_at TEXT
        );
        CREATE INDEX IF NOT EXISTS memory_scope ON memory(scope, project, room_id);
        CREATE TABLE IF NOT EXISTS transcripts (
          id TEXT PRIMARY KEY,
          project TEXT,
          room_id TEXT,
          path TEXT NOT NULL,
          message_count INTEGER,
          bytes INTEGER,
          first_message_id TEXT,
          last_message_id TEXT,
          created_at TEXT
        );
        CREATE INDEX IF NOT EXISTS transcripts_room ON transcripts(room_id, created_at);
      `)
      this.enabled = true
    } catch {
      this.enabled = false
      this.db = null
    }
  }

  add(entry) {
    if (!this.enabled) return false
    this.db
      .prepare(
        `INSERT OR REPLACE INTO memory
         (id, scope, project, room_id, kind, text, tags, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.scope,
        entry.project,
        entry.roomId ?? null,
        entry.kind ?? "note",
        entry.text,
        JSON.stringify(entry.tags ?? []),
        entry.createdBy ?? null,
        entry.createdAt,
        entry.updatedAt,
      )
    this.trim(
      entry.scope,
      entry.project,
      entry.roomId ?? null,
      entry.scope === "project"
        ? this.limits.maxProjectMemoryEntries
        : this.limits.maxMemoryEntries,
      entry.scope === "project"
        ? this.limits.maxProjectMemoryBytes
        : this.limits.maxMemoryBytes,
    )
    return true
  }

  row(row) {
    if (!row) return null
    let tags = []
    try {
      tags = JSON.parse(row.tags ?? "[]")
    } catch {
      tags = []
    }
    return {
      id: row.id,
      scope: row.scope,
      project: row.project,
      roomId: row.room_id,
      kind: row.kind,
      text: row.text,
      tags,
      createdBy: row.created_by,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    }
  }

  list({ scope, project, roomId = null, limit = 10, query = "" }) {
    if (!this.enabled) return []
    const rows =
      scope === "project"
        ? this.db
            .prepare("SELECT * FROM memory WHERE scope='project' AND project=? ORDER BY updated_at DESC")
            .all(project)
        : this.db
            .prepare("SELECT * FROM memory WHERE scope='room' AND room_id=? ORDER BY updated_at DESC")
            .all(roomId)
    const entries = rows.map((row) => this.row(row))
    const needle = String(query ?? "").trim().toLowerCase()
    if (!needle) return entries.slice(0, Math.max(1, Number(limit) || 10))
    const tokens = needle.split(/\s+/).filter(Boolean)
    return entries
      .map((entry) => ({
        entry,
        score: tokens.reduce(
          (total, token) =>
            total +
            (`${entry.kind} ${entry.text} ${entry.tags.join(" ")}`.toLowerCase().includes(token) ? 1 : 0),
          0,
        ),
      }))
      .filter((item) => item.score > 0)
      .sort((a, b) => b.score - a.score || String(b.entry.updatedAt).localeCompare(String(a.entry.updatedAt)))
      .slice(0, Math.max(1, Number(limit) || 10))
      .map((item) => item.entry)
  }

  forget(id) {
    if (!this.enabled) return false
    return this.db.prepare("DELETE FROM memory WHERE id=?").run(id).changes > 0
  }

  trim(scope, project, roomId, maxEntriesInput, maxBytesInput) {
    if (!this.enabled) return 0
    const entries = this.list({ scope, project, roomId, limit: 100000 })
    const maxEntries = Math.max(1, Number(maxEntriesInput) || 50)
    const maxBytes = Math.max(1024, Number(maxBytesInput) || 64 * 1024)
    const bytes = (list) => Buffer.byteLength(JSON.stringify(list), "utf8")
    const keep = [...entries]
    let removed = 0
    while (keep.length > maxEntries || (keep.length > 1 && bytes(keep) > maxBytes)) {
      const oldest = keep.pop()
      this.db.prepare("DELETE FROM memory WHERE id=?").run(oldest.id)
      removed += 1
    }
    return removed
  }

  addTranscript(entry) {
    if (!this.enabled) return false
    this.db
      .prepare(
        `INSERT OR REPLACE INTO transcripts
         (id, project, room_id, path, message_count, bytes, first_message_id, last_message_id, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        entry.id,
        entry.project,
        entry.roomId,
        entry.path,
        entry.messageCount,
        entry.bytes,
        entry.firstMessageId,
        entry.lastMessageId,
        entry.createdAt,
      )
    return true
  }

  listTranscripts(roomId, limit = 20) {
    if (!this.enabled) return []
    return this.db
      .prepare("SELECT * FROM transcripts WHERE room_id=? ORDER BY created_at DESC LIMIT ?")
      .all(roomId, Math.max(1, Number(limit) || 20))
      .map((row) => ({
        id: row.id,
        project: row.project,
        roomId: row.room_id,
        path: row.path,
        messageCount: row.message_count,
        bytes: row.bytes,
        firstMessageId: row.first_message_id,
        lastMessageId: row.last_message_id,
        createdAt: row.created_at,
      }))
  }

  forgetTranscript(id) {
    if (!this.enabled) return false
    return this.db.prepare("DELETE FROM transcripts WHERE id=?").run(id).changes > 0
  }

  close() {
    this.db?.close?.()
  }
}
