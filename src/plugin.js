import { randomBytes } from "node:crypto"
import os from "node:os"
import path from "node:path"

import { Plugin } from "@opencode/plugin"

import { RoomStore } from "./store.js"
import { RoomService } from "./service.js"
import { RoomsRpc } from "./rpc.js"
import { startWebUi } from "./web.js"
import { formatBytes, truncate } from "./util.js"

const DAY = 86_400_000
const DEFAULT_GC_INTERVAL_MS = 5 * 60_000

const S = {
  str: (description, extra = {}) => ({ type: "string", description, ...extra }),
  int: (description, extra = {}) => ({ type: "integer", description, ...extra }),
  num: (description, extra = {}) => ({ type: "number", description, ...extra }),
  bool: (description) => ({ type: "boolean", description }),
  arr: (description, items) => ({ type: "array", description, items }),
  obj: (properties, required = []) => ({
    type: "object",
    properties,
    required,
    additionalProperties: false,
  }),
  enum: (description, values) => ({ type: "string", enum: values, description }),
}

function numberOption(value, fallback) {
  const number = Number(value)
  return Number.isFinite(number) ? number : fallback
}

function boolOption(value, fallback) {
  if (typeof value === "boolean") return value
  if (value === "1" || value === "true") return true
  if (value === "0" || value === "false") return false
  return fallback
}

export function defaultRoot() {
  const base = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share")
  return path.join(base, "opencode", "rooms")
}

export function readOptions(optionsInput = {}, projectDirectory = process.cwd()) {
  const options = optionsInput ?? {}
  const env = process.env
  const rawRoot = options.root ?? env.OPENCODE_ROOMS_DIR ?? defaultRoot()
  const root = path.isAbsolute(String(rawRoot))
    ? path.resolve(String(rawRoot))
    : path.resolve(projectDirectory, String(rawRoot))
  return {
    root,
    limits: {
      maxRooms: numberOption(options.maxRooms ?? env.OPENCODE_ROOMS_MAX_ROOMS, 24),
      maxMembers: numberOption(options.maxMembers ?? env.OPENCODE_ROOMS_MAX_MEMBERS, 8),
      maxMessages: numberOption(options.maxMessages ?? env.OPENCODE_ROOMS_MAX_MESSAGES, 1000),
      maxMessageBytes: numberOption(options.maxMessageBytes ?? env.OPENCODE_ROOMS_MAX_MESSAGE_BYTES, 8192),
      maxTasks: numberOption(options.maxTasks ?? env.OPENCODE_ROOMS_MAX_TASKS, 200),
      maxTaskBytes: numberOption(options.maxTaskBytes ?? env.OPENCODE_ROOMS_MAX_TASK_BYTES, 16 * 1024),
      maxPromptBytes: numberOption(
        options.maxPromptBytes ?? env.OPENCODE_ROOMS_MAX_PROMPT_BYTES,
        16 * 1024,
      ),
      closedRoomTtlMs:
        numberOption(options.closedRoomTtlDays ?? env.OPENCODE_ROOMS_CLOSED_TTL_DAYS, 7) * DAY,
      idleRoomTtlMs: numberOption(options.idleRoomTtlDays ?? env.OPENCODE_ROOMS_IDLE_TTL_DAYS, 7) * DAY,
      archiveTtlMs:
        numberOption(options.archiveTtlDays ?? env.OPENCODE_ROOMS_ARCHIVE_TTL_DAYS, 30) * DAY,
      maxArchived: numberOption(options.maxArchived ?? env.OPENCODE_ROOMS_MAX_ARCHIVED, 100),
      archiveMaxBytes: numberOption(
        options.archiveMaxBytes ?? env.OPENCODE_ROOMS_ARCHIVE_MAX_BYTES,
        128 * 1024 * 1024,
      ),
      roomMaxBytes: numberOption(
        options.roomMaxBytes ?? env.OPENCODE_ROOMS_ROOM_MAX_BYTES,
        64 * 1024 * 1024,
      ),
      maxBytes: numberOption(options.maxBytes ?? env.OPENCODE_ROOMS_MAX_BYTES, 512 * 1024 * 1024),
      freeFloorBytes: numberOption(
        options.freeFloorBytes ?? env.OPENCODE_ROOMS_FREE_FLOOR_BYTES,
        1024 * 1024 * 1024,
      ),
      softRatio: numberOption(options.softRatio, 0.8),
    },
    autoGc: boolOption(options.autoGc ?? env.OPENCODE_ROOMS_AUTO_GC, true),
    web: boolOption(options.web ?? env.OPENCODE_ROOMS_WEB, true),
    webHost: String(options.webHost ?? env.OPENCODE_ROOMS_WEB_HOST ?? "127.0.0.1"),
    webPort: numberOption(options.webPort ?? env.OPENCODE_ROOMS_WEB_PORT, 43125),
    webToken: String(options.webToken ?? env.OPENCODE_ROOMS_WEB_TOKEN ?? ""),
    gcIntervalMs: Math.max(
      10_000,
      numberOption(options.gcIntervalMs ?? env.OPENCODE_ROOMS_GC_INTERVAL_MS, DEFAULT_GC_INTERVAL_MS),
    ),
  }
}

export async function createRoomsRuntime({
  ctx,
  projectDirectory,
  options = {},
  statfs,
  measure,
  logger,
  getWebUrl = () => "",
}) {
  const project = path.resolve(projectDirectory || ctx?.location?.directory || process.cwd())
  const config = readOptions(options, project)
  const store = new RoomStore({
    root: config.root,
    limits: config.limits,
    statfs,
    measure,
  })
  await store.init()
  const log =
    logger ??
    (async (level, message, extra) => {
      try {
        if (typeof ctx?.app?.log === "function") {
          await ctx.app.log({ service: "opencode-rooms", level, message, extra })
        }
      } catch {
        // Logging must never take the agent down.
      }
    })
  let models = []
  try {
    const result = await ctx.model?.list?.()
    models = (result?.data ?? result ?? [])
      .filter((model) => model?.providerID && model?.id)
      .map((model) => ({
        providerID: String(model.providerID),
        id: String(model.id),
        name: model.name ?? model.id,
      }))
  } catch {
    // Model catalog is optional for routing; an explicit model still works.
  }
  const service = new RoomService({
    store,
    session: ctx.session,
    worktree: ctx.worktree,
    projectID: ctx.location?.project?.id ?? null,
    models,
    projectDirectory: project,
    logger: log,
  })

  await store.gc("startup").catch((error) => log("warn", `startup gc failed: ${String(error)}`))

  const toolDefinitions = buildTools({ store, service, ctx, project, getWebUrl })
  return { store, service, tools: toolDefinitions, config }
}

function buildTools({ store, service, ctx, project, getWebUrl }) {
  const roomArg = S.str("Room id (room_...) or unique room name")
  const memberNameArg = S.str("Member name unique inside the room", { minLength: 1, maxLength: 40 })

  return [
    {
      name: "room_create",
      description:
        "Create a disk-bounded room where several OpenCode agent sessions work together. The caller becomes lead. " +
        "Room state is capped and auto-GC'd; active rooms are never deleted.",
      input: S.obj(
        {
          name: S.str("Human-readable room name", { minLength: 1, maxLength: 80 }),
          purpose: S.str("What the room is for (short)"),
          directory: S.str("Working directory; defaults to this project"),
          max_members: S.int("Member cap; default 8", { minimum: 1, maximum: 32 }),
          max_messages: S.int("Per-room message cap", { minimum: 10, maximum: 100000 }),
          max_tasks: S.int("Per-room task cap", { minimum: 10, maximum: 10000 }),
          require_plan: S.bool("Require an operator-approved plan before spawning workers"),
          budget_cost_usd: S.num("Room cost cap in USD; 0 = unlimited", { minimum: 0 }),
          budget_tokens: S.int("Room token cap; 0 = unlimited", { minimum: 0 }),
          member_budget_cost_usd: S.num("Default per-member cost cap in USD; 0 = unlimited", { minimum: 0 }),
          member_budget_tokens: S.int("Default per-member token cap; 0 = unlimited", { minimum: 0 }),
          cheap_model: S.str("provider/model for cheap tier"),
          balanced_model: S.str("provider/model for balanced tier"),
          strong_model: S.str("provider/model for strong tier"),
          model_fallbacks: S.arr("Fallback provider/model ids", S.str("provider/model")),
          budget_route_at: S.num("Use cheap tier at this fraction of budget (0..1)", { minimum: 0, maximum: 1 }),
        },
        ["name"],
      ),
      execute: async (args, context) => {
        const room = await service.createRoom({
          name: args.name,
          directory: args.directory,
          purpose: args.purpose,
          sessionID: context.sessionID,
          requirePlan: Boolean(args.require_plan),
          limits: {
            maxMembers: args.max_members,
            maxMessages: args.max_messages,
            maxTasks: args.max_tasks,
            budgetCostUsd: args.budget_cost_usd,
            budgetTokens: args.budget_tokens,
            memberBudgetCostUsd: args.member_budget_cost_usd,
            memberBudgetTokens: args.member_budget_tokens,
            budgetRouteAt: args.budget_route_at,
          },
          modelTiers: {
            cheap: args.cheap_model,
            balanced: args.balanced_model,
            strong: args.strong_model,
          },
          modelFallbacks: args.model_fallbacks,
        })
        return {
          title: `room ${room.name}`,
          content: [
            `Created room ${room.id} "${room.name}" (lead: ${context.sessionID.slice(-8)}).`,
            `directory: ${room.directory}`,
            `state root: ${store.root} (cap ${formatBytes(store.disk.maxBytes)}, free floor ${formatBytes(store.disk.freeFloorBytes)})`,
            `plan: ${room.planRequired ? "required — submit with room_plan, then approve in the web console" : "not required"}`,
            "",
            "Next: room_spawn(...) to create workers, room_task_add(...) to plan, then room_send(...) to coordinate.",
          ].join("\n"),
        }
      },
    },
    {
      name: "room_list",
      description: "List rooms in this project with members, task/message counts and disk pressure.",
      input: S.obj({ include_closed: S.bool("Include closed rooms (default true)") }),
      execute: async (args) => {
        const rooms = await store.listRooms({
          includeClosed: args.include_closed !== false,
          project,
        })
        const disk = await store.disk.snapshot({ fresh: true })
        const archived = await store.listArchivedRooms({ project })
        const lines = rooms.map((room) => {
          const members = room.members
            .filter((member) => !member.leftAt)
            .map((member) => member.name)
            .join(",")
          return `${store.formatRoom(room, { includeMembers: false })}  members=${members || "-"}  messages=${room.counts?.messages ?? 0}  tasks=${room.tasks?.length ?? 0}`
        })
        return {
          title: `${rooms.length} room(s)`,
          content: [
            ...(lines.length ? lines : ["(no rooms)"]),
            "",
            `archived=${archived.length}`,
            `store ${formatBytes(disk.usedBytes)}/${formatBytes(disk.maxBytes)}  disk free ${formatBytes(disk.freeBytes)} (floor ${formatBytes(disk.floorBytes)})  pressure=${disk.pressure}`,
          ].join("\n"),
        }
      },
    },
    {
      name: "room_join",
      description:
        "Join the current session to a room as a member. Use before room_send/tasks if you are not the lead.",
      input: S.obj(
        {
          room: roomArg,
          name: memberNameArg,
          role: S.str("Role, e.g. coder/reviewer/tester; default worker", { maxLength: 40 }),
          agent: S.str("OpenCode agent id for this member, e.g. build/plan/explore"),
          model: S.str("provider/model override"),
          prompt: S.str("Persistent job instructions for this member", { maxLength: 16384 }),
          read_only: S.bool("Mark read-only (metadata; pair with a read-only agent)"),
          budget_cost_usd: S.num("Per-member cost cap in USD; 0 = room default", { minimum: 0 }),
          budget_tokens: S.int("Per-member token cap; 0 = room default", { minimum: 0 }),
        },
        ["room"],
      ),
      execute: async (args, context) => {
        const result = await service.joinRoom({
          roomRef: args.room,
          sessionID: context.sessionID,
          name: args.name,
          role: args.role,
          agent: args.agent,
          model: args.model,
          prompt: args.prompt,
          readOnly: Boolean(args.read_only),
          budgetCostUsd: args.budget_cost_usd,
          budgetTokens: args.budget_tokens,
        })
        return {
          title: `joined ${result.room.name}`,
          content: `Joined ${result.room.id} as ${result.member.name} (${result.member.role}).${result.existing ? " Updated existing membership." : ""}`,
        }
      },
    },
    {
      name: "room_spawn",
      description:
        "Spawn a configurable worker bot inside a room: custom name, role, model, agent and persistent job prompt. " +
        "Non-blocking; task is optional. Only the room lead can spawn.",
      input: S.obj(
        {
          room: roomArg,
          name: memberNameArg,
          task: S.str("Optional first assignment; defaults to waiting for the board", { minLength: 1 }),
          prompt: S.str(
            "Persistent job instructions for this bot (role, rules, output style). Re-injected with every room message.",
            { maxLength: 16384 },
          ),
          role: S.str("Role, default worker", { maxLength: 40 }),
          agent: S.str("OpenCode agent id"),
          model: S.str("provider/model, e.g. anthropic/claude-sonnet-5-5"),
          directory: S.str("Working directory; defaults to room directory"),
          worktree: S.bool("Create an isolated git worktree for this member (opt-in)"),
          read_only: S.bool("Mark read-only (pair with a read-only agent)"),
          budget_cost_usd: S.num("Per-member cost cap in USD; 0 = room default", { minimum: 0 }),
          budget_tokens: S.int("Per-member token cap; 0 = room default", { minimum: 0 }),
          model_tier: S.enum("Route this member to a tier", ["cheap", "balanced", "strong"]),
        },
        ["room", "name"],
      ),
      execute: async (args, context) => {
        const result = await service.spawnMember({
          roomRef: args.room,
          sessionID: context.sessionID,
          name: args.name,
          role: args.role,
          agent: args.agent,
          model: args.model,
          prompt: args.prompt,
          directory: args.directory,
          task: args.task,
          readOnly: Boolean(args.read_only),
          worktree: Boolean(args.worktree),
          budgetCostUsd: args.budget_cost_usd,
          budgetTokens: args.budget_tokens,
          modelTier: args.model_tier,
        })
        return {
          title: `spawned ${result.member.name}`,
          content: [
            `Spawned ${result.member.name} (${result.member.role}) in ${result.room.id}.`,
            `session: ${result.sessionID}`,
            `model: ${result.member.model || "inherited"}`,
            `agent: ${result.member.agent || "inherited"}`,
            `worktree: ${result.worktree?.directory || "shared room directory"}`,
            `job prompt: ${result.member.prompt ? `${result.member.prompt.length} chars` : "none"}`,
            "It is working asynchronously; message it with room_send, inspect with room_status.",
          ].join("\n"),
        }
      },
    },
    {
      name: "room_bot_update",
      description:
        "Reconfigure an existing bot in a room: name, role, model, agent, read-only flag and persistent job prompt. " +
        "Model/agent take effect for the next turn; prompt is re-injected with every room message.",
      input: S.obj(
        {
          room: roomArg,
          name: S.str("Current member name", { minLength: 1, maxLength: 40 }),
          new_name: S.str("New member name", { minLength: 1, maxLength: 40 }),
          prompt: S.str("New persistent job instructions; empty string clears it", { maxLength: 16384 }),
          model: S.str("New provider/model; empty string clears the override"),
          agent: S.str("New OpenCode agent id; empty string clears the override"),
          role: S.str("New role", { maxLength: 40 }),
          read_only: S.bool("New read-only metadata flag"),
          budget_cost_usd: S.num("New per-member cost cap in USD", { minimum: 0 }),
          budget_tokens: S.int("New per-member token cap", { minimum: 0 }),
          clear_budget: S.bool("Clear the per-member budget override"),
          model_tier: S.enum("Route to a tier", ["cheap", "balanced", "strong"]),
        },
        ["room", "name"],
      ),
      execute: async (args, context) => {
        const result = await service.updateMember({
          roomRef: args.room,
          sessionID: context.sessionID,
          name: args.name,
          newName: args.new_name,
          prompt: args.prompt,
          model: args.model,
          agent: args.agent,
          role: args.role,
          readOnly: args.read_only,
          budgetCostUsd: args.budget_cost_usd,
          budgetTokens: args.budget_tokens,
          clearBudget: Boolean(args.clear_budget),
          modelTier: args.model_tier,
        })
        return {
          title: `updated ${result.member.name}`,
          content: [
            `Updated ${result.member.name} in ${result.room.id}.`,
            `role: ${result.member.role}`,
            `model: ${result.member.model || "inherited"}`,
            `agent: ${result.member.agent || "inherited"}`,
            `job prompt: ${result.member.prompt ? `${result.member.prompt.length} chars` : "none"}`,
            ...(args.new_name ? [`renamed to: ${result.member.name}`] : []),
          ].join("\n"),
        }
      },
    },
    {
      name: "room_plan",
      description:
        "Submit or replace the room plan as lead. If the room was created with require_plan, workers cannot be spawned until the operator approves it.",
      input: S.obj(
        {
          room: roomArg,
          text: S.str("Roster, task DAG, acceptance criteria and risks", { minLength: 1, maxLength: 16384 }),
        },
        ["room", "text"],
      ),
      execute: async (args, context) => {
        const plan = await service.submitPlan({
          roomRef: args.room,
          sessionID: context.sessionID,
          text: args.text,
        })
        return {
          title: "room plan submitted",
          content: `Plan status=${plan.status}. Approve it in the web console (or with room_plan_decide) before spawning workers.`,
        }
      },
    },
    {
      name: "room_plan_decide",
      description:
        "Approve or reject the submitted room plan. The lead can use this; the web console is the human approval path.",
      input: S.obj(
        {
          room: roomArg,
          decision: S.enum("Plan decision", ["approved", "rejected"]),
          feedback: S.str("Why it was rejected or what changed", { maxLength: 2000 }),
        },
        ["room", "decision"],
      ),
      execute: async (args, context) => {
        const plan = await service.decidePlan({
          roomRef: args.room,
          sessionID: context.sessionID,
          decision: args.decision,
          feedback: args.feedback,
        })
        return {
          title: `plan ${plan.status}`,
          content: `Plan is ${plan.status} by ${plan.decidedBy}.${plan.feedback ? `\nfeedback: ${plan.feedback}` : ""}`,
        }
      },
    },
    {
      name: "room_send",
      description:
        "Send a non-blocking message to the lead, a member, the whole room (`*`), or `room`. Stored first, then queued to the target session.",
      input: S.obj(
        {
          room: roomArg,
          text: S.str("Message body; under 8 KiB", { minLength: 1, maxLength: 8192 }),
          to: S.str("lead | member name | * | room; default lead (or * for the lead)"),
          kind: S.str("chat | result | blocker | system; default chat", { maxLength: 32 }),
          task_id: S.str("Optional task id for provenance"),
          attempt_id: S.str("Optional attempt id for provenance"),
        },
        ["room", "text"],
      ),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const sender = await service.memberFor(room, context.sessionID)
        const message = await store.sendMessage(room.id, {
          fromSessionID: context.sessionID,
          to: args.to ?? (sender.role === "lead" ? "*" : "lead"),
          text: args.text,
          kind: args.kind,
          taskId: args.task_id,
          attemptId: args.attempt_id,
        })
        const delivery = await service.deliverRoom(room.id)
        return {
          title: `message ${message.id}`,
          content: `Stored ${message.id} from ${message.from} to ${message.to}; delivered=${delivery.delivered}, queued=${delivery.queued}.`,
        }
      },
    },
    {
      name: "room_inbox",
      description:
        "Read and acknowledge unread messages for this session. Push delivery is preferred; use this as a fallback.",
      input: S.obj({ room: roomArg }, ["room"]),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const member = await service.memberFor(room, context.sessionID)
        const messages = await service.unreadFor(room, member)
        if (!messages.length) return { title: "inbox empty", content: "No unread messages." }
        await store.markRead(room.id, messages.map((message) => message.id))
        return {
          title: `${messages.length} message(s)`,
          content: messages
            .map(
              (message) =>
                `[${message.at}] ${message.from}${message.taskId ? ` task=${message.taskId}` : ""}:\n${truncate(message.text, 4000)}`,
            )
            .join("\n\n---\n\n"),
        }
      },
    },
    {
      name: "room_task_add",
      description:
        "Add a task to the room board. Dependencies must be completed before a task can be claimed.",
      input: S.obj(
        {
          room: roomArg,
          title: S.str("Task title", { minLength: 1, maxLength: 200 }),
          description: S.str("Task details", { maxLength: 16384 }),
          assignee: S.str("Optional member name", { maxLength: 40 }),
          depends_on: S.arr("Task ids that must be completed first", S.str("Task id")),
          priority: S.enum("Priority", ["high", "medium", "low"]),
        },
        ["room", "title"],
      ),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const member = await service.memberFor(room, context.sessionID)
        const task = await store.addTask(room.id, {
          title: args.title,
          description: args.description,
          assignee: args.assignee,
          dependsOn: args.depends_on,
          priority: args.priority,
          createdBy: member.name,
        })
        return {
          title: `task ${task.id}`,
          content: `Added ${task.id}: ${task.title} (status=${task.status}, priority=${task.priority})`,
        }
      },
    },
    {
      name: "room_task_claim",
      description:
        "Atomically claim a pending task for this member. Checks dependencies, prevents double-claims, and allows only one in-progress task per member.",
      input: S.obj({ room: roomArg, task_id: S.str("Task id", { minLength: 1 }) }, ["room", "task_id"]),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const member = await service.memberFor(room, context.sessionID)
        const task = await store.claimTask(room.id, { taskId: args.task_id, memberName: member.name })
        return {
          title: `claimed ${task.id}`,
          content: [
            `Claimed ${task.id}: ${task.title}`,
            `attempt=${task.attempt} attempt_id=${task.attemptId}`,
            "Pass attempt_id to every room_task_update; stale updates are rejected.",
          ].join("\n"),
        }
      },
    },
    {
      name: "room_task_update",
      description:
        "Update a task you own. Requires the current attempt_id; a reassigned task rejects stale updates. " +
        "A completed task must carry a result or evidence. Status: in_progress | completed | failed | cancelled.",
      input: S.obj(
        {
          room: roomArg,
          task_id: S.str("Task id", { minLength: 1 }),
          attempt_id: S.str("Current attempt id", { minLength: 1 }),
          status: S.enum("Status", ["in_progress", "completed", "failed", "cancelled"]),
          result: S.str("Result", { maxLength: 16384 }),
          evidence: S.str("Commands/tests/files that prove the result", { maxLength: 16384 }),
        },
        ["room", "task_id", "attempt_id", "status"],
      ),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const member = await service.memberFor(room, context.sessionID)
        const current = room.tasks.find((task) => task.id === args.task_id)
        if (!current) throw new Error(`task not found: ${args.task_id}`)
        if (current.assignee !== member.name && member.role !== "lead") {
          throw new Error(`task ${args.task_id} is assigned to ${current.assignee ?? "nobody"}`)
        }
        const task = await store.updateTask(room.id, {
          taskId: args.task_id,
          attemptId: args.attempt_id,
          status: args.status,
          result: args.result,
          evidence: args.evidence,
        })
        return {
          title: `task ${task.id} ${task.status}`,
          content: `Task ${task.id} is ${task.status}.${task.result ? `\nresult: ${truncate(task.result, 1000)}` : ""}`,
        }
      },
    },
    {
      name: "room_tasks",
      description:
        "List the room task board. Shows dependencies, assignee and attempt ids needed for updates.",
      input: S.obj({
        room: roomArg,
        status: S.enum("Filter", ["pending", "in_progress", "completed", "failed", "cancelled"]),
      }, ["room"]),
      execute: async (args) => {
        const room = await service.projectRoom(args.room)
        const tasks = await store.listTasks(room.id, { status: args.status })
        if (!tasks.length) return { title: "no tasks", content: "Task board is empty." }
        return {
          title: `${tasks.length} task(s)`,
          content: tasks
            .map((task) => {
              const deps = task.dependsOn?.length ? ` deps=${task.dependsOn.join(",")}` : ""
              const attempt = task.attemptId ? ` attempt=${task.attemptId}` : ""
              return `${task.id} [${task.status}] ${task.title} assignee=${task.assignee ?? "-"}${deps}${attempt}`
            })
            .join("\n"),
        }
      },
    },
    {
      name: "room_status",
      description:
        "Show room members, live session status, tasks, messages, state size and disk pressure.",
      input: S.obj({ room: roomArg }, ["room"]),
      execute: async (args) => {
        const status = await service.roomStatus(args.room)
        return {
          title: `room ${status.room.name}`,
          content: service.formatStatus(status),
        }
      },
    },
    {
      name: "room_heartbeat",
      description:
        "Mark this member alive and record a short activity note. Use during long tasks; room_status and the web console show stale members.",
      input: S.obj(
        {
          room: roomArg,
          activity: S.str("What you are doing now (max 200 chars)", { maxLength: 200 }),
        },
        ["room"],
      ),
      execute: async (args, context) => {
        const member = await service.heartbeat({
          roomRef: args.room,
          sessionID: context.sessionID,
          activity: args.activity,
        })
        return {
          title: `heartbeat ${member.name}`,
          content: `Heartbeat ${member.name} at ${member.lastSeenAt}.${member.activity ? `\nactivity: ${member.activity}` : ""}`,
        }
      },
    },
    {
      name: "room_web",
      description:
        "Return the local browser URL for the web room console. Useful in OpenCode web/TUI, where the Desktop GUI button is unavailable.",
      input: S.obj({ ensure_room: S.bool("Create/reuse a room for this chat session (default true)") }),
      execute: async (args, context) => {
        const url = getWebUrl()
        let room = null
        if (url && args.ensure_room !== false) {
          const autoName = `chat-${context.sessionID.slice(-6)}`
          room = (await store.listRooms({ includeClosed: true, project })).find(
            (candidate) => candidate.name === autoName && candidate.leadSessionID === context.sessionID,
          )
          if (!room) {
            room = await service
              .createRoom({
                name: autoName,
                purpose: "Current chat session context",
                sessionID: context.sessionID,
              })
              .catch(() => null)
          } else if (room.status !== "active") {
            room = await store.reopenRoom(room.id).catch(() => room)
          }
        }
        return {
          title: "Rooms web console",
          content: url
            ? `${url}${room ? `\ncurrent room: ${room.id} (${room.name})` : ""}\nOpen this URL in a browser on the OpenCode host (or through your tunnel). Localhost-only by default.`
            : "The web console is disabled (set options.web = true).",
        }
      },
    },
    {
      name: "room_mcp",
      description:
        "Return the MCP and IM bridge endpoints for this room server, including the auth token. MCP uses JSON-RPC over POST /mcp; IM uses POST /api/im.",
      input: S.obj({}, []),
      execute: async () => {
        const webUrl = getWebUrl()
        if (!webUrl) throw new Error("room web server is disabled")
        const parsed = new URL(webUrl)
        return {
          title: "room bridges",
          content: [
            `MCP: ${parsed.origin}/mcp${parsed.search}`,
            `IM:  ${parsed.origin}/api/im${parsed.search}`,
          ].join("\n"),
        }
      },
    },
    {
      name: "room_archive",
      description:
        "Move a closed room to cold archive immediately. Only the room lead can archive it; restore with room_archive_restore.",
      input: S.obj({ room: roomArg }, ["room"]),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const member = await service.memberFor(room, context.sessionID)
        if (member.role !== "lead") throw new Error("only the room lead can archive the room")
        const archived = await store.archiveRoom(room.id)
        return {
          title: `archived ${archived.name}`,
          content: `Archived ${archived.id} at ${archived.archivedAt}. List with room_archive_list; restore with room_archive_restore.`,
        }
      },
    },
    {
      name: "room_archive_list",
      description:
        "List cold archived rooms in this project. Archived rooms are closed rooms kept for audit and can be restored.",
      input: S.obj({}),
      execute: async () => {
        const archived = await store.listArchivedRooms({ project })
        const usage = await store.archiveUsage()
        const lines = archived.map((room) => {
          const members = room.members
            .filter((member) => !member.leftAt)
            .map((member) => member.name)
            .join(",")
          return `${room.id}  ${room.name}  archived=${room.archivedAt ?? "?"}  members=${members || "-"}  messages=${room.counts?.messages ?? 0}  tasks=${room.tasks?.length ?? 0}`
        })
        return {
          title: `${archived.length} archived room(s)`,
          content: [
            ...(lines.length ? lines : ["(no archived rooms)"]),
            "",
            `archive state ${formatBytes(usage.bytes)}  cap ${formatBytes(store.limits.archiveMaxBytes)}  maxRooms ${store.limits.maxArchived}`,
          ].join("\n"),
        }
      },
    },
    {
      name: "room_archive_restore",
      description:
        "Restore an archived room to the closed state. Call room_reopen afterwards to make it active.",
      input: S.obj({ room: roomArg }, ["room"]),
      execute: async (args) => {
        const archived = await store.getArchivedRoom(args.room, { project })
        if (!archived) throw new Error(`archived room not found: ${args.room}`)
        const room = await store.restoreArchivedRoom(archived.id)
        return {
          title: `restored ${room.name}`,
          content: `Restored ${room.id} as ${room.status}. Use room_reopen to make it active again.`,
        }
      },
    },
    {
      name: "room_worktree_list",
      description: "List worktrees attached to room members. Lead-reviewed merge preview uses these branches.",
      input: S.obj({ room: roomArg }, ["room"]),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        await service.memberFor(room, context.sessionID)
        const entries = service.worktreesFor(room)
        const lines = entries.map(
          (entry) =>
            `${entry.name}(${entry.role}) branch=${entry.worktree.branch || "?"} dir=${entry.worktree.directory}`,
        )
        return { title: `${entries.length} worktree(s)`, content: lines.length ? lines.join("\n") : "(none)" }
      },
    },
    {
      name: "room_worktree_remove",
      description: "Remove a member worktree and clear its stored path. Only the room lead can do this.",
      input: S.obj(
        { room: roomArg, member: S.str("Member name", { minLength: 1, maxLength: 40 }), force: S.bool("Force removal") },
        ["room", "member"],
      ),
      execute: async (args, context) => {
        const result = await service.removeRoomWorktree({
          roomRef: args.room,
          sessionID: context.sessionID,
          memberName: args.member,
          force: Boolean(args.force),
        })
        return {
          title: result.removed ? `removed ${result.member} worktree` : `could not remove ${result.member} worktree`,
          content: result.removed ? `Removed ${result.worktree.directory}.` : `Kept ${result.worktree.directory}; remove it manually.`,
        }
      },
    },
    {
      name: "room_merge_preview",
      description:
        "Lead-only preview of a member worktree against its base commit. Records a review token; it never auto-merges.",
      input: S.obj({ room: roomArg, member: S.str("Member name", { minLength: 1, maxLength: 40 }) }, ["room", "member"]),
      execute: async (args, context) => {
        const preview = await service.mergePreview({
          roomRef: args.room,
          sessionID: context.sessionID,
          memberName: args.member,
        })
        return {
          title: `merge preview ${preview.id}`,
          content: [
            `preview=${preview.id} member=${preview.member} branch=${preview.branch}`,
            `hash=${preview.hash}`,
            `files=${preview.files.length}`,
            preview.stat || "(no diff)",
            "",
            "Approve with room_merge_decide; this tool does not execute git merge.",
          ].join("\n"),
        }
      },
    },
    {
      name: "room_merge_decide",
      description: "Lead or operator approves/rejects a recorded merge preview. This is a review gate, not an auto-merge.",
      input: S.obj(
        {
          room: roomArg,
          preview_id: S.str("Preview id", { minLength: 1 }),
          decision: S.enum("Decision", ["approved", "rejected"]),
          feedback: S.str("Review notes", { maxLength: 2000 }),
        },
        ["room", "preview_id", "decision"],
      ),
      execute: async (args, context) => {
        const preview = await service.decideMergePreview({
          roomRef: args.room,
          sessionID: context.sessionID,
          previewId: args.preview_id,
          decision: args.decision,
          feedback: args.feedback,
        })
        return {
          title: `merge ${preview.status}`,
          content: `Merge preview ${preview.id} is ${preview.status}.${preview.feedback ? `\nfeedback: ${preview.feedback}` : ""}`,
        }
      },
    },
    {
      name: "room_merge",
      description:
        "Execute an approved, still-fresh merge preview: commit worktree changes, merge with --no-ff, abort on conflict, and record the merge commit.",
      input: S.obj(
        {
          room: roomArg,
          preview_id: S.str("Approved preview id", { minLength: 1 }),
          remove_worktree: S.bool("Remove the member worktree after a successful merge"),
        },
        ["room", "preview_id"],
      ),
      execute: async (args, context) => {
        const result = await service.executeMerge({
          roomRef: args.room,
          sessionID: context.sessionID,
          previewId: args.preview_id,
          removeWorktree: Boolean(args.remove_worktree),
        })
        return {
          title: `merged ${result.preview.id}`,
          content: `Merged ${result.preview.member} at commit ${result.commit}. Preview is ${result.preview.status}.`,
        }
      },
    },
    {
      name: "room_transcript_list",
      description: "List SQLite transcript pointers created when old room messages were compacted.",
      input: S.obj({ room: roomArg, limit: S.int("Max pointers", { minimum: 1, maximum: 100 }) }, ["room"]),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        await service.memberFor(room, context.sessionID)
        const pointers = await store.listTranscripts(room.id, { limit: args.limit ?? 20 })
        const lines = pointers.map(
          (pointer) =>
            `${pointer.id} messages=${pointer.messageCount}/${pointer.droppedCount ?? pointer.messageCount} bytes=${pointer.bytes} path=${pointer.path}`,
        )
        return { title: `${pointers.length} transcript(s)`, content: lines.length ? lines.join("\n") : "(none)" }
      },
    },
    {
      name: "room_memory_add",
      description:
        "Add durable room or project memory. Room memory is injected with room messages and survives message compaction; project memory survives room GC.",
      input: S.obj(
        {
          room: roomArg,
          scope: S.enum("Memory scope", ["room", "project"]),
          text: S.str("Durable fact, decision, preference or lesson", { minLength: 1, maxLength: 2048 }),
          tags: S.arr("Tags", S.str("Tag")),
          kind: S.str("note | decision | fact | preference | lesson", { maxLength: 32 }),
        },
        ["room", "text"],
      ),
      execute: async (args, context) => {
        const entry = await service.addMemory({
          roomRef: args.room,
          sessionID: context.sessionID,
          scope: args.scope ?? "room",
          text: args.text,
          tags: args.tags,
          kind: args.kind ?? "note",
        })
        return {
          title: `memory ${entry.id}`,
          content: `Stored ${entry.scope} memory ${entry.id} [${entry.kind}]${entry.tags.length ? ` tags=${entry.tags.join(",")}` : ""}.`,
        }
      },
    },
    {
      name: "room_memory_search",
      description: "Search durable room or project memory. Use an empty query for recent entries.",
      input: S.obj(
        {
          room: roomArg,
          scope: S.enum("Memory scope", ["room", "project"]),
          query: S.str("Substring/token query"),
          limit: S.int("Max entries", { minimum: 1, maximum: 100 }),
        },
        ["room"],
      ),
      execute: async (args, context) => {
        const entries = await service.listMemory({
          roomRef: args.room,
          sessionID: context.sessionID,
          scope: args.scope ?? "room",
          query: args.query,
          limit: args.limit ?? 10,
        })
        const lines = entries.map(
          (entry) =>
            `${entry.id} [${entry.scope}/${entry.kind}]${entry.tags.length ? ` tags=${entry.tags.join(",")}` : ""} ${truncate(entry.text, 1000)}`,
        )
        return { title: `${entries.length} memory entr${entries.length === 1 ? "y" : "ies"}`, content: lines.length ? lines.join("\n") : "(no matching memory)" }
      },
    },
    {
      name: "room_memory_forget",
      description: "Delete a room or project memory entry by id.",
      input: S.obj(
        {
          room: roomArg,
          scope: S.enum("Memory scope", ["room", "project"]),
          id: S.str("Memory entry id", { minLength: 1 }),
        },
        ["room", "id"],
      ),
      execute: async (args, context) => {
        const removed = await service.forgetMemory({
          roomRef: args.room,
          sessionID: context.sessionID,
          scope: args.scope ?? "room",
          id: args.id,
        })
        return { title: removed ? "memory removed" : "memory not found", content: removed ? `Removed ${args.id}.` : `No entry ${args.id}.` }
      },
    },
    {
      name: "room_gc",
      description:
        "Run disk garbage collection now: trim messages/tasks, close idle rooms, delete expired closed rooms. Never deletes an active room. Writes are blocked when the disk free floor is breached.",
      input: S.obj({ aggressive: S.bool("Trim harder and delete closed rooms before TTL") }, []),
      execute: async (args) => {
        const summary = await store.gc("manual", { aggressive: Boolean(args.aggressive) })
        return {
          title: "room GC",
          content: [
            `reason=${summary.reason} aggressive=${summary.aggressive} lowDisk=${summary.lowDisk}`,
            `store: ${formatBytes(summary.before.usedBytes)} -> ${formatBytes(summary.after.usedBytes)} (cap ${formatBytes(summary.after.maxBytes)})`,
            `disk free: ${formatBytes(summary.before.freeBytes)} -> ${formatBytes(summary.after.freeBytes)} (floor ${formatBytes(summary.after.floorBytes)})`,
            `removedRooms=${summary.removedRooms} closedRooms=${summary.closedRooms} truncatedMessages=${summary.truncatedMessages} prunedTasks=${summary.prunedTasks}`,
            `pressure=${summary.pressure} note=${summary.note}`,
          ].join("\n"),
        }
      },
    },
    {
      name: "room_close",
      description:
        "Close a room. Keeps its state for audit; GC deletes it after TTL. Only the lead can close.",
      input: S.obj(
        {
          room: roomArg,
          abort_members: S.bool("Abort member sessions (default false)"),
        },
        ["room"],
      ),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const member = await service.memberFor(room, context.sessionID)
        if (member.role !== "lead") throw new Error("only the room lead can close the room")
        const closed = await store.closeRoom(room.id)
        if (args.abort_members === true) {
          for (const target of room.members) {
            if (!target.sessionID || target.sessionID === context.sessionID || target.leftAt) continue
            await ctx.session.interrupt({ sessionID: target.sessionID, resume: false }).catch(() => {})
          }
        }
        return {
          title: `closed ${closed.name}`,
          content: `Room ${closed.id} is closed. It stays on disk for audit until GC TTL.`,
        }
      },
    },
    {
      name: "room_reopen",
      description: "Reopen a closed room. Only the lead can reopen.",
      input: S.obj({ room: roomArg }, ["room"]),
      execute: async (args, context) => {
        const room = await service.projectRoom(args.room)
        const member = await service.memberFor(room, context.sessionID)
        if (member.role !== "lead") throw new Error("only the room lead can reopen the room")
        const reopened = await store.reopenRoom(room.id)
        return {
          title: `reopened ${reopened.name}`,
          content: `Room ${reopened.id} is active again.`,
        }
      },
    },
  ]
}

export default Plugin.define({
  id: "opencode-rooms",
  async setup(ctx) {
    const project = ctx?.location?.project?.canonical ?? ctx?.location?.directory ?? process.cwd()
    const webRef = { url: "" }
    const runtime = await createRoomsRuntime({
      ctx,
      projectDirectory: project,
      options: ctx?.options ?? {},
      getWebUrl: () => webRef.url,
    })
    const { store, service, tools } = runtime

    let optionsCache = { at: 0, value: null }
    const getOptions = async () => {
      if (optionsCache.value && Date.now() - optionsCache.at < 30_000) return optionsCache.value
      const [modelResult, agentResult] = await Promise.all([
        ctx.model.list().catch(() => []),
        ctx.agent.list().catch(() => []),
      ])
      const models = (modelResult?.data ?? modelResult ?? [])
        .filter((model) => model?.enabled !== false && model?.capabilities?.tools !== false)
        .map((model) => ({
          value: `${model.providerID}/${model.id}`,
          label: `${model.name || model.id} — ${model.providerID}/${model.id}`,
        }))
        .filter((model) => model.value && !model.value.startsWith("undefined/"))
      const agents = (agentResult?.data ?? agentResult ?? [])
        .filter((agent) => agent?.id && agent.hidden !== true)
        .map((agent) => ({
          value: String(agent.id),
          label: `${agent.name || agent.id}${agent.mode ? ` (${agent.mode})` : ""}`,
        }))
      const unique = (items) => [...new Map(items.map((item) => [item.value, item])).values()]
      const value = { models: unique(models), agents: unique(agents) }
      optionsCache = { at: Date.now(), value }
      return value
    }

    let web
    if (runtime.config.web) {
      try {
        web = await startWebUi({
          store,
          service,
          project,
          host: runtime.config.webHost,
          port: runtime.config.webPort,
          token: runtime.config.webToken || randomBytes(16).toString("hex"),
          getOptions,
          logger: service.logger,
        })
        webRef.url = web.tokenUrl
        await service.logger("info", `room web console listening at ${web.url}`, {
          host: runtime.config.webHost,
          auth: "token",
        })
      } catch (error) {
        await service.logger("warn", `room web console failed: ${String(error)}`)
      }
    }

    await ctx.tool.transform((editor) => {
      for (const definition of tools) editor.add(definition)
    })

    // The Desktop GUI uses this RPC to read and edit bot configuration. The
    // GUI is a trusted local client; updateMember validates the target and
    // the model itself, and still stores the same prompt/model fields as the
    // room_bot_update tool.
    await ctx.rpc
      .register(RoomsRpc, {
        list: async () => {
          const rooms = await store.listRooms({ includeClosed: false, project })
          return {
            rooms: rooms.map((room) => ({
              id: room.id,
              name: room.name,
              status: room.status,
              members: room.members
                .filter((member) => !member.leftAt)
                .map((member) => ({
                  name: member.name,
                  role: member.role,
                  model: member.model ?? "",
                  agent: member.agent ?? "",
                  prompt: member.prompt ?? "",
                  readOnly: Boolean(member.readOnly),
                })),
            })),
          }
        },
        options: async () => getOptions(),
        update: async (input) => {
          const result = await service.updateMember({
            roomRef: input.room,
            name: input.name,
            newName: input.newName || undefined,
            prompt: input.prompt,
            model: input.model,
            agent: input.agent,
            role: input.role,
            readOnly: input.readOnly,
            admin: true,
          })
          return { ok: true, room: result.room.id, member: result.member.name }
        },
      })
      .catch((error) => runtime.service.logger("warn", `room RPC registration failed: ${String(error)}`))

    const controller = new AbortController()
    void (async () => {
      try {
        for await (const event of ctx.event.subscribe({
          types: ["session.idle", "session.step.ended"],
          signal: controller.signal,
        })) {
          const sessionID = event?.data?.sessionID ?? event?.properties?.sessionID
          const props = event?.properties ?? event?.data ?? {}
          if (event?.type === "session.idle" && sessionID) {
            await service.flushForSession(sessionID)
          }
          if (event?.type === "session.step.ended" && sessionID) {
            await service
              .recordUsage(sessionID, {
                cost: props.cost,
                inputTokens: props.tokens?.input,
                outputTokens: props.tokens?.output,
              })
              .catch((error) =>
                runtime.service.logger("warn", `room usage update failed: ${String(error)}`),
              )
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          await runtime.service.logger("warn", `room event loop stopped: ${String(error)}`).catch(() => {})
        }
      }
    })()

    let timer
    if (runtime.config.autoGc) {
      timer = setInterval(() => {
        store
          .gc("periodic")
          .then(async (summary) => {
            if (summary.closedRooms || summary.removedRooms || summary.archivedRooms) {
              await service.cleanupClosedWorktrees().catch((error) =>
                runtime.service.logger("warn", `closed worktree cleanup failed: ${String(error)}`),
              )
            }
            if (summary.removedRooms || summary.truncatedMessages || summary.lowDisk) {
              runtime.service.logger("info", "periodic room GC", {
                removedRooms: summary.removedRooms,
                truncatedMessages: summary.truncatedMessages,
                freeBytes: summary.after.freeBytes,
              })
            }
          })
          .catch((error) =>
            runtime.service.logger("warn", `periodic room GC failed: ${String(error)}`),
          )
      }, runtime.config.gcIntervalMs)
      timer.unref?.()
    }

    return async () => {
      controller.abort()
      if (timer) clearInterval(timer)
      if (web) await web.close().catch(() => {})
      await store.gc("dispose").catch(() => {})
    }
  },
})
