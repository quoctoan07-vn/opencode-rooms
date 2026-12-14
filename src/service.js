import { createHash } from "node:crypto"
import { execFile } from "node:child_process"
import path from "node:path"
import { promisify } from "node:util"

import { formatBytes, MEMBER_STALE_MS, randomId, truncate } from "./util.js"
import { searchMemory } from "./store.js"

const execFileAsync = promisify(execFile)

async function git(directory, ...args) {
  const { stdout } = await execFileAsync("git", ["-C", directory, ...args], {
    timeout: 15_000,
    maxBuffer: 4 * 1024 * 1024,
  })
  return String(stdout).trim()
}

const PROMPT_ACK_RULE =
  "Do not send acknowledgement-only messages. Use room_send only when it carries information someone needs."

function budgetError(message) {
  const error = new Error(message)
  error.code = "ROOM_BUDGET_EXCEEDED"
  return error
}

function parseModelRef(model) {
  if (!model || typeof model !== "string") return undefined
  const slash = model.indexOf("/")
  if (slash < 1 || slash === model.length - 1) return undefined
  return { providerID: model.slice(0, slash), id: model.slice(slash + 1) }
}

/**
 * V2 room service.
 *
 * The context is the OpenCode server client; it has no separate `client`
 * property. Sessions are admitted with `session.prompt({ delivery: "queue" })`
 * so a busy member is not interrupted. The host owns the queue; the plugin
 * never polls for status during normal delivery.
 */
export class RoomService {
  constructor({
    store,
    session,
    worktree = null,
    projectID = null,
    models = [],
    projectDirectory,
    logger = async () => {},
  }) {
    this.store = store
    this.session = session
    this.worktree = worktree
    this.projectID = projectID
    this.models = models
    this.projectDirectory = path.resolve(projectDirectory)
    this.logger = logger
  }

  setModels(models) {
    this.models = Array.isArray(models) ? models : []
  }

  hasModel(ref) {
    if (!ref) return false
    if (!this.models.length) return true
    return this.models.some((model) => `${model.providerID}/${model.id}` === ref || model.ref === ref)
  }

  resolveModel({ room, memberName = null, explicit = null, tier = null }) {
    if (explicit) return explicit
    const policy = room.modelTiers ?? {}
    const budget = this.store.budgetSnapshot(room, memberName)
    const routeAt = Math.max(0, Math.min(1, Number(room.limits?.budgetRouteAt) || 0.8))
    const nearLimit = [budget.room, budget.member]
      .filter(Boolean)
      .some((entry) => {
        const cost = entry.costLimitUsd > 0 && entry.costUsd / entry.costLimitUsd >= routeAt
        const tokens = entry.tokenLimit > 0 && entry.tokens / entry.tokenLimit >= routeAt
        return cost || tokens
      })
    const chosenTier =
      tier ||
      (nearLimit && policy.cheap ? "cheap" : policy.balanced ? "balanced" : policy.cheap ? "cheap" : null)
    if (!chosenTier) return undefined
    const candidates = [
      policy[chosenTier],
      ...(room.modelFallbacks ?? []),
      policy.balanced,
      policy.cheap,
      policy.strong,
    ].filter(Boolean)
    return [...new Set(candidates)].find((candidate) => this.hasModel(candidate))
  }

  async createWorktree(room, memberName) {
    if (!this.worktree || typeof this.worktree.create !== "function") {
      throw new Error("worktree isolation is not available on this host")
    }
    const name = `rooms-${room.slug || room.id}-${memberName}-${randomId("wt").slice(-6)}`
    const head = await git(room.directory, "rev-parse", "HEAD")
    if (!head) throw new Error(`could not resolve HEAD in ${room.directory}`)
    const result = await this.worktree.create(
      { ...(this.projectID ? { projectID: this.projectID } : {}), name, branch: head },
      { signal: AbortSignal.timeout(15_000) },
    )
    if (!result?.directory) throw new Error("worktree.create returned no directory")
    const directory = path.resolve(result.directory)
    let branch = await git(directory, "branch", "--show-current").catch(() => "")
    if (!branch) {
      await git(directory, "switch", "-c", name).catch((error) => {
        void this.logger("warn", `could not create worktree branch ${name}: ${String(error)}`)
      })
      branch = name
    }
    return {
      name,
      directory,
      branch,
      base: head,
      createdAt: new Date().toISOString(),
    }
  }

  async removeWorktree(worktree, { force = false } = {}) {
    if (!worktree?.directory) return false
    if (!this.worktree || typeof this.worktree.remove !== "function") return false
    try {
      await this.worktree.remove(
        {
          ...(this.projectID ? { projectID: this.projectID } : {}),
          directory: worktree.directory,
          force,
        },
        { signal: AbortSignal.timeout(15_000) },
      )
      return true
    } catch (error) {
      void this.logger("warn", `could not remove worktree ${worktree.directory}: ${String(error)}`)
      return false
    }
  }

  worktreesFor(room) {
    return room.members
      .filter((member) => !member.leftAt && member.worktree?.directory)
      .map((member) => ({
        name: member.name,
        role: member.role,
        sessionID: member.sessionID,
        worktree: member.worktree,
      }))
  }

  async removeRoomWorktree({ roomRef, sessionID, memberName, force = false }) {
    const room = await this.projectRoom(roomRef)
    const caller = await this.memberFor(room, sessionID)
    if (caller.role !== "lead") throw new Error("only the room lead can remove a worktree")
    const target = room.members.find((member) => member.name === memberName && !member.leftAt)
    if (!target) throw new Error(`member not found: ${memberName}`)
    if (!target.worktree?.directory) throw new Error(`member ${memberName} has no worktree`)
    const removed = await this.removeWorktree(target.worktree, { force })
    if (removed) await this.store.clearWorktree(room.id, memberName)
    return { member: target.name, worktree: target.worktree, removed }
  }

  async cleanupClosedWorktrees() {
    const rooms = await this.store.listRooms({ includeClosed: true, project: this.projectDirectory })
    let removed = 0
    for (const room of rooms) {
      if (room.status === "active") continue
      for (const entry of this.worktreesFor(room)) {
        if (await this.removeWorktree(entry.worktree, { force: false })) {
          await this.store.clearWorktree(room.id, entry.name).catch(() => {})
          removed += 1
        }
      }
    }
    return removed
  }

  async mergePreview({ roomRef, sessionID, memberName }) {
    const room = await this.projectRoom(roomRef)
    const caller = await this.memberFor(room, sessionID)
    if (caller.role !== "lead") throw new Error("only the room lead can preview a merge")
    const target = room.members.find((member) => member.name === memberName && !member.leftAt)
    if (!target) throw new Error(`member not found: ${memberName}`)
    if (!target.worktree?.directory) throw new Error(`member ${memberName} has no worktree`)
    const directory = target.worktree.directory
    const base = target.worktree.base || "HEAD"
    const [status, stat, diff] = await Promise.all([
      git(directory, "status", "--porcelain").catch(() => ""),
      git(directory, "diff", "--stat", base).catch(() => ""),
      git(directory, "diff", "--no-ext-diff", "--unified=2", base).catch(() => ""),
    ])
    const hash = createHash("sha256").update(`${base}\n${status}\n${diff}`).digest("hex")
    const preview = {
      id: randomId("merge"),
      member: target.name,
      branch: target.worktree.branch || "",
      base,
      directory,
      hash,
      stat: stat.slice(0, 4000),
      diff: diff.slice(0, 16 * 1024),
      files: status.split("\n").filter(Boolean).slice(0, 200),
      status: "draft",
      createdAt: new Date().toISOString(),
      decidedBy: null,
      decidedAt: null,
      feedback: "",
    }
    await this.store.setMergePreview(room.id, preview)
    return preview
  }

  async executeMerge({ roomRef, sessionID, previewId, removeWorktree = false }) {
    const room = await this.projectRoom(roomRef)
    const caller = await this.memberFor(room, sessionID)
    if (caller.role !== "lead") throw new Error("only the room lead can execute a merge")
    const preview = room.mergePreview
    if (!preview || preview.id !== previewId) throw new Error(`merge preview not found: ${previewId}`)
    if (preview.status !== "approved") throw new Error(`merge preview is ${preview.status}, not approved`)
    const target = room.members.find((member) => member.name === preview.member && !member.leftAt)
    if (!target?.worktree?.directory) throw new Error(`member ${preview.member} has no worktree`)
    const directory = target.worktree.directory
    const base = preview.base || target.worktree.base || "HEAD"
    const [status, diff] = await Promise.all([
      git(directory, "status", "--porcelain"),
      git(directory, "diff", "--no-ext-diff", "--unified=2", base),
    ])
    const hash = createHash("sha256").update(`${base}\n${status}\n${diff}`).digest("hex")
    if (hash !== preview.hash) throw new Error("merge preview is stale; run room_merge_preview again")
    if ((await git(room.directory, "status", "--porcelain")).trim()) {
      throw new Error("room checkout is dirty; commit or stash changes before merging")
    }
    await git(room.directory, "merge-base", "--is-ancestor", base, "HEAD")
    const baseCommit = await git(room.directory, "rev-parse", "HEAD")
    if (status.trim()) {
      await git(directory, "add", "-A")
      await git(directory, "commit", "-m", `rooms: ${preview.member} ${preview.id}`)
    }
    const branch = (await git(directory, "branch", "--show-current")) || preview.branch
    if (!branch) throw new Error("worktree branch is detached")
    try {
      await git(room.directory, "merge", "--no-ff", branch, "-m", `rooms: merge ${preview.member} (${preview.id})`)
    } catch (error) {
      const conflicts = await git(room.directory, "diff", "--name-only", "--diff-filter=U").catch(() => "")
      await git(room.directory, "merge", "--abort").catch(() => {})
      const conflictError = new Error(
        `merge conflict in ${conflicts.trim() || "unknown files"}; aborted and left base untouched`,
      )
      conflictError.code = "ROOM_MERGE_CONFLICT"
      conflictError.conflicts = conflicts.split("\n").filter(Boolean)
      throw conflictError
    }
    const commit = await git(room.directory, "rev-parse", "HEAD")
    try {
      const merged = await this.store.markMergePreviewMerged(room.id, {
        previewId,
        commit,
        mergedBy: caller.name,
      })
      if (removeWorktree) {
        const removed = await this.removeWorktree(target.worktree, { force: false })
        if (removed) await this.store.clearWorktree(room.id, target.name)
      }
      return { preview: merged, commit, conflicts: [] }
    } catch (error) {
      await git(room.directory, "reset", "--hard", baseCommit).catch(() => {})
      throw error
    }
  }

  async decideMergePreview({ roomRef, sessionID, previewId, decision, feedback = "", admin = false }) {
    const room = await this.projectRoom(roomRef)
    let caller = null
    if (!admin) {
      caller = await this.memberFor(room, sessionID)
      if (caller.role !== "lead") throw new Error("only the room lead or operator can decide a merge")
    }
    return this.store.decideMergePreview(room.id, {
      previewId,
      decision,
      decidedBy: admin ? "operator" : caller.name,
      feedback,
    })
  }

  async recordUsage(sessionID, usage) {
    const rooms = await this.store.listRooms({ includeClosed: false, project: this.projectDirectory })
    for (const room of rooms) {
      if (!room.members.some((member) => member.sessionID === sessionID && !member.leftAt)) continue
      return this.store.recordUsage(room.id, sessionID, usage)
    }
    return null
  }

  async projectRoom(ref) {
    const room = await this.store.getRoomOrThrow(ref, { project: this.projectDirectory })
    if (room.project && path.resolve(room.project) !== this.projectDirectory) {
      throw new Error(`room ${room.id} belongs to another project`)
    }
    return room
  }

  async memberFor(room, sessionID) {
    const member = room.members.find((candidate) => candidate.sessionID === sessionID && !candidate.leftAt)
    if (!member) throw new Error("this session is not a member of the room; call room_join first")
    return member
  }

  async addMemory({ roomRef, sessionID, scope = "room", text, tags = [], kind = "note" }) {
    const room = await this.projectRoom(roomRef)
    const member = await this.memberFor(room, sessionID)
    if (scope === "project") {
      return this.store.addProjectMemory(this.projectDirectory, {
        text,
        tags,
        kind,
        createdBy: member.name,
      })
    }
    return this.store.addRoomMemory(room.id, { text, tags, kind, createdBy: member.name })
  }

  async listMemory({ roomRef, sessionID, scope = "room", query = "", limit = 10 }) {
    const room = await this.projectRoom(roomRef)
    await this.memberFor(room, sessionID)
    if (scope === "project") {
      return this.store.listProjectMemory(this.projectDirectory, { query, limit })
    }
    return this.store.listRoomMemory(room.id, { query, limit })
  }

  async forgetMemory({ roomRef, sessionID, scope = "room", id }) {
    const room = await this.projectRoom(roomRef)
    await this.memberFor(room, sessionID)
    if (scope === "project") {
      return this.store.forgetProjectMemory(this.projectDirectory, id)
    }
    return this.store.forgetRoomMemory(room.id, id)
  }

  memoryPrompt(room, query, limit = 6) {
    const entries = searchMemory(room.memory ?? [], query, limit)
    if (!entries.length) return []
    return [
      "",
      "Relevant room memory (durable across message compaction; use memory tools for more):",
      ...entries.map(
        (entry) =>
          `- [${entry.kind}${entry.tags?.length ? `:${entry.tags.join(",")}` : ""}] ${truncate(entry.text, 500)}`,
      ),
    ]
  }

  async heartbeat({ roomRef, sessionID, activity }) {
    const room = await this.projectRoom(roomRef)
    const member = await this.memberFor(room, sessionID)
    return this.store.heartbeat(room.id, { memberName: member.name, activity })
  }

  async listSessions() {
    if (typeof this.session?.list !== "function") return []
    const result = await this.session.list({}).catch(() => null)
    const sessions = result?.data ?? result ?? []
    return (Array.isArray(sessions) ? sessions : [])
      .filter((session) => session?.id && !session.parentID)
      .slice(0, 50)
      .map((session) => ({
        id: String(session.id),
        title: String(session.title ?? session.id),
        directory: session.location?.directory ?? session.directory ?? "",
        updated: session.time?.updated ?? null,
      }))
  }

  async createRoom({
    name,
    directory,
    purpose,
    sessionID,
    limits,
    requirePlan = false,
    modelTiers = {},
    modelFallbacks = [],
  }) {
    return this.store.createRoom({
      name,
      directory: directory ? path.resolve(this.projectDirectory, directory) : this.projectDirectory,
      project: this.projectDirectory,
      leadSessionID: sessionID,
      purpose,
      limits,
      requirePlan,
      modelTiers,
      modelFallbacks,
    })
  }

  async budgetStatus(room, memberName = null) {
    return this.store.budgetSnapshot(room, memberName)
  }

  async submitPlan({ roomRef, sessionID, text }) {
    const room = await this.projectRoom(roomRef)
    const member = await this.memberFor(room, sessionID)
    if (member.role !== "lead") throw new Error("only the room lead can submit a plan")
    return this.store.setPlan(room.id, { text, createdBy: member.name })
  }

  async decidePlan({ roomRef, sessionID, decision, feedback = "", admin = false }) {
    const room = await this.projectRoom(roomRef)
    let member = null
    if (!admin) {
      member = await this.memberFor(room, sessionID)
      if (member.role !== "lead") throw new Error("only the room lead or the web operator can decide a plan")
    }
    return this.store.decidePlan(room.id, {
      decision,
      decidedBy: admin ? "operator" : member.name,
      feedback,
    })
  }

  async joinRoom({ roomRef, sessionID, name, role, agent, model, prompt, readOnly, budgetCostUsd = 0, budgetTokens = 0 }) {
    return this.store.joinRoom(roomRef, {
      sessionID,
      name,
      role,
      agent,
      model,
      prompt,
      readOnly,
      budget:
        Number(budgetCostUsd) > 0 || Number(budgetTokens) > 0
          ? {
              costUsd: Math.max(0, Number(budgetCostUsd) || 0),
              tokens: Math.max(0, Number(budgetTokens) || 0),
            }
          : null,
    })
  }

  /**
   * Post a message from the local web console. The console is not an OpenCode
   * session, so the message has no sender session; it is still routed through
   * the normal mailbox and can wake idle bots.
   */
  async postOperatorMessage({ roomRef, to = "room", text, replyTo = null }) {
    const room = await this.projectRoom(roomRef)
    const message = await this.store.sendMessage(room.id, {
      fromSessionID: null,
      fromName: "operator",
      to,
      text,
      kind: "chat",
      replyTo,
    })
    const delivery = await this.deliverRoom(room.id).catch((error) => {
      void this.logger("warn", `operator message delivery failed: ${String(error)}`)
      return { delivered: 0, queued: 0, recipients: [] }
    })
    return { room, message, delivery }
  }

  async spawnMember({
    roomRef,
    sessionID,
    name,
    role = "worker",
    agent,
    model,
    prompt,
    directory,
    task,
    readOnly = false,
    worktree = false,
    budgetCostUsd = 0,
    budgetTokens = 0,
    modelTier = null,
    admin = false,
  }) {
    const room = await this.projectRoom(roomRef)
    if (room.status !== "active") throw new Error(`room is ${room.status}`)
    const caller = admin
      ? room.members.find((member) => member.role === "lead" && !member.leftAt)
      : await this.memberFor(room, sessionID)
    if (!caller) throw new Error("room has no active lead")
    if (caller.role !== "lead") throw new Error("only the room lead can spawn members")
    if (room.planRequired && room.plan?.status !== "approved") {
      throw new Error("room plan is not approved; submit it with room_plan and get operator approval first")
    }
    const budget = this.store.budgetSnapshot(room)
    if (budget.room.exceeded) {
      throw budgetError(
        `room budget exceeded (cost=${budget.room.costUsd}/${budget.room.costLimitUsd}, ` +
          `tokens=${budget.room.tokens}/${budget.room.tokenLimit})`,
      )
    }
    const activeMembers = room.members.filter((member) => !member.leftAt).length
    if (activeMembers >= room.limits.maxMembers) throw new Error(`room member limit reached (${room.limits.maxMembers})`)
    await this.store.ensureCapacity(4096, "spawn")
    const selectedModel = this.resolveModel({ room, explicit: model, tier: modelTier })
    const modelRef = selectedModel ? parseModelRef(selectedModel) : undefined
    if (selectedModel && !modelRef) throw new Error(`invalid model "${selectedModel}"; use provider/model`)
    const memberName = String(name || role || "worker").trim()
    const targetDirectory = directory ? path.resolve(this.projectDirectory, directory) : room.directory
    const title = `rooms:${room.name}/${memberName}`
    let worktreeInfo = null
    if (worktree) {
      worktreeInfo = await this.createWorktree(room, memberName)
    }
    let child
    try {
      child = await this.session.create({
        title,
        parentID: admin ? room.leadSessionID : sessionID,
        ...(agent ? { agent } : {}),
        ...(modelRef ? { model: modelRef } : {}),
        location: { directory: worktreeInfo?.directory ?? targetDirectory },
        metadata: { rooms: room.id, roomsMember: memberName },
      })
      if (!child?.id) throw new Error("session.create returned no id")
    } catch (error) {
      await this.removeWorktree(worktreeInfo)
      throw new Error(`could not create member session: ${error instanceof Error ? error.message : String(error)}`)
    }

    let joined = false
    try {
      const result = await this.store.joinRoom(room.id, {
        sessionID: child.id,
        name: memberName,
        role,
        agent,
        model: selectedModel ?? model,
        prompt,
        readOnly,
        worktree: worktreeInfo,
        budget:
          Number(budgetCostUsd) > 0 || Number(budgetTokens) > 0
            ? {
                costUsd: Math.max(0, Number(budgetCostUsd) || 0),
                tokens: Math.max(0, Number(budgetTokens) || 0),
              }
            : null,
      })
      joined = true
      const lead = room.members.find((member) => member.role === "lead" && !member.leftAt)
      const assignment = this.memberPrompt({
        room: { ...room, directory: worktreeInfo?.directory ?? targetDirectory },
        member: result.member,
        lead: lead?.name ?? "lead",
        task,
      })
      await this.session.prompt({
        sessionID: child.id,
        text: assignment,
        delivery: "queue",
        metadata: { rooms: room.id, roomsKind: "assignment" },
      })
      return { room: result.room, member: result.member, sessionID: child.id, worktree: worktreeInfo }
    } catch (error) {
      if (joined) await this.store.removeMember(room.id, memberName).catch(() => {})
      await this.session.interrupt({ sessionID: child.id, resume: false }).catch(() => {})
      await this.session.remove({ sessionID: child.id }).catch(() => {})
      await this.removeWorktree(worktreeInfo)
      throw error
    }
  }

  async removeMemberAdmin({ roomRef, sessionID, name, admin = false }) {
    const room = await this.projectRoom(roomRef)
    let caller = null
    if (!admin) {
      caller = await this.memberFor(room, sessionID)
      if (caller.role !== "lead") throw new Error("only the room lead can remove a bot")
    }
    const target = room.members.find((member) => member.name === name && !member.leftAt)
    if (!target) throw new Error(`member not found: ${name}`)
    const others = room.members.filter((member) => !member.leftAt && member !== target)
    await this.store.releaseMemberTasks(room.id, name).catch(() => {})
    if (target.worktree) await this.removeWorktree(target.worktree, { force: true })
    await this.store.removeMember(room.id, name)
    let closed = false
    if (target.role === "lead" && others[0]) {
      await this.store.setLead(room.id, others[0].name)
    } else if (target.role === "lead" && others.length === 0) {
      await this.store.closeRoom(room.id)
      closed = true
    }
    // Never delete the actual chat session when its lead membership is removed.
    if (target.role !== "lead") {
      await this.session.interrupt({ sessionID: target.sessionID, resume: false }).catch(() => {})
      await this.session.remove({ sessionID: target.sessionID }).catch(() => {})
    }
    return { member: target, closed }
  }

  async updateMember({
    roomRef,
    sessionID,
    name,
    newName,
    prompt,
    model,
    agent,
    role,
    readOnly,
    budgetCostUsd,
    budgetTokens,
    clearBudget = false,
    modelTier = null,
    admin = false,
  }) {
    const room = await this.projectRoom(roomRef)
    if (!admin) {
      const caller = await this.memberFor(room, sessionID)
      if (caller.role !== "lead") throw new Error("only the room lead can update a member")
    }
    const target = room.members.find((member) => member.name === name && !member.leftAt)
    if (!target) throw new Error(`member not found: ${name}`)
    if (newName) {
      const next = String(newName).trim()
      if (room.members.some((member) => member !== target && member.name === next && !member.leftAt)) {
        throw new Error(`member name already taken: ${next}`)
      }
    }
    const selectedModel = this.resolveModel({ room, explicit: model, tier: modelTier })
    const modelRef = selectedModel ? parseModelRef(selectedModel) : undefined
    if (selectedModel && !modelRef) throw new Error(`invalid model "${selectedModel}"; use provider/model`)
    if (modelRef) await this.session.switchModel({ sessionID: target.sessionID, model: modelRef })
    if (agent) await this.session.switchAgent({ sessionID: target.sessionID, agent: String(agent) })
    const result = await this.store.updateMember(room.id, target.name, {
      newName: newName || undefined,
      prompt,
      model: model !== undefined || modelTier
        ? selectedModel
          ? String(selectedModel)
          : null
        : undefined,
      agent: agent !== undefined ? (agent ? String(agent) : null) : undefined,
      role,
      readOnly,
      budgetCostUsd,
      budgetTokens,
      clearBudget,
    })
    if (newName) {
      await this.session
        .update({ sessionID: target.sessionID, title: `rooms:${room.name}/${result.member.name}` })
        .catch(() => {})
    }
    if (prompt !== undefined && this.session.instructions?.entry) {
      const key = `rooms:${room.id}:job`
      try {
        if (prompt) {
          await this.session.instructions.entry.put({ sessionID: target.sessionID, key, value: String(prompt) })
        } else {
          await this.session.instructions.entry.remove({ sessionID: target.sessionID, key })
        }
      } catch {
        // Older hosts may not expose instruction entries; the prompt is still
        // stored and re-injected with every room message.
      }
    }
    return result
  }

  memberPrompt({ room, member, lead, task }) {
    return [
      `You are "${member.name}", role ${member.role}, in the OpenCode room "${room.name}" (${room.id}).`,
      `The room lead is "${lead}".`,
      `Working directory: ${room.directory}`,
      ...(member.worktree?.directory
        ? [
            `Isolated worktree: ${member.worktree.directory}`,
            "All file edits and shell commands must target that worktree; do not edit the project root.",
          ]
        : []),
      `Model: ${member.model || "inherited from the session"}`,
      `Agent: ${member.agent || "inherited from the session"}`,
      ...(member.prompt
        ? ["", "Your persistent job instructions:", truncate(member.prompt, 8000)]
        : []),
      ...this.memoryPrompt(room, `${member.role} ${member.prompt ?? ""} ${task ?? ""}`),
      "",
      "Room protocol:",
      `- Get the board with room_tasks({ room: "${room.id}" }).`,
      `- Claim a task with room_task_claim({ room: "${room.id}", task_id: "..." }).`,
      `- Update it with room_task_update({ room: "${room.id}", task_id: "...", attempt_id: "...", status: "completed", result: "..." }).`,
      `- Message the lead with room_send({ room: "${room.id}", to: "${lead}", text: "..." }).`,
      `- For long work, call room_heartbeat({ room: "${room.id}", activity: "..." }) at least every few minutes.`,
      "- You are woken by messages; do not poll room_inbox in a loop.",
      "- Work only on your assignment; report blockers instead of silently expanding scope.",
      `- ${PROMPT_ACK_RULE}`,
      "",
      "Your first assignment:",
      String(task ?? "").trim() || "Read the room task board and claim the next suitable task.",
    ].join("\n")
  }

  async unreadFor(room, member) {
    return this.store.readMessages(room.id, {
      recipient: member.name,
      sessionID: member.sessionID,
      unreadOnly: true,
    })
  }

  formatMessage(room, message, member) {
    return [
      `[rooms] ${room.name} (${room.id}) — from ${message.from}:`,
      truncate(message.text, 4000),
      ...(member.prompt
        ? ["", `Persistent job instructions for ${member.name}:`, truncate(member.prompt, 4000)]
        : []),
      ...this.memoryPrompt(room, message.text),
      "",
      `You are ${member.name}. Reply with room_send({ room: "${room.id}", to: "${message.from}" | "lead", text: "..." }); read tasks with room_tasks.`,
      PROMPT_ACK_RULE,
    ].join("\n")
  }

  async targetsFor(room, message) {
    const active = room.members.filter((member) => !member.leftAt)
    if (message.to === "*" || message.to === "room") return active
    if (message.to === "lead") return active.filter((member) => member.role === "lead")
    return active.filter((member) => member.name === message.to)
  }

  /**
   * Deliver only to idle sessions. Busy sessions keep their mail; a
   * session.idle subscription flushes it. All state is read at delivery time so
   * a stale wake cannot land in a closed room.
   */
  async deliverRoom(roomRef, { force = false } = {}) {
    const room = await this.store.getRoom(roomRef, { project: this.projectDirectory })
    if (!room || room.status !== "active") return { delivered: 0, queued: 0, recipients: [] }
    const pending = await this.store.readMessages(room.id, { pendingDelivery: true })
    if (!pending.length) return { delivered: 0, queued: 0, recipients: [] }

    const bySession = new Map()
    for (const message of pending) {
      for (const member of await this.targetsFor(room, message)) {
        if (!member.sessionID || member.sessionID === message.fromSessionID) continue
        const entry = bySession.get(member.sessionID) ?? { member, messages: [] }
        entry.messages.push(message)
        bySession.set(member.sessionID, entry)
      }
    }

    let delivered = 0
    let queued = 0
    const recipients = []
    for (const [sessionID, entry] of bySession) {
      const text = entry.messages.map((message) => this.formatMessage(room, message, entry.member)).join("\n\n---\n\n")
      try {
        await this.session.prompt({
          sessionID,
          text,
          delivery: force ? "steer" : "queue",
          metadata: { rooms: room.id, roomsKind: "mail" },
        })
        await this.store.markDelivered(room.id, entry.messages.map((message) => message.id))
        delivered += entry.messages.length
        recipients.push(entry.member.name)
        continue
      } catch (error) {
        queued += entry.messages.length
        await this.logger("warn", `room delivery failed for ${entry.member.name}`, {
          room: room.id,
          sessionID,
          error: error instanceof Error ? error.message : String(error),
        })
      }
    }
    return { delivered, queued, recipients }
  }

  async flushForSession(sessionID) {
    const rooms = await this.store.listRooms({ includeClosed: false, project: this.projectDirectory })
    for (const room of rooms) {
      if (!this.store.memberOf(room, sessionID)) continue
      const pending = await this.store.readMessages(room.id, { pendingDelivery: true })
      if (pending.length) await this.deliverRoom(room.id).catch(() => {})
    }
  }

  async roomStatus(roomRef) {
    const status = await this.store.status(roomRef)
    const working = new Set(
      status.room.tasks
        .filter((task) => task.status === "in_progress")
        .map((task) => task.assignee)
        .filter(Boolean),
    )
    const now = Date.now()
    const live = status.room.members
      .filter((member) => !member.leftAt)
      .map((member) => {
        const seen = Date.parse(String(member.lastSeenAt ?? ""))
        const liveStatus = working.has(member.name)
          ? "working"
          : !Number.isFinite(seen)
            ? "unknown"
            : now - seen > MEMBER_STALE_MS
              ? "stale"
              : "alive"
        return { ...member, liveStatus }
      })
    return {
      ...status,
      room: { ...status.room, members: live },
      budget: this.store.budgetSnapshot(status.room),
    }
  }

  formatStatus(status) {
    const { room, usage, disk } = status
    const budget = this.store.budgetSnapshot(room)
    const members = room.members
      .map((member) => {
        const cost = Number(member.usage?.cost || 0)
        const tokens = Number(member.usage?.inputTokens || 0) + Number(member.usage?.outputTokens || 0)
        const usageText = member.usage ? `,cost=${cost.toFixed(4)},tok=${tokens}` : ""
        const worktreeText = member.worktree?.directory
          ? `,wt=${path.basename(member.worktree.directory)}`
          : ""
        return `${member.name}(${member.role},${member.model || "default-model"},${member.agent || "default-agent"},${member.liveStatus ?? "?"}${usageText}${worktreeText})`
      })
      .join(", ")
    const tasks = Object.entries(status.tasks)
      .map(([name, count]) => `${name}=${count}`)
      .join(" ")
    return [
      `room ${room.id} "${room.name}" [${room.status}] project=${room.project ?? "-"} dir=${room.directory}`,
      `plan: ${room.plan ? `${room.plan.status} by ${room.plan.createdBy ?? "?"}${room.plan.decidedBy ? ` / ${room.plan.decidedBy}` : ""}` : room.planRequired ? "required, not submitted" : "not required"}`,
      `budget: cost=${budget.room.costUsd.toFixed(4)}/${budget.room.costLimitUsd || "∞"} tokens=${budget.room.tokens}/${budget.room.tokenLimit || "∞"}${budget.room.exceeded ? " EXCEEDED" : ""}`,
      ...(room.modelTiers && Object.values(room.modelTiers).some(Boolean)
        ? [`models: cheap=${room.modelTiers.cheap ?? "-"} balanced=${room.modelTiers.balanced ?? "-"} strong=${room.modelTiers.strong ?? "-"} fallbacks=${(room.modelFallbacks ?? []).join(",") || "-"}`]
        : []),
      `members: ${members || "(none)"}`,
      `tasks: ${tasks || "(none)"}  messages: total=${status.messages.total} unread=${status.messages.unread} undelivered=${status.messages.undelivered}`,
      `room state: ${formatBytes(usage.bytes)} (cap ${formatBytes(room.limits.roomMaxBytes)})  store: ${formatBytes(disk.usedBytes)}/${formatBytes(disk.maxBytes)}  disk free: ${formatBytes(disk.freeBytes)} (floor ${formatBytes(disk.floorBytes)})`,
      `pressure: ${disk.pressure}${status.lastGc ? `  lastGC=${status.lastGc.finishedAt} removedRooms=${status.lastGc.removedRooms}` : ""}`,
    ].join("\n")
  }
}
