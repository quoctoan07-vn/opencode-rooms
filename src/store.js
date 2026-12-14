import fs from "node:fs/promises"
import path from "node:path"

import { DiskGuard, DISK_DEFAULTS, measureDirectory, RoomDiskFullError } from "./disk.js"
import { MemoryDb } from "./memory-db.js"
import {
  appendJsonLine,
  assertRoomId,
  insideRoot,
  nowIso,
  randomId,
  readJson,
  readJsonLines,
  safeMemberName,
  shortHash,
  slugify,
  truncate,
  withLock,
  writeJsonAtomic,
  writeJsonLinesAtomic,
} from "./util.js"

const DAY = 86_400_000

function budgetError(message) {
  const error = new Error(message)
  error.code = "ROOM_BUDGET_EXCEEDED"
  return error
}

const MEMORY_TEXT_BYTES = 2048

function memoryTags(tags) {
  if (!Array.isArray(tags)) return []
  return [...new Set(tags.map((tag) => String(tag).trim().toLowerCase()).filter(Boolean))]
    .slice(0, 6)
    .map((tag) => tag.slice(0, 32))
}

function memoryEntry({ scope, text, tags = [], kind = "note", createdBy = null }) {
  const body = String(text ?? "").trim()
  if (!body) throw new Error("memory text is required")
  if (Buffer.byteLength(body, "utf8") > MEMORY_TEXT_BYTES) {
    throw new Error(`memory text exceeds ${MEMORY_TEXT_BYTES} bytes`)
  }
  const now = nowIso()
  return {
    id: randomId("mem"),
    scope,
    kind: String(kind || "note").slice(0, 32),
    text: body,
    tags: memoryTags(tags),
    createdBy: createdBy ? String(createdBy) : null,
    createdAt: now,
    updatedAt: now,
  }
}

function memoryBytes(entries) {
  return Buffer.byteLength(JSON.stringify(entries), "utf8")
}

function trimMemory(entries, maxEntries, maxBytes) {
  const next = [...entries]
  while (
    next.length > maxEntries ||
    (next.length > 1 && memoryBytes(next) > maxBytes)
  ) {
    next.shift()
  }
  return next
}

export function searchMemory(entries, query, limit = 10) {
  const max = Math.max(1, Math.min(100, Number(limit) || 10))
  const needle = String(query ?? "").trim().toLowerCase()
  if (!needle) {
    return [...entries]
      .sort((a, b) => String(b.updatedAt ?? b.createdAt).localeCompare(String(a.updatedAt ?? a.createdAt)))
      .slice(0, max)
  }
  const tokens = needle.split(/\s+/).filter(Boolean)
  return entries
    .map((entry) => {
      const haystack = `${entry.kind ?? ""} ${entry.text ?? ""} ${(entry.tags ?? []).join(" ")}`.toLowerCase()
      const score = tokens.reduce((total, token) => total + (haystack.includes(token) ? 1 : 0), 0)
      return { entry, score }
    })
    .filter((item) => item.score > 0)
    .sort(
      (a, b) =>
        b.score - a.score ||
        String(b.entry.updatedAt ?? b.entry.createdAt).localeCompare(
          String(a.entry.updatedAt ?? a.entry.createdAt),
        ),
    )
    .slice(0, max)
    .map((item) => item.entry)
}

export const DEFAULT_LIMITS = {
  maxRooms: 24,
  maxMembers: 8,
  maxMessages: 1000,
  maxMessageBytes: 8192,
  maxTasks: 200,
  maxTaskBytes: 16 * 1024,
  maxPromptBytes: 16 * 1024,
  closedRoomTtlMs: 7 * DAY,
  idleRoomTtlMs: 7 * DAY,
  archiveTtlMs: 30 * DAY,
  maxArchived: 100,
  archiveMaxBytes: 128 * 1024 * 1024,
  roomMaxBytes: DISK_DEFAULTS.roomMaxBytes,
  budgetCostUsd: 0,
  budgetTokens: 0,
  memberBudgetCostUsd: 0,
  memberBudgetTokens: 0,
  budgetRouteAt: 0.8,
  maxMemoryEntries: 50,
  maxMemoryBytes: 64 * 1024,
  maxProjectMemoryEntries: 100,
  maxProjectMemoryBytes: 128 * 1024,
  maxTranscripts: 8,
  transcriptMaxBytes: 64 * 1024,
  maxTranscriptTotalBytes: 512 * 1024,
}

export class RoomStore {
  constructor({ root, limits = {}, statfs, measure, sqliteMemory = true } = {}) {
    const merged = { ...DEFAULT_LIMITS, ...limits }
    this.root = path.resolve(root)
    this.archiveRoot = path.join(this.root, "archive")
    this.memoryRoot = path.join(this.root, "memory")
    this.sqliteMemory = sqliteMemory
    this.limits = {
      ...merged,
      maxRooms: Math.max(1, Number(merged.maxRooms) || 24),
      maxMembers: Math.max(1, Number(merged.maxMembers) || 8),
      maxMessages: Math.max(10, Number(merged.maxMessages) || 1000),
      maxMessageBytes: Math.max(1024, Number(merged.maxMessageBytes) || 8192),
      maxTasks: Math.max(10, Number(merged.maxTasks) || 200),
      maxTaskBytes: Math.max(1024, Number(merged.maxTaskBytes) || 16 * 1024),
      maxPromptBytes: Math.max(1024, Number(merged.maxPromptBytes) || 16 * 1024),
      closedRoomTtlMs: Math.max(0, Number(merged.closedRoomTtlMs) || 0),
      idleRoomTtlMs: Math.max(0, Number(merged.idleRoomTtlMs) || 0),
      archiveTtlMs: Math.max(0, Number(merged.archiveTtlMs) || 0),
      maxArchived: Math.max(1, Number(merged.maxArchived) || 100),
      archiveMaxBytes: Math.max(1024, Number(merged.archiveMaxBytes) || 128 * 1024 * 1024),
      roomMaxBytes: Math.max(1024, Number(merged.roomMaxBytes) || DEFAULT_LIMITS.roomMaxBytes),
      budgetCostUsd: Math.max(0, Number(merged.budgetCostUsd) || 0),
      budgetTokens: Math.max(0, Number(merged.budgetTokens) || 0),
      memberBudgetCostUsd: Math.max(0, Number(merged.memberBudgetCostUsd) || 0),
      memberBudgetTokens: Math.max(0, Number(merged.memberBudgetTokens) || 0),
      budgetRouteAt: Math.max(0, Math.min(1, Number(merged.budgetRouteAt) || 0.8)),
      maxMemoryEntries: Math.max(1, Number(merged.maxMemoryEntries) || 50),
      maxMemoryBytes: Math.max(1024, Number(merged.maxMemoryBytes) || 64 * 1024),
      maxProjectMemoryEntries: Math.max(1, Number(merged.maxProjectMemoryEntries) || 100),
      maxProjectMemoryBytes: Math.max(1024, Number(merged.maxProjectMemoryBytes) || 128 * 1024),
      maxTranscripts: Math.max(1, Number(merged.maxTranscripts) || 8),
      transcriptMaxBytes: Math.max(1024, Number(merged.transcriptMaxBytes) || 64 * 1024),
      maxTranscriptTotalBytes: Math.max(1024, Number(merged.maxTranscriptTotalBytes) || 512 * 1024),
    }
    this.memory = new MemoryDb({
      file: path.join(this.memoryRoot, "memory.db"),
      limits: this.limits,
    })
    this.disk = new DiskGuard({
      root: this.root,
      maxBytes: merged.maxBytes ?? DISK_DEFAULTS.maxBytes,
      freeFloorBytes: merged.freeFloorBytes ?? DISK_DEFAULTS.freeFloorBytes,
      softRatio: merged.softRatio ?? DISK_DEFAULTS.softRatio,
      statfs,
      measure,
    })
    this.gcPromise = null
    this.lastGc = null
  }

  async init() {
    await fs.mkdir(this.root, { recursive: true })
    await fs.mkdir(this.archiveRoot, { recursive: true })
    await fs.mkdir(this.memoryRoot, { recursive: true })
    if (this.sqliteMemory) await this.memory.init()
    this.lastGc = await readJson(path.join(this.root, "gc.json"), null)
    return this
  }

  roomDir(roomId) {
    assertRoomId(roomId)
    const dir = path.join(this.root, roomId)
    if (!insideRoot(this.root, dir)) throw new Error("room path escapes rooms root")
    return dir
  }

  roomFile(roomId) {
    return path.join(this.roomDir(roomId), "room.json")
  }

  messagesFile(roomId) {
    return path.join(this.roomDir(roomId), "messages.jsonl")
  }

  archivedRoomDir(roomId) {
    assertRoomId(roomId)
    const dir = path.join(this.archiveRoot, roomId)
    if (!insideRoot(this.archiveRoot, dir)) throw new Error("archived room path escapes archive root")
    return dir
  }

  archivedRoomFile(roomId) {
    return path.join(this.archivedRoomDir(roomId), "room.json")
  }

  async listArchivedRooms({ project = null } = {}) {
    await fs.mkdir(this.archiveRoot, { recursive: true })
    const entries = await fs.readdir(this.archiveRoot, { withFileTypes: true })
    const rooms = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith("room_")) continue
      try {
        assertRoomId(entry.name)
      } catch {
        continue
      }
      const room = await this.readArchivedRoom(entry.name).catch(() => null)
      if (!room) continue
      if (project && room.project && path.resolve(room.project) !== path.resolve(project)) continue
      rooms.push(room)
    }
    return rooms.sort((a, b) =>
      String(b.archivedAt ?? b.updatedAt).localeCompare(String(a.archivedAt ?? a.updatedAt)),
    )
  }

  async readArchivedRoom(roomId) {
    assertRoomId(roomId)
    const room = await readJson(this.archivedRoomFile(roomId), null)
    if (!room || room.id !== roomId) return null
    if (!Array.isArray(room.members)) room.members = []
    if (!Array.isArray(room.tasks)) room.tasks = []
    if (!room.counts) room.counts = { messages: 0, tasks: room.tasks.length }
    return room
  }

  async getArchivedRoom(ref, { project = null } = {}) {
    if (typeof ref !== "string" || !ref.trim()) return null
    const value = ref.trim()
    if (value.startsWith("room_")) {
      const room = await this.readArchivedRoom(value).catch(() => null)
      if (room && project && room.project && path.resolve(room.project) !== path.resolve(project)) return null
      return room
    }
    const rooms = await this.listArchivedRooms({ project })
    const needle = value.toLowerCase()
    return (
      rooms.find((room) => room.slug === needle || room.name.toLowerCase() === needle) ??
      rooms.find((room) => room.slug.includes(needle) || room.name.toLowerCase().includes(needle)) ??
      null
    )
  }

  async archiveRoom(roomRef) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status === "active") throw new Error("refusing to archive an active room; close it first")
    const target = this.archivedRoomDir(room.id)
    await fs.mkdir(this.archiveRoot, { recursive: true })
    const existing = await fs.stat(target).catch(() => null)
    if (existing) throw new Error(`archive already contains ${room.id}`)
    room.status = "archived"
    room.archivedAt = nowIso()
    room.updatedAt = room.archivedAt
    await writeJsonAtomic(this.roomFile(room.id), room)
    try {
      await fs.rename(this.roomDir(room.id), target)
    } catch (error) {
      room.status = "closed"
      room.archivedAt = null
      await writeJsonAtomic(this.roomFile(room.id), room).catch(() => {})
      throw error
    }
    return room
  }

  async restoreArchivedRoom(roomRef) {
    const room = await this.getArchivedRoom(roomRef)
    if (!room) throw new Error(`archived room not found: ${String(roomRef)}`)
    const target = this.roomDir(room.id)
    const existing = await fs.stat(target).catch(() => null)
    if (existing) throw new Error(`active/closed room ${room.id} already exists`)
    room.status = "closed"
    room.archivedAt = null
    room.restoredAt = nowIso()
    room.updatedAt = room.restoredAt
    await writeJsonAtomic(this.archivedRoomFile(room.id), room)
    try {
      await fs.rename(this.archivedRoomDir(room.id), target)
    } catch (error) {
      room.status = "archived"
      room.archivedAt = nowIso()
      await writeJsonAtomic(this.archivedRoomFile(room.id), room).catch(() => {})
      throw error
    }
    return room
  }

  async deleteArchivedRoom(roomRef) {
    const room = await this.getArchivedRoom(roomRef)
    if (!room) throw new Error(`archived room not found: ${String(roomRef)}`)
    await this.deleteRoomTranscripts(room.id)
    await fs.rm(this.archivedRoomDir(room.id), { recursive: true, force: true })
    return room.id
  }

  async archiveUsage() {
    return measureDirectory(this.archiveRoot)
  }

  async listRooms({ includeClosed = true, project = null } = {}) {
    await fs.mkdir(this.root, { recursive: true })
    const entries = await fs.readdir(this.root, { withFileTypes: true })
    const rooms = []
    for (const entry of entries) {
      if (!entry.isDirectory() || !entry.name.startsWith("room_")) continue
      try {
        assertRoomId(entry.name)
      } catch {
        continue
      }
      const room = await this.readRoom(entry.name).catch(() => null)
      if (!room) continue
      if (!includeClosed && room.status !== "active") continue
      if (project && room.project && path.resolve(room.project) !== path.resolve(project)) continue
      rooms.push(room)
    }
    return rooms.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)))
  }

  async readRoom(roomId) {
    assertRoomId(roomId)
    const room = await readJson(this.roomFile(roomId), null)
    if (!room || room.id !== roomId) return null
    if (!Array.isArray(room.members)) room.members = []
    if (!Array.isArray(room.tasks)) room.tasks = []
    if (room.planRequired === undefined) room.planRequired = false
    if (room.plan === undefined) room.plan = null
    if (room.mergePreview === undefined) room.mergePreview = null
    if (!Array.isArray(room.memory)) room.memory = []
    if (!room.counts) room.counts = { messages: 0, tasks: room.tasks.length }
    return room
  }

  async saveRoom(room) {
    assertRoomId(room.id)
    room.updatedAt = nowIso()
    room.counts = {
      ...(room.counts ?? {}),
      tasks: Array.isArray(room.tasks) ? room.tasks.length : 0,
    }
    await writeJsonAtomic(this.roomFile(room.id), room)
    return room
  }

  async getRoom(ref, { project = null } = {}) {
    if (typeof ref !== "string" || !ref.trim()) return null
    const value = ref.trim()
    if (value.startsWith("room_")) {
      try {
        assertRoomId(value)
      } catch {
        return null
      }
      const room = await this.readRoom(value)
      if (room && project && room.project && path.resolve(room.project) !== path.resolve(project)) return null
      return room
    }
    const rooms = await this.listRooms({ includeClosed: true, project })
    const needle = value.toLowerCase()
    return (
      rooms.find((room) => room.slug === needle || room.name.toLowerCase() === needle) ??
      rooms.find((room) => room.slug.includes(needle) || room.name.toLowerCase().includes(needle)) ??
      null
    )
  }

  async getRoomOrThrow(ref, options) {
    const room = await this.getRoom(ref, options)
    if (!room) throw new Error(`room not found: ${String(ref)}`)
    return room
  }

  async ensureCapacity(extraBytes = 0, reason = "write") {
    return this.disk.assertCapacity(extraBytes, {
      onPressure: async () => {
        await this.gc(reason, { aggressive: true })
      },
    })
  }

  async createRoom({
    name,
    directory,
    project = null,
    leadSessionID,
    leadName = "lead",
    purpose = "",
    limits = {},
    requirePlan = false,
    modelTiers = {},
    modelFallbacks = [],
  }) {
    await this.ensureCapacity(4096, "create")
    const existing = await this.listRooms({ includeClosed: true, project })
    if (existing.length >= this.limits.maxRooms) {
      await this.gc("room-limit", { aggressive: false })
      const after = await this.listRooms({ includeClosed: true, project })
      if (after.length >= this.limits.maxRooms) {
        throw new Error(`room limit reached (${this.limits.maxRooms}); close old rooms or run room_gc`)
      }
    }
    const now = nowIso()
    const base = slugify(name || "room")
    let id
    for (let attempt = 0; attempt < 10; attempt += 1) {
      id = `room_${base.slice(0, 30)}_${shortHash(`${base}:${now}:${Math.random()}`, 6)}`
      try {
        await fs.mkdir(this.roomDir(id), { recursive: false })
        break
      } catch (error) {
        if (error?.code !== "EEXIST") throw error
        id = null
      }
    }
    if (!id) throw new Error("could not allocate a unique room id")

    const room = {
      version: 1,
      id,
      name: String(name || base).trim().slice(0, 80),
      slug: base,
      status: "active",
      purpose: String(purpose ?? "").slice(0, 500),
      directory: path.resolve(String(directory || process.cwd())),
      project: project ? path.resolve(String(project)) : null,
      leadSessionID: leadSessionID ? String(leadSessionID) : null,
      createdAt: now,
      updatedAt: now,
      activityAt: now,
      closedAt: null,
      members: [],
      tasks: [],
      planRequired: Boolean(requirePlan),
      plan: null,
      mergePreview: null,
      memory: [],
      counts: { messages: 0, tasks: 0 },
      limits: {
        maxMembers: Math.max(1, Number(limits.maxMembers) || this.limits.maxMembers),
        maxMessages: Math.max(10, Number(limits.maxMessages) || this.limits.maxMessages),
        maxTasks: Math.max(10, Number(limits.maxTasks) || this.limits.maxTasks),
        maxPromptBytes: Math.max(1024, Number(limits.maxPromptBytes) || this.limits.maxPromptBytes),
        roomMaxBytes: Math.max(1024, Number(limits.roomMaxBytes) || this.limits.roomMaxBytes),
        budgetCostUsd: Math.max(0, Number(limits.budgetCostUsd ?? this.limits.budgetCostUsd) || 0),
        budgetTokens: Math.max(0, Number(limits.budgetTokens ?? this.limits.budgetTokens) || 0),
        memberBudgetCostUsd: Math.max(
          0,
          Number(limits.memberBudgetCostUsd ?? this.limits.memberBudgetCostUsd) || 0,
        ),
        memberBudgetTokens: Math.max(
          0,
          Number(limits.memberBudgetTokens ?? this.limits.memberBudgetTokens) || 0,
        ),
        budgetRouteAt: Math.max(
          0,
          Math.min(1, Number(limits.budgetRouteAt ?? this.limits.budgetRouteAt) || 0.8),
        ),
      },
      modelTiers: {
        cheap: modelTiers.cheap ? String(modelTiers.cheap) : null,
        balanced: modelTiers.balanced ? String(modelTiers.balanced) : null,
        strong: modelTiers.strong ? String(modelTiers.strong) : null,
      },
      modelFallbacks: Array.isArray(modelFallbacks)
        ? modelFallbacks.map(String).filter(Boolean).slice(0, 8)
        : [],
    }
    if (leadSessionID) {
      room.members.push({
        name: leadName,
        sessionID: String(leadSessionID),
        role: "lead",
        agent: null,
        model: null,
        readOnly: false,
        worktree: null,
        usage: null,
        budget: null,
        joinedAt: now,
        lastSeenAt: now,
      })
    }
    try {
      await this.saveRoom(room)
    } catch (error) {
      await fs.rm(this.roomDir(id), { recursive: true, force: true }).catch(() => {})
      throw error
    }
    return room
  }

  async setPlan(roomRef, { text, createdBy = null }) {
    if (!String(text ?? "").trim()) throw new Error("plan text is required")
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      const now = nowIso()
      fresh.plan = {
        status: "draft",
        text: String(text).slice(0, fresh.limits.maxPromptBytes ?? this.limits.maxPromptBytes),
        createdBy: createdBy ? String(createdBy) : null,
        createdAt: now,
        updatedAt: now,
        decidedBy: null,
        decidedAt: null,
        feedback: "",
      }
      fresh.activityAt = now
      await this.saveRoom(fresh)
      return fresh.plan
    })
  }

  async decidePlan(roomRef, { decision, decidedBy = null, feedback = "" }) {
    if (!["approved", "rejected"].includes(decision)) {
      throw new Error(`invalid plan decision: ${decision}`)
    }
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      if (!fresh.plan) throw new Error("room has no submitted plan")
      const now = nowIso()
      fresh.plan.status = decision
      fresh.plan.decidedBy = decidedBy ? String(decidedBy) : "operator"
      fresh.plan.decidedAt = now
      fresh.plan.updatedAt = now
      fresh.plan.feedback = String(feedback ?? "").slice(0, 2000)
      fresh.activityAt = now
      await this.saveRoom(fresh)
      return fresh.plan
    })
  }

  async joinRoom(
    roomRef,
    {
      sessionID,
      name,
      role = "worker",
      agent = null,
      model = null,
      prompt = null,
      readOnly = false,
      worktree = null,
      budget = null,
    },
  ) {
    if (!sessionID) throw new Error("sessionID is required")
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    const safeName = safeMemberName(name || role || sessionID.slice(-8), "member")
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) throw new Error("room disappeared")
      if (fresh.members.length >= fresh.limits.maxMembers) {
        throw new Error(`room member limit reached (${fresh.limits.maxMembers})`)
      }
      const bySession = fresh.members.find((member) => member.sessionID === sessionID && !member.leftAt)
      if (bySession) {
        bySession.name = safeName
        bySession.role = String(role || bySession.role || "worker")
        bySession.agent = agent ?? bySession.agent
        bySession.model = model ?? bySession.model
        if (worktree !== undefined) bySession.worktree = worktree
        if (budget !== undefined) bySession.budget = budget
        if (prompt !== undefined && prompt !== null) {
          bySession.prompt = String(prompt).slice(0, fresh.limits.maxPromptBytes ?? this.limits.maxPromptBytes)
        }
        bySession.readOnly = Boolean(readOnly)
        bySession.lastSeenAt = nowIso()
        fresh.activityAt = nowIso()
        await this.saveRoom(fresh)
        return { room: fresh, member: bySession, existing: true }
      }
      const byName = fresh.members.find((member) => member.name === safeName && !member.leftAt)
      if (byName) throw new Error(`member name already taken: ${safeName}`)
      const member = {
        name: safeName,
        sessionID: String(sessionID),
        role: String(role || "worker"),
        agent: agent ? String(agent) : null,
        model: model ? String(model) : null,
        prompt: prompt ? String(prompt).slice(0, fresh.limits.maxPromptBytes ?? this.limits.maxPromptBytes) : null,
        readOnly: Boolean(readOnly),
        worktree: worktree ?? null,
        usage: null,
        budget: budget ?? null,
        joinedAt: nowIso(),
        lastSeenAt: nowIso(),
        leftAt: null,
      }
      fresh.members.push(member)
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return { room: fresh, member, existing: false }
    })
  }

  async removeMember(roomRef, name) {
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) return null
      const index = fresh.members.findIndex((member) => member.name === name)
      if (index < 0) return null
      const [member] = fresh.members.splice(index, 1)
      await this.saveRoom(fresh)
      return member
    })
  }

  async updateMember(roomRef, name, patch = {}) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) throw new Error("room disappeared")
      const member = fresh.members.find((candidate) => candidate.name === name && !candidate.leftAt)
      if (!member) throw new Error(`member not found: ${name}`)
      if (patch.newName !== undefined) {
        const next = safeMemberName(patch.newName, member.name)
        if (next !== member.name) {
          const taken = fresh.members.some((candidate) => candidate !== member && candidate.name === next && !candidate.leftAt)
          if (taken) throw new Error(`member name already taken: ${next}`)
          member.name = next
        }
      }
      if (patch.role !== undefined) member.role = String(patch.role || member.role)
      if (patch.agent !== undefined) member.agent = patch.agent ? String(patch.agent) : null
      if (patch.model !== undefined) member.model = patch.model ? String(patch.model) : null
      if (patch.prompt !== undefined) {
        member.prompt = patch.prompt ? String(patch.prompt).slice(0, fresh.limits.maxPromptBytes ?? this.limits.maxPromptBytes) : null
      }
      if (patch.readOnly !== undefined) member.readOnly = Boolean(patch.readOnly)
      if (patch.clearBudget) member.budget = null
      else if (patch.budgetCostUsd !== undefined || patch.budgetTokens !== undefined) {
        member.budget = {
          costUsd: Math.max(0, Number(patch.budgetCostUsd) || 0),
          tokens: Math.max(0, Number(patch.budgetTokens) || 0),
        }
      }
      member.lastSeenAt = nowIso()
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return { room: fresh, member }
    })
  }

  memberOf(room, sessionID) {
    return room.members.find((member) => member.sessionID === sessionID && !member.leftAt) ?? null
  }

  async recordUsage(roomRef, sessionID, { cost = 0, inputTokens = 0, outputTokens = 0 } = {}) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") return null
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") return null
      const member = fresh.members.find(
        (candidate) => candidate.sessionID === sessionID && !candidate.leftAt,
      )
      if (!member) return null
      const usage = member.usage ?? { cost: 0, inputTokens: 0, outputTokens: 0, steps: 0 }
      const addCost = Number(cost)
      const addInput = Number(inputTokens)
      const addOutput = Number(outputTokens)
      if (Number.isFinite(addCost)) usage.cost = Math.max(0, Number(usage.cost || 0) + addCost)
      if (Number.isFinite(addInput)) {
        usage.inputTokens = Math.max(0, Number(usage.inputTokens || 0) + addInput)
      }
      if (Number.isFinite(addOutput)) {
        usage.outputTokens = Math.max(0, Number(usage.outputTokens || 0) + addOutput)
      }
      usage.steps = Math.max(0, Number(usage.steps || 0) + 1)
      usage.updatedAt = nowIso()
      member.usage = usage
      member.lastSeenAt = usage.updatedAt
      fresh.activityAt = usage.updatedAt
      await this.saveRoom(fresh)
      return usage
    })
  }

  budgetSnapshot(room, memberName = null) {
    const sum = (field) =>
      (room.members || []).reduce((total, member) => total + Number(member.usage?.[field] || 0), 0)
    const roomCost = sum("cost")
    const roomTokens = sum("inputTokens") + sum("outputTokens")
    const roomCostLimit = Math.max(0, Number(room.limits?.budgetCostUsd) || 0)
    const roomTokenLimit = Math.max(0, Number(room.limits?.budgetTokens) || 0)
    const roomExceeded =
      (roomCostLimit > 0 && roomCost >= roomCostLimit) ||
      (roomTokenLimit > 0 && roomTokens >= roomTokenLimit)
    const member = memberName
      ? room.members.find((candidate) => candidate.name === memberName && !candidate.leftAt)
      : null
    const memberCost = Number(member?.usage?.cost || 0)
    const memberTokens =
      Number(member?.usage?.inputTokens || 0) + Number(member?.usage?.outputTokens || 0)
    const memberCostLimit = Math.max(
      0,
      Number(member?.budget?.costUsd ?? room.limits?.memberBudgetCostUsd) || 0,
    )
    const memberTokenLimit = Math.max(
      0,
      Number(member?.budget?.tokens ?? room.limits?.memberBudgetTokens) || 0,
    )
    const memberExceeded =
      (memberCostLimit > 0 && memberCost >= memberCostLimit) ||
      (memberTokenLimit > 0 && memberTokens >= memberTokenLimit)
    return {
      room: {
        costUsd: roomCost,
        tokens: roomTokens,
        costLimitUsd: roomCostLimit,
        tokenLimit: roomTokenLimit,
        exceeded: roomExceeded,
      },
      member: member
        ? {
            name: member.name,
            costUsd: memberCost,
            tokens: memberTokens,
            costLimitUsd: memberCostLimit,
            tokenLimit: memberTokenLimit,
            exceeded: memberExceeded,
          }
        : null,
    }
  }

  async releaseMemberTasks(roomRef, memberName) {
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) return 0
      let released = 0
      for (const task of fresh.tasks) {
        if (task.assignee === memberName && task.status === "in_progress") {
          task.status = "pending"
          task.assignee = null
          task.attemptId = null
          task.updatedAt = nowIso()
          released += 1
        }
      }
      if (released) {
        fresh.activityAt = nowIso()
        await this.saveRoom(fresh)
      }
      return released
    })
  }

  async setLead(roomRef, memberName) {
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) throw new Error("room disappeared")
      const member = fresh.members.find((candidate) => candidate.name === memberName && !candidate.leftAt)
      if (!member) throw new Error(`member not found: ${memberName}`)
      for (const candidate of fresh.members) {
        if (candidate.role === "lead" && candidate !== member) candidate.role = "worker"
      }
      member.role = "lead"
      fresh.leadSessionID = member.sessionID
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return member
    })
  }

  async clearWorktree(roomRef, memberName) {
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) throw new Error("room disappeared")
      const member = fresh.members.find((candidate) => candidate.name === memberName && !candidate.leftAt)
      if (!member) throw new Error(`member not found: ${memberName}`)
      member.worktree = null
      member.lastSeenAt = nowIso()
      fresh.activityAt = member.lastSeenAt
      await this.saveRoom(fresh)
      return member
    })
  }

  async setMergePreview(roomRef, preview) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      fresh.mergePreview = preview
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return preview
    })
  }

  async decideMergePreview(roomRef, { previewId, decision, decidedBy = null, feedback = "" }) {
    if (!["approved", "rejected"].includes(decision)) {
      throw new Error(`invalid merge decision: ${decision}`)
    }
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      if (!fresh.mergePreview || fresh.mergePreview.id !== previewId) {
        throw new Error(`merge preview not found: ${previewId}`)
      }
      fresh.mergePreview.status = decision
      fresh.mergePreview.decidedBy = decidedBy ?? "operator"
      fresh.mergePreview.decidedAt = nowIso()
      fresh.mergePreview.feedback = String(feedback ?? "").slice(0, 2000)
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return fresh.mergePreview
    })
  }

  async markMergePreviewMerged(roomRef, { previewId, commit, mergedBy = null }) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      if (!fresh.mergePreview || fresh.mergePreview.id !== previewId) {
        throw new Error(`merge preview not found: ${previewId}`)
      }
      if (fresh.mergePreview.status !== "approved") {
        throw new Error(`merge preview is ${fresh.mergePreview.status}, not approved`)
      }
      fresh.mergePreview.status = "merged"
      fresh.mergePreview.mergedBy = mergedBy ?? "operator"
      fresh.mergePreview.mergedAt = nowIso()
      fresh.mergePreview.mergeCommit = String(commit)
      fresh.activityAt = fresh.mergePreview.mergedAt
      await this.saveRoom(fresh)
      return fresh.mergePreview
    })
  }

  async heartbeat(roomRef, { memberName, activity = "" }) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      const member = fresh.members.find((candidate) => candidate.name === memberName && !candidate.leftAt)
      if (!member) throw new Error(`member not found: ${memberName}`)
      member.lastSeenAt = nowIso()
      const note = String(activity ?? "").trim().slice(0, 200)
      if (note) member.activity = note
      fresh.activityAt = member.lastSeenAt
      await this.saveRoom(fresh)
      return member
    })
  }

  async sendMessage(
    roomRef,
    { fromSessionID, fromName = null, to = "lead", text, kind = "chat", taskId = null, attemptId = null, replyTo = null },
  ) {
    if (typeof text !== "string" || !text.trim()) throw new Error("message text is required")
    if (Buffer.byteLength(text, "utf8") > this.limits.maxMessageBytes) {
      throw new Error(`message exceeds ${this.limits.maxMessageBytes} bytes`)
    }
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    const sender = fromSessionID ? this.memberOf(room, fromSessionID) : null
    if (!sender && !String(fromName ?? "").trim()) {
      throw new Error("sender is not a member of this room; join the room first")
    }
    const senderName = sender ? sender.name : safeMemberName(fromName, "operator")
    const recipient = String(to || (sender?.role === "lead" ? "*" : "lead")).trim()
    if (recipient !== "*" && recipient !== "room" && recipient !== "lead" && recipient !== "operator") {
      const exists = room.members.some((member) => member.name === recipient && !member.leftAt)
      if (!exists) throw new Error(`unknown recipient: ${recipient}`)
    }
    await this.ensureCapacity(Buffer.byteLength(text, "utf8") + 512, "message")
    const message = {
      id: randomId("msg"),
      at: nowIso(),
      from: senderName,
      fromSessionID: sender?.sessionID ?? null,
      to: recipient,
      kind: String(kind || "chat").slice(0, 32),
      text: text.slice(0, this.limits.maxMessageBytes),
      ...(taskId ? { taskId: String(taskId) } : {}),
      ...(attemptId ? { attemptId: String(attemptId) } : {}),
      ...(replyTo ? { replyTo: String(replyTo) } : {}),
      // The web operator is not a session; the console reads this message
      // directly, so there is nothing to deliver to a mailbox.
      deliveredAt: recipient === "operator" ? nowIso() : null,
      readAt: null,
    }
    await withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      await appendJsonLine(this.messagesFile(fresh.id), message)
      const sender = fresh.members.find(
        (member) => member.sessionID === message.fromSessionID && !member.leftAt,
      )
      if (sender) {
        sender.lastSeenAt = message.at
        sender.activity = `message to ${recipient}`
      }
      fresh.counts.messages = (fresh.counts.messages ?? 0) + 1
      fresh.updatedAt = nowIso()
      fresh.activityAt = nowIso()
      const over = fresh.counts.messages > fresh.limits.maxMessages
      await this.saveRoom(fresh)
      if (over) await this.compactMessagesLocked(fresh, fresh.limits.maxMessages)
    })
    return message
  }

  async readMessages(
    roomRef,
    { recipient, sessionID, unreadOnly = false, pendingDelivery = false, limit = 0 } = {},
  ) {
    const room = await this.getRoomOrThrow(roomRef)
    const maxReadBytes = Math.max(256 * 1024, this.limits.maxMessages * this.limits.maxMessageBytes * 2)
    const rows = await readJsonLines(this.messagesFile(room.id), maxReadBytes)
    const filtered = rows.filter((message) => {
      if (unreadOnly && message.readAt) return false
      if (pendingDelivery && message.deliveredAt) return false
      if (!recipient) return true
      const to = String(message.to ?? "")
      if (to !== recipient && to !== "*" && to !== "room") return false
      if (sessionID && message.fromSessionID === sessionID) return false
      return true
    })
    const keep = Number(limit)
    return Number.isFinite(keep) && keep > 0 ? filtered.slice(-Math.floor(keep)) : filtered
  }

  async markMessages(roomRef, ids, field) {
    if (!Array.isArray(ids) || ids.length === 0) return 0
    const room = await this.getRoomOrThrow(roomRef)
    const wanted = new Set(ids.map(String))
    let changed = 0
    await withLock(this.roomDir(room.id), async () => {
      const rows = await readJsonLines(this.messagesFile(room.id), Math.max(256 * 1024, this.limits.maxMessages * this.limits.maxMessageBytes * 2))
      for (const row of rows) {
        if (wanted.has(String(row.id)) && !row[field]) {
          row[field] = nowIso()
          changed += 1
        }
      }
      if (changed) await writeJsonLinesAtomic(this.messagesFile(room.id), rows)
    })
    return changed
  }

  async markDelivered(roomRef, ids) {
    return this.markMessages(roomRef, ids, "deliveredAt")
  }

  async markRead(roomRef, ids) {
    return this.markMessages(roomRef, ids, "readAt")
  }

  async compactMessagesLocked(room, keep) {
    const rows = await readJsonLines(this.messagesFile(room.id), Math.max(256 * 1024, this.limits.maxMessages * this.limits.maxMessageBytes * 2))
    if (rows.length <= keep) {
      room.counts.messages = rows.length
      await this.saveRoom(room)
      return 0
    }
    const selected = new Set()
    // Never drop the newest undelivered/unread mail first.
    for (let index = rows.length - 1; index >= 0 && selected.size < keep; index -= 1) {
      const row = rows[index]
      if (!row.deliveredAt || !row.readAt) selected.add(index)
    }
    for (let index = rows.length - 1; index >= 0 && selected.size < keep; index -= 1) {
      selected.add(index)
    }
    const compacted = rows.filter((_, index) => selected.has(index))
    const dropped = rows.filter((_, index) => !selected.has(index))
    if (dropped.length) {
      await this.writeTranscriptLocked(room, dropped).catch(() => null)
    }
    await writeJsonLinesAtomic(this.messagesFile(room.id), compacted)
    room.counts.messages = compacted.length
    await this.saveRoom(room)
    return rows.length - compacted.length
  }

  async compactMessages(roomRef, keep = this.limits.maxMessages) {
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) return 0
      return this.compactMessagesLocked(fresh, Math.max(1, keep))
    })
  }

  async addTask(roomRef, { title, description = "", assignee = null, dependsOn = [], priority = "medium", createdBy = null }) {
    if (!String(title ?? "").trim()) throw new Error("task title is required")
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    const body = String(description ?? "").slice(0, this.limits.maxTaskBytes)
    const deps = Array.isArray(dependsOn) ? [...new Set(dependsOn.map(String))] : []
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      for (const dep of deps) {
        if (!fresh.tasks.some((task) => task.id === dep)) throw new Error(`unknown dependency: ${dep}`)
      }
      if (assignee && !fresh.members.some((member) => member.name === assignee && !member.leftAt)) {
        throw new Error(`unknown assignee: ${assignee}`)
      }
      const task = {
        id: randomId("task"),
        title: String(title).trim().slice(0, 200),
        description: body,
        status: "pending",
        priority: ["high", "medium", "low"].includes(priority) ? priority : "medium",
        assignee: assignee ? String(assignee) : null,
        dependsOn: deps,
        attempt: 0,
        attemptId: null,
        createdBy: createdBy ? String(createdBy) : null,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        completedAt: null,
        result: "",
        evidence: "",
      }
      fresh.tasks.push(task)
      const creator = fresh.members.find((member) => member.name === createdBy && !member.leftAt)
      if (creator) {
        creator.lastSeenAt = nowIso()
        creator.activity = `created task ${task.id}`
      }
      fresh.activityAt = nowIso()
      await this.pruneTasksLocked(fresh)
      await this.saveRoom(fresh)
      return task
    })
  }

  async claimTask(roomRef, { taskId, memberName }) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      const budget = this.budgetSnapshot(fresh, memberName)
      if (budget.room.exceeded) {
        throw budgetError(
          `room budget exceeded (cost=${budget.room.costUsd}/${budget.room.costLimitUsd}, ` +
            `tokens=${budget.room.tokens}/${budget.room.tokenLimit})`,
        )
      }
      if (budget.member?.exceeded) {
        throw budgetError(
          `member ${memberName} budget exceeded (cost=${budget.member.costUsd}/${budget.member.costLimitUsd}, ` +
            `tokens=${budget.member.tokens}/${budget.member.tokenLimit})`,
        )
      }
      const task = fresh.tasks.find((candidate) => candidate.id === taskId)
      if (!task) throw new Error(`task not found: ${taskId}`)
      const already = fresh.tasks.find(
        (candidate) =>
          candidate !== task &&
          candidate.assignee === memberName &&
          candidate.status === "in_progress",
      )
      if (already) {
        throw new Error(`member ${memberName} already has task ${already.id} in progress`)
      }
      if (task.status !== "pending") throw new Error(`task is ${task.status}, not pending`)
      if (task.assignee && task.assignee !== memberName) throw new Error(`task is assigned to ${task.assignee}`)
      const unfinished = task.dependsOn.filter((depId) => {
        const dep = fresh.tasks.find((candidate) => candidate.id === depId)
        return !dep || dep.status !== "completed"
      })
      if (unfinished.length) throw new Error(`unfinished dependencies: ${unfinished.join(", ")}`)
      task.status = "in_progress"
      task.assignee = memberName
      task.attempt = (Number(task.attempt) || 0) + 1
      task.attemptId = randomId("attempt")
      task.updatedAt = nowIso()
      const member = fresh.members.find((candidate) => candidate.name === memberName && !candidate.leftAt)
      if (member) {
        member.lastSeenAt = task.updatedAt
        member.activity = `claimed ${task.id}`
      }
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return task
    })
  }

  async updateTask(roomRef, { taskId, attemptId, status, result, evidence }) {
    if (!["completed", "failed", "cancelled", "in_progress"].includes(status)) {
      throw new Error(`invalid task status: ${status}`)
    }
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) throw new Error("room disappeared")
      const task = fresh.tasks.find((candidate) => candidate.id === taskId)
      if (!task) throw new Error(`task not found: ${taskId}`)
      if (!task.attemptId || task.attemptId !== attemptId) throw new Error("stale attempt_id; this task was reassigned")
      if (task.status === "completed" || task.status === "failed" || task.status === "cancelled") {
        throw new Error(`task is already ${task.status}`)
      }
      const nextResult = result === undefined ? task.result ?? "" : String(result)
      const nextEvidence = evidence === undefined ? task.evidence ?? "" : String(evidence)
      if (status === "completed" && !nextResult.trim() && !nextEvidence.trim()) {
        throw new Error("a completed task requires a result or evidence")
      }
      task.status = status
      task.result = nextResult.slice(0, this.limits.maxTaskBytes)
      task.evidence = nextEvidence.slice(0, this.limits.maxTaskBytes)
      task.updatedAt = nowIso()
      if (status === "completed" || status === "failed" || status === "cancelled") task.completedAt = nowIso()
      const member = fresh.members.find((candidate) => candidate.name === task.assignee && !candidate.leftAt)
      if (member) {
        member.lastSeenAt = task.updatedAt
        member.activity = `${status} ${task.id}`
      }
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return task
    })
  }

  async listTasks(roomRef, { status } = {}) {
    const room = await this.getRoomOrThrow(roomRef)
    return room.tasks.filter((task) => !status || task.status === status)
  }

  async pruneTasksLocked(room) {
    const limit = room.limits.maxTasks
    if (room.tasks.length <= limit) return 0
    const active = room.tasks.filter((task) => task.status === "in_progress" || task.status === "pending")
    const terminal = room.tasks
      .filter((task) => !active.includes(task))
      .sort((a, b) => String(a.updatedAt).localeCompare(String(b.updatedAt)))
    const keepTerminal = Math.max(0, limit - active.length)
    const kept = new Set(active)
    for (const task of terminal.slice(-keepTerminal)) kept.add(task)
    const before = room.tasks.length
    room.tasks = room.tasks.filter((task) => kept.has(task))
    room.counts.tasks = room.tasks.length
    return before - room.tasks.length
  }

  async closeRoom(roomRef) {
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) throw new Error("room disappeared")
      fresh.status = "closed"
      fresh.closedAt = nowIso()
      fresh.updatedAt = nowIso()
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return fresh
    })
  }

  async reopenRoom(roomRef) {
    const room = await this.getRoomOrThrow(roomRef)
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) throw new Error("room disappeared")
      fresh.status = "active"
      fresh.closedAt = null
      fresh.updatedAt = nowIso()
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return fresh
    })
  }

  async roomUsage(roomId) {
    return measureDirectory(this.roomDir(roomId))
  }

  async addRoomMemory(roomRef, input = {}) {
    const text = String(input.text ?? "").trim()
    if (!text) throw new Error("memory text is required")
    await this.ensureCapacity(Buffer.byteLength(text, "utf8") + 512, "memory")
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    const entry = memoryEntry({ ...input, scope: "room" })
    entry.project = path.resolve(String(room.project ?? this.root))
    entry.roomId = room.id
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh || fresh.status !== "active") throw new Error("room is not active")
      if (this.memory.enabled) this.memory.add(entry)
      fresh.memory = trimMemory(
        [...(fresh.memory ?? []), entry],
        fresh.limits.maxMemoryEntries ?? this.limits.maxMemoryEntries,
        fresh.limits.maxMemoryBytes ?? this.limits.maxMemoryBytes,
      )
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return entry
    })
  }

  async listRoomMemory(roomRef, { query = "", limit = 10 } = {}) {
    const room = await this.getRoomOrThrow(roomRef)
    if (this.memory.enabled) {
      let entries = this.memory.list({
        scope: "room",
        project: path.resolve(String(room.project ?? this.root)),
        roomId: room.id,
        query,
        limit,
      })
      if (!entries.length && room.memory?.length) {
        for (const entry of room.memory) {
          this.memory.add({
            ...entry,
            project: path.resolve(String(room.project ?? this.root)),
            roomId: room.id,
          })
        }
        entries = this.memory.list({
          scope: "room",
          project: path.resolve(String(room.project ?? this.root)),
          roomId: room.id,
          query,
          limit,
        })
      }
      if (entries.length) return entries
    }
    return searchMemory(room.memory ?? [], query, limit)
  }

  async forgetRoomMemory(roomRef, id) {
    const room = await this.getRoomOrThrow(roomRef)
    const dbRemoved = this.memory.enabled ? this.memory.forget(id) : false
    return withLock(this.roomDir(room.id), async () => {
      const fresh = await this.readRoom(room.id)
      if (!fresh) return dbRemoved
      const before = fresh.memory?.length ?? 0
      fresh.memory = (fresh.memory ?? []).filter((entry) => entry.id !== id)
      if (fresh.memory.length === before) return dbRemoved
      fresh.activityAt = nowIso()
      await this.saveRoom(fresh)
      return true
    })
  }

  projectMemoryFile(project) {
    const key = shortHash(path.resolve(String(project ?? this.root)), 16)
    return path.join(this.memoryRoot, `${key}.json`)
  }

  async readProjectMemory(project) {
    await fs.mkdir(this.memoryRoot, { recursive: true })
    const value = await readJson(this.projectMemoryFile(project), null)
    if (!value || !Array.isArray(value.entries)) {
      return { version: 1, project: path.resolve(String(project ?? this.root)), entries: [] }
    }
    return {
      version: 1,
      project: value.project ?? path.resolve(String(project ?? this.root)),
      entries: value.entries,
    }
  }

  async addProjectMemory(project, input = {}) {
    const text = String(input.text ?? "").trim()
    if (!text) throw new Error("memory text is required")
    await this.ensureCapacity(Buffer.byteLength(text, "utf8") + 512, "memory")
    const entry = memoryEntry({ ...input, scope: "project" })
    entry.project = path.resolve(String(project ?? this.root))
    entry.roomId = null
    if (this.memory.enabled) this.memory.add(entry)
    const legacy = await this.readProjectMemory(project)
    legacy.entries = trimMemory(
      [...legacy.entries, entry],
      this.limits.maxProjectMemoryEntries,
      this.limits.maxProjectMemoryBytes,
    )
    await writeJsonAtomic(this.projectMemoryFile(project), legacy)
    return entry
  }

  async listProjectMemory(project, { query = "", limit = 10 } = {}) {
    const projectPath = path.resolve(String(project ?? this.root))
    if (this.memory.enabled) {
      let entries = this.memory.list({ scope: "project", project: projectPath, query, limit })
      if (!entries.length) {
        const legacy = await this.readProjectMemory(project)
        for (const entry of legacy.entries) this.memory.add({ ...entry, project: projectPath })
        entries = this.memory.list({ scope: "project", project: projectPath, query, limit })
      }
      if (entries.length) return entries
    }
    const store = await this.readProjectMemory(project)
    return searchMemory(store.entries, query, limit)
  }

  async forgetProjectMemory(project, id) {
    const projectPath = path.resolve(String(project ?? this.root))
    const dbRemoved = this.memory.enabled ? this.memory.forget(id) : false
    const store = await this.readProjectMemory(project)
    const before = store.entries.length
    store.entries = store.entries.filter((entry) => entry.id !== id)
    if (store.entries.length === before) return dbRemoved
    await writeJsonAtomic(this.projectMemoryFile(project), store)
    return true
  }

  transcriptsDir(roomId) {
    return path.join(this.roomDir(roomId), "transcripts")
  }

  async listTranscripts(roomRef, { limit = 20 } = {}) {
    const room = await this.getRoomOrThrow(roomRef)
    return this.memory.listTranscripts(room.id, limit)
  }

  async pruneTranscriptsLocked(room) {
    if (!this.memory.enabled) return 0
    const pointers = this.memory.listTranscripts(room.id, 1000)
    let removed = 0
    let bytes = pointers.reduce((total, pointer) => total + Number(pointer.bytes || 0), 0)
    for (const pointer of [...pointers].reverse()) {
      const over = pointers.length - removed > this.limits.maxTranscripts ||
        bytes > this.limits.maxTranscriptTotalBytes
      if (!over) break
      await fs.rm(pointer.path, { force: true }).catch(() => {})
      this.memory.forgetTranscript(pointer.id)
      bytes -= Number(pointer.bytes || 0)
      removed += 1
    }
    return removed
  }

  async writeTranscriptLocked(room, dropped) {
    if (!this.memory.enabled || !dropped.length) return null
    const directory = this.transcriptsDir(room.id)
    await fs.mkdir(directory, { recursive: true })
    const lines = []
    let bytes = 0
    for (const row of dropped) {
      const line = JSON.stringify(row)
      const next = Buffer.byteLength(line, "utf8") + 1
      if (bytes + next > this.limits.transcriptMaxBytes) break
      lines.push(line)
      bytes += next
    }
    if (!lines.length) return null
    const id = randomId("transcript")
    const file = path.join(directory, `${id}.jsonl`)
    await fs.writeFile(file, lines.join("\n") + "\n", "utf8")
    const pointer = {
      id,
      project: path.resolve(String(room.project ?? this.root)),
      roomId: room.id,
      path: file,
      messageCount: lines.length,
      droppedCount: dropped.length,
      bytes,
      firstMessageId: dropped[0]?.id ?? null,
      lastMessageId: dropped.at(-1)?.id ?? null,
      createdAt: nowIso(),
    }
    this.memory.addTranscript(pointer)
    await this.pruneTranscriptsLocked(room)
    return pointer
  }

  async deleteRoomTranscripts(roomId) {
    if (!this.memory.enabled) return
    for (const pointer of this.memory.listTranscripts(roomId, 1000)) {
      await fs.rm(pointer.path, { force: true }).catch(() => {})
      this.memory.forgetTranscript(pointer.id)
    }
  }

  async pruneArchived({ pressure = false } = {}) {
    const now = Date.now()
    const archived = [...(await this.listArchivedRooms())].reverse()
    let remaining = archived.length
    let removed = 0
    let usage = await this.archiveUsage()
    for (const room of archived) {
      const age = now - Date.parse(room.archivedAt ?? room.updatedAt ?? 0)
      const expired = this.limits.archiveTtlMs > 0 && age > this.limits.archiveTtlMs
      const over = usage.bytes > this.limits.archiveMaxBytes || remaining > this.limits.maxArchived
      if (!(expired || over || pressure)) break
      await this.deleteArchivedRoom(room.id)
      removed += 1
      remaining -= 1
      usage = await this.archiveUsage()
    }
    return { removed, remaining, bytes: usage.bytes }
  }

  async gc(reason = "manual", { aggressive = false } = {}) {
    if (this.gcPromise) return this.gcPromise
    this.gcPromise = this.runGc(reason, { aggressive }).finally(() => {
      this.gcPromise = null
    })
    return this.gcPromise
  }

  async runGc(reason, { aggressive }) {
    const startedAt = nowIso()
    const before = await this.disk.snapshot({ fresh: true })
    const lowDisk = before.freeBytes < this.disk.freeFloorBytes
    const hard = aggressive || lowDisk || before.pressure === "hard"
    let rooms = await this.listRooms({ includeClosed: true })
    let removedRooms = 0
    let archivedRooms = 0
    let removedArchived = 0
    let closedRooms = 0
    let truncatedMessages = 0
    let prunedTasks = 0
    const now = Date.now()

    // Archive is cold storage, but it still counts toward the global cap.
    // Expired/over-cap archives are deleted before touching live rooms.
    const initialArchive = await this.pruneArchived({
      pressure: hard || before.usedBytes > this.disk.maxBytes,
    }).catch(() => ({ removed: 0 }))
    removedArchived += initialArchive.removed

    for (const room of rooms) {
      const stale = now - Date.parse(room.activityAt || room.updatedAt || room.createdAt || 0) > this.limits.idleRoomTtlMs
      const hasOpenTask = room.tasks.some((task) => task.status === "in_progress")
      if (room.status === "active" && this.limits.idleRoomTtlMs > 0 && stale && !hasOpenTask) {
        const closed = await this.closeRoom(room.id)
        room.status = closed.status
        room.closedAt = closed.closedAt
        closedRooms += 1
      }
    }

    rooms = await this.listRooms({ includeClosed: true })
    for (const room of rooms) {
      const keep = hard ? Math.min(100, room.limits.maxMessages) : room.limits.maxMessages
      truncatedMessages += await withLock(this.roomDir(room.id), async () => {
        const fresh = await this.readRoom(room.id)
        if (!fresh) return 0
        const removed = await this.compactMessagesLocked(fresh, keep)
        const pruned = await this.pruneTasksLocked(fresh)
        if (pruned) await this.saveRoom(fresh)
        prunedTasks += pruned
        return removed
      })
    }

    rooms = await this.listRooms({ includeClosed: true })
    const closed = rooms
      .filter((room) => room.status !== "active")
      .sort((a, b) => String(a.closedAt ?? a.updatedAt).localeCompare(String(b.closedAt ?? b.updatedAt)))
    const usageNow = await this.disk.snapshot({ fresh: true })
    let over = usageNow.usedBytes > this.disk.maxBytes || usageNow.pressure !== "ok" || rooms.length > this.limits.maxRooms
    for (const room of closed) {
      const age = now - Date.parse(room.closedAt ?? room.updatedAt ?? 0)
      const expired = this.limits.closedRoomTtlMs > 0 && age > this.limits.closedRoomTtlMs
      if (!(expired || hard || over)) continue
      const archiveUsage = await this.archiveUsage()
      const archived = await this.listArchivedRooms()
      const archiveFull =
        archiveUsage.bytes >= this.limits.archiveMaxBytes ||
        archived.length >= this.limits.maxArchived
      if (expired && !hard && !over && !archiveFull) {
        await this.archiveRoom(room.id)
        archivedRooms += 1
      } else {
        await this.deleteRoom(room.id)
        removedRooms += 1
      }
      const next = await this.disk.snapshot({ fresh: true })
      const rootCount = (await this.listRooms({ includeClosed: true })).length
      over = next.usedBytes > this.disk.maxBytes || next.pressure !== "ok" || rootCount > this.limits.maxRooms
      if (!over && !expired && !hard) break
    }

    if (hard || over) {
      const pruned = await this.pruneArchived({ pressure: true }).catch(() => ({ removed: 0 }))
      removedArchived += pruned.removed
    }

    // Last resort for active rooms: shrink history hard, never delete the room.
    if (hard || over) {
      const remaining = await this.listRooms({ includeClosed: false })
      for (const room of remaining) {
        truncatedMessages += await withLock(this.roomDir(room.id), async () => {
          const fresh = await this.readRoom(room.id)
          if (!fresh) return 0
          return this.compactMessagesLocked(fresh, Math.min(50, fresh.limits.maxMessages))
        })
      }
    }

    const after = await this.disk.snapshot({ fresh: true })
    const summary = {
      at: startedAt,
      finishedAt: nowIso(),
      reason,
      aggressive: hard,
      lowDisk,
      before,
      after,
      removedRooms,
      archivedRooms,
      removedArchived,
      closedRooms,
      truncatedMessages,
      prunedTasks,
      pressure: after.pressure,
      note:
        after.freeBytes < this.disk.freeFloorBytes
          ? "free space still below floor; writes are blocked until space is freed"
          : after.usedBytes > this.disk.maxBytes
            ? "active room state still above cap; history was trimmed, writes may be blocked"
            : "ok",
    }
    await writeJsonAtomic(path.join(this.root, "gc.json"), summary).catch(() => {})
    this.lastGc = summary
    return summary
  }

  async deleteRoom(roomRef) {
    const room = await this.getRoomOrThrow(roomRef)
    if (room.status === "active") throw new Error("refusing to delete an active room")
    await this.deleteRoomTranscripts(room.id)
    await fs.rm(this.roomDir(room.id), { recursive: true, force: true })
    return room.id
  }

  async status(roomRef) {
    const room = await this.getRoomOrThrow(roomRef)
    const usage = await this.roomUsage(room.id)
    const disk = await this.disk.snapshot({ fresh: true })
    const messages = await this.readMessages(room.id)
    const tasks = room.tasks.reduce((counts, task) => {
      counts[task.status] = (counts[task.status] ?? 0) + 1
      return counts
    }, {})
    return {
      room,
      usage,
      disk,
      messages: {
        total: messages.length,
        unread: messages.filter((message) => !message.readAt).length,
        undelivered: messages.filter((message) => !message.deliveredAt).length,
      },
      tasks,
      lastGc: this.lastGc,
    }
  }

  formatRoom(room, { includeMembers = true } = {}) {
    const members = includeMembers
      ? room.members.filter((member) => !member.leftAt).map((member) => `${member.name}(${member.role})`).join(", ")
      : ""
    return `${room.id}  ${room.name}  [${room.status}]${members ? `  members: ${members}` : ""}${room.purpose ? `  — ${truncate(room.purpose, 100)}` : ""}`
  }
}

export { RoomDiskFullError }
