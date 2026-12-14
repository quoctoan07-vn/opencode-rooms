import { createHash, randomBytes } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"

export const SLEEP = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** A member that has not called a room tool or sent mail for this long is stale. */
export const MEMBER_STALE_MS = 10 * 60_000

export function nowIso() {
  return new Date().toISOString()
}

export function randomId(prefix = "id") {
  return `${prefix}_${Date.now().toString(36)}_${randomBytes(4).toString("hex")}`
}

export function shortHash(value, length = 8) {
  return createHash("sha256").update(String(value)).digest("hex").slice(0, length)
}

export function slugify(value, fallback = "room") {
  const slug = String(value ?? "")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^\w\s-]/g, "")
    .trim()
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 40)
  return slug || fallback
}

export function safeMemberName(value, fallback = "member") {
  const name = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f/\\]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .slice(0, 40)
  return name || fallback
}

export function assertRoomId(id) {
  if (typeof id !== "string" || !/^room_[a-z0-9][a-z0-9_-]{1,80}$/.test(id)) {
    throw new Error(`invalid room id: ${String(id)}`)
  }
  return id
}

export function clampInt(value, fallback, min, max) {
  const number = Number(value)
  if (!Number.isFinite(number)) return fallback
  return Math.max(min, Math.min(max, Math.floor(number)))
}

export function formatBytes(bytes) {
  const units = ["B", "KB", "MB", "GB", "TB"]
  let value = Math.max(0, Number(bytes) || 0)
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024
    unit += 1
  }
  return `${value >= 10 || unit === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`
}

export async function pathExists(target) {
  try {
    await fs.access(target)
    return true
  } catch {
    return false
  }
}

export async function readJson(file, fallback = null) {
  try {
    return JSON.parse(await fs.readFile(file, "utf8"))
  } catch (error) {
    if (error?.code === "ENOENT") return fallback
    throw new Error(`cannot read ${file}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

export async function writeJsonAtomic(file, value) {
  const dir = path.dirname(file)
  await fs.mkdir(dir, { recursive: true })
  const temporary = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${randomBytes(3).toString("hex")}`)
  const body = `${JSON.stringify(value, null, 2)}\n`
  try {
    await fs.writeFile(temporary, body, "utf8")
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

/**
 * Reads a JSONL file, but never more than maxBytes from the tail. This keeps a
 * corrupted or unexpectedly huge log from becoming a memory/disk problem.
 */
export async function readJsonLines(file, maxBytes = 8 * 1024 * 1024) {
  let handle
  try {
    handle = await fs.open(file, "r")
    const stat = await handle.stat()
    if (stat.size === 0) return []
    const length = Math.min(stat.size, maxBytes)
    const start = Math.max(0, stat.size - length)
    const buffer = Buffer.alloc(length)
    await handle.read(buffer, 0, length, start)
    let text = buffer.toString("utf8")
    if (start > 0) {
      const newline = text.indexOf("\n")
      text = newline >= 0 ? text.slice(newline + 1) : ""
    }
    const rows = []
    for (const line of text.split("\n")) {
      const trimmed = line.trim()
      if (!trimmed) continue
      try {
        rows.push(JSON.parse(trimmed))
      } catch {
        // A torn last line after a crash is expected. Ignore it; the next
        // append/compaction will rewrite the file cleanly.
      }
    }
    return rows
  } catch (error) {
    if (error?.code === "ENOENT") return []
    throw error
  } finally {
    await handle?.close().catch(() => {})
  }
}

export async function appendJsonLine(file, value) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.appendFile(file, `${JSON.stringify(value)}\n`, "utf8")
}

export async function writeJsonLinesAtomic(file, rows) {
  const dir = path.dirname(file)
  await fs.mkdir(dir, { recursive: true })
  const temporary = path.join(dir, `.${path.basename(file)}.tmp-${process.pid}-${randomBytes(3).toString("hex")}`)
  const body = rows.map((row) => JSON.stringify(row)).join("\n") + (rows.length ? "\n" : "")
  try {
    await fs.writeFile(temporary, body, "utf8")
    await fs.rename(temporary, file)
  } catch (error) {
    await fs.rm(temporary, { force: true }).catch(() => {})
    throw error
  }
}

export function insideRoot(root, candidate) {
  const relative = path.relative(path.resolve(root), path.resolve(candidate))
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))
}

/**
 * Tiny cross-process lock. A room is a directory; mkdir is atomic. A stale
 * lock (crash) is removed after staleMs.
 */
export async function acquireLock(roomDir, { timeoutMs = 3000, staleMs = 30_000 } = {}) {
  const lockDir = path.join(roomDir, ".lock")
  const ownerFile = path.join(lockDir, "owner")
  const started = Date.now()
  for (;;) {
    try {
      await fs.mkdir(lockDir)
      await fs.writeFile(ownerFile, `${process.pid} ${new Date().toISOString()}\n`, "utf8")
      let released = false
      return async () => {
        if (released) return
        released = true
        await fs.rm(lockDir, { recursive: true, force: true }).catch(() => {})
      }
    } catch (error) {
      if (error?.code !== "EEXIST") throw error
      const stat = await fs.stat(lockDir).catch(() => null)
      if (stat && Date.now() - stat.mtimeMs > staleMs) {
        await fs.rm(lockDir, { recursive: true, force: true }).catch(() => {})
        continue
      }
      if (Date.now() - started > timeoutMs) {
        throw new Error(`room lock timeout after ${timeoutMs}ms (${roomDir})`)
      }
      await SLEEP(25)
    }
  }
}

export async function withLock(roomDir, operation, options) {
  const release = await acquireLock(roomDir, options)
  try {
    return await operation()
  } finally {
    await release()
  }
}

export function isoFrom(value) {
  const parsed = Date.parse(String(value ?? ""))
  return Number.isFinite(parsed) ? parsed : 0
}

export function truncate(value, max) {
  const text = String(value ?? "")
  return text.length > max ? `${text.slice(0, Math.max(0, max - 1))}…` : text
}

export function formatTable(rows, columns) {
  if (!rows.length) return "(empty)"
  return rows.map((row) => columns.map((column) => String(column.value(row))).join("  ")).join("\n")
}
