import http from "node:http"
import { URL } from "node:url"

import { page } from "./web-page.js"
import { MEMBER_STALE_MS } from "./util.js"

const MAX_BODY = 32 * 1024

function json(response, status, value) {
  const body = JSON.stringify(value)
  response.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(body),
    "cache-control": "no-store",
  })
  response.end(body)
}

function text(response, status, value) {
  response.writeHead(status, {
    "content-type": "text/plain; charset=utf-8",
    "content-length": Buffer.byteLength(value),
    "cache-control": "no-store",
  })
  response.end(value)
}

async function bodyOf(request) {
  const chunks = []
  let size = 0
  for await (const chunk of request) {
    size += chunk.length
    if (size > MAX_BODY) throw new Error("request body too large")
    chunks.push(chunk)
  }
  const raw = Buffer.concat(chunks).toString("utf8")
  return raw ? JSON.parse(raw) : {}
}

export async function listRoomsForClient(store, project) {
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
          worktree: member.worktree ?? null,
          usage: member.usage ?? null,
        })),
    })),
  }
}

export async function roomDetailForClient(store, project, roomRef, { limit = 250 } = {}) {
  const room = await store.getRoomOrThrow(roomRef, { project })
  const status = await store.status(room.id)
  const messages = await store.readMessages(room.id, { limit })
  const tasks = [...room.tasks].sort((a, b) => {
    const order = { in_progress: 0, pending: 1, failed: 2, completed: 3, cancelled: 4 }
    const byStatus = (order[a.status] ?? 9) - (order[b.status] ?? 9)
    return byStatus || String(b.updatedAt).localeCompare(String(a.updatedAt))
  })
  const working = new Set(
    tasks.filter((task) => task.status === "in_progress").map((task) => task.assignee).filter(Boolean),
  )
  const now = Date.now()
  return {
    room: {
      id: room.id,
      name: room.name,
      status: room.status,
      purpose: room.purpose,
      directory: room.directory,
      project: room.project,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      activityAt: room.activityAt,
      limits: room.limits,
      counts: room.counts,
      planRequired: Boolean(room.planRequired),
      plan: room.plan
        ? {
            status: room.plan.status,
            text: room.plan.text ?? "",
            createdBy: room.plan.createdBy ?? "",
            createdAt: room.plan.createdAt ?? "",
            updatedAt: room.plan.updatedAt ?? "",
            decidedBy: room.plan.decidedBy ?? "",
            decidedAt: room.plan.decidedAt ?? "",
            feedback: room.plan.feedback ?? "",
          }
        : null,
    },
    members: room.members
      .filter((member) => !member.leftAt)
      .map((member) => ({
        name: member.name,
        role: member.role,
        model: member.model ?? "",
        agent: member.agent ?? "",
        prompt: member.prompt ?? "",
        readOnly: Boolean(member.readOnly),
        joinedAt: member.joinedAt,
        lastSeenAt: member.lastSeenAt,
        activity: member.activity ?? "",
        worktree: member.worktree ?? null,
        usage: member.usage ?? null,
        liveStatus: working.has(member.name)
          ? "working"
          : !Number.isFinite(Date.parse(String(member.lastSeenAt ?? "")))
            ? "unknown"
            : now - Date.parse(member.lastSeenAt) > MEMBER_STALE_MS
              ? "stale"
              : "alive",
      })),
    messages,
    tasks,
    memory: room.memory ?? [],
    budget: store.budgetSnapshot(room),
    stats: {
      messages: status.messages,
      tasks: status.tasks,
      usage: status.usage,
      disk: status.disk,
      lastGc: status.lastGc,
    },
  }
}

/**
 * A tiny localhost-only console for OpenCode web/TUI deployments.
 *
 * OpenCode web does not load the Desktop `gui-experimental` bundle, so this
 * gives the same room/bot editor as a normal browser page. It binds to
 * 127.0.0.1 by default and only exposes the room list and the admin update
 * endpoint; it never exposes the room files or arbitrary paths.
 */
export async function startWebUi({
  store,
  service,
  project,
  host = "127.0.0.1",
  port = 0,
  token = "",
  getOptions = async () => ({ models: [], agents: [] }),
  logger = async () => {},
}) {
  const sseClients = new Set()
  const authorized = (url, request) => {
    if (!token) return true
    return request.headers["x-room-token"] === token || url.searchParams.get("token") === token
  }
  const openEvents = async (request, response, url) => {
    const roomRef = url.searchParams.get("room")
    if (!roomRef) throw new Error("room is required")
    const rawLimit = url.searchParams.get("limit")
    const parsedLimit = rawLimit === null ? NaN : Number(rawLimit)
    const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(1000, parsedLimit)) : 250
    response.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    })
    response.write("retry: 3000\n\n")
    let closed = false
    let interval
    let ping
    let lastKey = ""
    const send = (event, value) => {
      if (closed || response.writableEnded) return
      response.write(`event: ${event}\ndata: ${JSON.stringify(value)}\n\n`)
    }
    const stop = () => {
      if (closed) return
      closed = true
      if (interval) clearInterval(interval)
      if (ping) clearInterval(ping)
      sseClients.delete(stop)
      if (!response.writableEnded) response.end()
    }
    sseClients.add(stop)
    response.on("close", stop)
    const tick = async () => {
      if (closed) return
      const room = await store.getRoom(roomRef, { project })
      if (!room) {
        send("error", { error: "room not found" })
        stop()
        return
      }
      const key = [
        room.updatedAt,
        room.activityAt,
        room.counts?.messages,
        room.counts?.tasks,
        room.memory?.length,
      ].join("|")
      if (key === lastKey) return
      const detail = await roomDetailForClient(store, project, room.id, { limit })
      if (closed || response.writableEnded) return
      lastKey = key
      send("room", detail)
    }
    try {
      await tick()
      interval = setInterval(() => {
        tick().catch((error) => send("error", { error: String(error) }))
      }, 1000)
      interval.unref?.()
      ping = setInterval(() => {
        if (!closed && !response.writableEnded) response.write(": ping\n\n")
      }, 15_000)
      ping.unref?.()
    } catch (error) {
      send("error", { error: error instanceof Error ? error.message : String(error) })
      stop()
    }
  }
  const mcpTools = [
    {
      name: "rooms_list",
      description: "List active rooms and members in the project.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false },
    },
    {
      name: "room_status",
      description: "Show room, plan, budget, member and task status.",
      inputSchema: {
        type: "object",
        properties: { room: { type: "string" } },
        required: ["room"],
        additionalProperties: false,
      },
    },
    {
      name: "room_read",
      description: "Read room detail: members, messages, tasks, memory, plan and budget.",
      inputSchema: {
        type: "object",
        properties: { room: { type: "string" }, limit: { type: "integer", minimum: 1, maximum: 1000 } },
        required: ["room"],
        additionalProperties: false,
      },
    },
    {
      name: "room_send",
      description: "Send an operator message into a room.",
      inputSchema: {
        type: "object",
        properties: {
          room: { type: "string" },
          to: { type: "string" },
          text: { type: "string" },
        },
        required: ["room", "text"],
        additionalProperties: false,
      },
    },
    {
      name: "room_memory_search",
      description: "Search room-scoped memory.",
      inputSchema: {
        type: "object",
        properties: {
          room: { type: "string" },
          query: { type: "string" },
          limit: { type: "integer", minimum: 1, maximum: 100 },
        },
        required: ["room"],
        additionalProperties: false,
      },
    },
    {
      name: "room_decide",
      description: "Approve/reject a room plan or merge preview.",
      inputSchema: {
        type: "object",
        properties: {
          room: { type: "string" },
          kind: { type: "string", enum: ["plan", "merge"] },
          decision: { type: "string", enum: ["approved", "rejected"] },
          preview_id: { type: "string" },
          feedback: { type: "string" },
        },
        required: ["room", "kind", "decision"],
        additionalProperties: false,
      },
    },
  ]

  const handleMcp = async (request, response) => {
    const input = await bodyOf(request)
    const id = input?.id ?? null
    const method = input?.method
    const reply = (result) => json(response, 200, { jsonrpc: "2.0", id, result })
    const fail = (code, message) => json(response, 200, { jsonrpc: "2.0", id, error: { code, message } })
    if (method === "initialize") {
      return reply({
        protocolVersion: "2024-11-05",
        capabilities: { tools: {} },
        serverInfo: { name: "opencode-rooms", version: "0.6.10" },
      })
    }
    if (method === "notifications/initialized") {
      response.writeHead(202)
      response.end()
      return
    }
    if (method === "ping") return reply({})
    if (method === "tools/list") return reply({ tools: mcpTools })
    if (method !== "tools/call") return fail(-32601, `method not found: ${String(method)}`)
    const name = input?.params?.name
    const args = input?.params?.arguments ?? {}
    try {
      let value
      if (name === "rooms_list") {
        value = await listRoomsForClient(store, project)
      } else if (name === "room_status") {
        const status = await service.roomStatus(args.room)
        value = service.formatStatus(status)
      } else if (name === "room_read") {
        value = await roomDetailForClient(store, project, args.room, { limit: args.limit ?? 250 })
      } else if (name === "room_send") {
        value = await service.postOperatorMessage({
          roomRef: args.room,
          to: args.to ?? "room",
          text: args.text,
        })
      } else if (name === "room_memory_search") {
        value = await store.listRoomMemory(args.room, {
          query: args.query ?? "",
          limit: args.limit ?? 10,
        })
      } else if (name === "room_decide") {
        if (args.kind === "plan") {
          value = await service.decidePlan({
            roomRef: args.room,
            decision: args.decision,
            feedback: args.feedback ?? "",
            admin: true,
          })
        } else if (args.kind === "merge") {
          value = await service.decideMergePreview({
            roomRef: args.room,
            previewId: args.preview_id,
            decision: args.decision,
            feedback: args.feedback ?? "",
            admin: true,
          })
        } else {
          throw new Error(`unknown decision kind: ${String(args.kind)}`)
        }
      } else {
        throw new Error(`unknown tool: ${String(name)}`)
      }
      return reply({
        content: [{ type: "text", text: typeof value === "string" ? value : JSON.stringify(value, null, 2) }],
      })
    } catch (error) {
      return reply({
        content: [{ type: "text", text: String(error instanceof Error ? error.message : error) }],
        isError: true,
      })
    }
  }

  const handleIm = async (request, response) => {
    const input = await bodyOf(request)
    const text = String(input?.text ?? "").trim()
    const channel = String(input?.channel ?? "im")
    const parts = text.replace(/^\//, "").split(/\s+/).filter(Boolean)
    const command = (parts.shift() ?? "help").toLowerCase()
    try {
      let replyText
      if (command === "help") {
        replyText = "Commands: rooms | status <room> | send <room> <text> | approve plan <room> | reject plan <room> <feedback> | approve merge <room> <preview> | reject merge <room> <preview>"
      } else if (command === "rooms") {
        const listed = await listRoomsForClient(store, project)
        replyText = listed.rooms.map((entry) => `${entry.name} (${entry.id})`).join("\n") || "(no rooms)"
      } else if (command === "status") {
        const status = await service.roomStatus(parts.shift() ?? "")
        replyText = service.formatStatus(status)
      } else if (command === "send") {
        const target = parts.shift() ?? ""
        const body = parts.join(" ")
        const sent = await service.postOperatorMessage({ roomRef: target, to: "room", text: body })
        replyText = `Stored ${sent.message.id} from operator to ${sent.message.to}.`
      } else if (command === "approve" || command === "reject") {
        const kind = (parts.shift() ?? "").toLowerCase()
        const target = parts.shift() ?? ""
        const decision = command === "approve" ? "approved" : "rejected"
        if (kind === "plan") {
          const plan = await service.decidePlan({
            roomRef: target,
            decision,
            feedback: parts.join(" "),
            admin: true,
          })
          replyText = `Plan ${plan.status}.`
        } else if (kind === "merge") {
          const preview = await service.decideMergePreview({
            roomRef: target,
            previewId: parts.shift() ?? "",
            decision,
            feedback: parts.join(" "),
            admin: true,
          })
          replyText = `Merge preview ${preview.id} ${preview.status}.`
        } else {
          throw new Error("use: approve|reject plan|merge <room> [preview]")
        }
      } else {
        throw new Error(`unknown command: ${command}`)
      }
      return json(response, 200, { ok: true, channel, reply: replyText })
    } catch (error) {
      return json(response, 200, { ok: false, channel, reply: String(error instanceof Error ? error.message : error) })
    }
  }

  const server = http.createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", `http://${request.headers.host ?? "localhost"}`)
      if (request.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        const html = page()
        response.writeHead(200, {
          "content-type": "text/html; charset=utf-8",
          "content-length": Buffer.byteLength(html),
          "cache-control": "no-store",
        })
        response.end(html)
        return
      }
      if (request.method === "GET" && url.pathname === "/healthz") {
        return json(response, 200, { ok: true })
      }
      if (!authorized(url, request)) {
        return json(response, 401, { ok: false, error: "unauthorized" })
      }
      if (request.method === "GET" && url.pathname === "/api/options") {
        return json(response, 200, await getOptions())
      }
      if (request.method === "GET" && url.pathname === "/api/rooms") {
        return json(response, 200, await listRoomsForClient(store, project))
      }
      if (request.method === "POST" && url.pathname === "/mcp") {
        await handleMcp(request, response)
        return
      }
      if (request.method === "POST" && url.pathname === "/api/im") {
        await handleIm(request, response)
        return
      }
      if (request.method === "GET" && url.pathname === "/api/events") {
        await openEvents(request, response, url)
        return
      }
      if (request.method === "GET" && url.pathname === "/api/room") {
        const roomRef = url.searchParams.get("room")
        if (!roomRef) throw new Error("room is required")
        const rawLimit = url.searchParams.get("limit")
        const parsedLimit = rawLimit === null ? NaN : Number(rawLimit)
        const limit = Number.isFinite(parsedLimit) ? Math.max(1, Math.min(1000, parsedLimit)) : 250
        return json(response, 200, await roomDetailForClient(store, project, roomRef, { limit }))
      }
      if (request.method === "POST" && url.pathname === "/api/plan") {
        const input = await bodyOf(request)
        if (!input || typeof input !== "object") throw new Error("input must be an object")
        const plan = await service.decidePlan({
          roomRef: input.room,
          decision: input.decision,
          feedback: input.feedback,
          admin: true,
        })
        return json(response, 200, { ok: true, plan })
      }
      if (request.method === "GET" && url.pathname === "/api/sessions") {
        return json(response, 200, { sessions: await service.listSessions() })
      }
      if (request.method === "POST" && url.pathname === "/api/rooms/create") {
        const input = await bodyOf(request)
        if (!input || typeof input !== "object") throw new Error("input must be an object")
        if (!input.sessionID) throw new Error("sessionID is required")
        const name = String(input.name ?? "").trim()
        if (!name) throw new Error("name is required")
        const room = await service.createRoom({
          name,
          purpose: input.purpose ?? "Created from web console",
          sessionID: input.sessionID,
        })
        return json(response, 200, { ok: true, room: { id: room.id, name: room.name } })
      }
      if (request.method === "POST" && url.pathname === "/api/bots") {
        const input = await bodyOf(request)
        if (!input || typeof input !== "object") throw new Error("input must be an object")
        const room = await service.projectRoom(input.room)
        if (!room.leadSessionID) throw new Error("room has no lead session")
        const result = await service.spawnMember({
          roomRef: room.id,
          sessionID: room.leadSessionID,
          admin: true,
          name: input.name,
          role: input.role,
          agent: input.agent,
          model: input.model,
          prompt: input.prompt,
          worktree: Boolean(input.worktree),
          modelTier: input.model_tier,
          budgetCostUsd: input.budget_cost_usd,
          budgetTokens: input.budget_tokens,
        })
        return json(response, 200, {
          ok: true,
          member: result.member.name,
          sessionID: result.sessionID,
          worktree: result.worktree,
        })
      }
      if (request.method === "POST" && url.pathname === "/api/bots/remove") {
        const input = await bodyOf(request)
        if (!input || typeof input !== "object") throw new Error("input must be an object")
        const room = await service.projectRoom(input.room)
        const result = await service.removeMemberAdmin({
          roomRef: room.id,
          sessionID: room.leadSessionID,
          name: input.name,
          admin: true,
        })
        return json(response, 200, { ok: true, closed: Boolean(result.closed) })
      }
      if (request.method === "POST" && url.pathname === "/api/messages") {
        const input = await bodyOf(request)
        if (!input || typeof input !== "object") throw new Error("input must be an object")
        if (typeof input.text !== "string" || !input.text.trim()) throw new Error("text is required")
        const result = await service.postOperatorMessage({
          roomRef: input.room,
          to: input.to || "room",
          text: input.text,
          replyTo: input.reply_to || null,
        })
        return json(response, 200, {
          ok: true,
          message: result.message,
          delivery: result.delivery,
        })
      }
      if (request.method === "POST" && url.pathname === "/api/rooms/update") {
        const input = await bodyOf(request)
        if (!input || typeof input !== "object") throw new Error("input must be an object")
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
        return json(response, 200, {
          ok: true,
          room: result.room.id,
          member: result.member.name,
        })
      }
      return text(response, 404, "not found")
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      await logger("warn", `room web request failed: ${message}`)
      return json(response, 400, { ok: false, error: message })
    }
  })

  const listen = (listenPort) =>
    new Promise((resolve, reject) => {
      const onError = (error) => {
        server.off("error", onError)
        reject(error)
      }
      server.once("error", onError)
      server.listen(listenPort, host, () => {
        server.off("error", onError)
        resolve()
      })
    })

  try {
    await listen(port)
  } catch (error) {
    if (error?.code !== "EADDRINUSE" || port === 0) throw error
    await listen(0)
  }

  const address = server.address()
  const actualPort = typeof address === "object" && address ? address.port : port
  const url = `http://${host}:${actualPort}/`
  const tokenUrl = token ? `${url}?token=${encodeURIComponent(token)}` : url
  return {
    url,
    tokenUrl,
    token,
    port: actualPort,
    close: () =>
      new Promise((resolve) => {
        for (const stop of [...sseClients]) stop()
        server.close(() => resolve())
      }),
  }
}

