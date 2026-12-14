import fs from "node:fs/promises"
import path from "node:path"

const MB = 1024 * 1024
const GB = 1024 * MB

export const DISK_DEFAULTS = {
  /** Total bytes this plugin may use for its own room state. */
  maxBytes: 512 * MB,
  /** Never write if the filesystem has less free space than this. */
  freeFloorBytes: 1 * GB,
  /** Warn/GC threshold as a fraction of maxBytes. */
  softRatio: 0.8,
  /** A single room's own state cap. */
  roomMaxBytes: 64 * MB,
}

export async function measureDirectory(root) {
  let bytes = 0
  let files = 0
  let dirs = 0
  async function walk(dir) {
    let entries
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === "ENOENT") return
      throw error
    }
    for (const entry of entries) {
      const target = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) continue
      if (entry.isDirectory()) {
        dirs += 1
        // Skip stale temporary lock directories from a crashed process after
        // a long time, but still count them until GC removes them.
        await walk(target)
      } else if (entry.isFile()) {
        const stat = await fs.lstat(target).catch(() => null)
        if (stat) {
          bytes += stat.size
          files += 1
        }
      }
    }
  }
  await walk(root)
  return { bytes, files, dirs }
}

export async function filesystemStats(target, statfs = fs.statfs) {
  try {
    const stat = await statfs(target)
    const blockSize = Number(stat.bsize) || 0
    const totalBytes = blockSize * (Number(stat.blocks) || 0)
    const freeBytes = blockSize * (Number(stat.bavail ?? stat.bfree) || 0)
    return { totalBytes, freeBytes, blockSize }
  } catch {
    // If statfs is unavailable, do not block writes; use room cap only.
    return { totalBytes: 0, freeBytes: Number.POSITIVE_INFINITY, blockSize: 0 }
  }
}

export class DiskGuard {
  constructor({ root, maxBytes, freeFloorBytes, softRatio, statfs, measure = measureDirectory }) {
    this.root = root
    this.maxBytes = Math.max(1, Number(maxBytes) || DISK_DEFAULTS.maxBytes)
    this.freeFloorBytes = Math.max(0, Number(freeFloorBytes) ?? DISK_DEFAULTS.freeFloorBytes)
    this.softRatio = Math.max(0.1, Math.min(0.99, Number(softRatio) || DISK_DEFAULTS.softRatio))
    this.statfs = statfs
    this.measure = measure
    this.cached = null
    this.cachedAt = 0
  }

  async snapshot({ fresh = false } = {}) {
    const now = Date.now()
    if (!fresh && this.cached && now - this.cachedAt < 1000) return this.cached
    const usage = await this.measure(this.root)
    const disk = await filesystemStats(this.root, this.statfs)
    const usedBytes = usage.bytes
    const pressure =
      disk.freeBytes < this.freeFloorBytes
        ? "hard"
        : usedBytes >= this.maxBytes
          ? "hard"
          : usedBytes >= this.maxBytes * this.softRatio
            ? "soft"
            : "ok"
    const result = {
      root: this.root,
      usedBytes,
      files: usage.files,
      dirs: usage.dirs,
      maxBytes: this.maxBytes,
      freeBytes: disk.freeBytes,
      totalBytes: disk.totalBytes,
      floorBytes: this.freeFloorBytes,
      pressure,
      checkedAt: new Date(now).toISOString(),
    }
    this.cached = result
    this.cachedAt = now
    return result
  }

  async assertCapacity(extraBytes = 0, { onPressure } = {}) {
    let snapshot = await this.snapshot({ fresh: true })
    if (snapshot.pressure !== "ok") {
      await onPressure?.(snapshot)
      snapshot = await this.snapshot({ fresh: true })
    }
    if (snapshot.freeBytes < this.freeFloorBytes) {
      throw new RoomDiskFullError(
        `disk free ${snapshot.freeBytes} bytes is below floor ${this.freeFloorBytes} bytes; ` +
          `room writes are stopped to protect the server`,
        snapshot,
      )
    }
    if (snapshot.usedBytes + Math.max(0, extraBytes) > this.maxBytes) {
      throw new RoomDiskFullError(
        `room state would exceed cap (${snapshot.usedBytes} + ${extraBytes} > ${this.maxBytes} bytes)`,
        snapshot,
      )
    }
    return snapshot
  }
}

export class RoomDiskFullError extends Error {
  constructor(message, snapshot) {
    super(message)
    this.name = "RoomDiskFullError"
    this.code = "ROOM_DISK_FULL"
    this.snapshot = snapshot
  }
}
