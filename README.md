# opencode-rooms

Disk-safe **rooms** for collaborating OpenCode agent sessions.

> **TL;DR:** the GUI bundle is already built in `dist/gui-experimental.cjs`.
> You do not need to run `vite build` to use the plugin.
> - **OpenCode Desktop:** floating **Rooms** button.
> - **OpenCode web/TUI:** `room_web({})` returns a local web-console URL with
>   a live room chat, task board and the same bot editor.
> - Both edit the same room state used by `room_bot_update`.
> - The web console now uses a macOS-style frosted window: traffic lights,
>   segmented tabs, SF-style typography and translucent surfaces.

A room is a small, persistent coordination object: a lead session, worker sessions,
a shared task board, and a mailbox. Workers run as ordinary OpenCode sessions, so
they are visible in the session list and can be opened by a human. Messages are
non-blocking: the sender never waits for a reply, and a busy receiver gets the
message when it becomes idle.

The plugin is designed for small servers. It caps, compacts and garbage-collects
its own state, and it refuses writes when the filesystem is close to full. It does
**not** store full conversation transcripts or code artifacts; compacted message
snippets are bounded and only kept as transcript pointers.

## Demo

[![OpenCode Rooms demo](docs/media/demo.gif)](docs/media/demo.webm)

<video controls src="docs/media/demo.webm" poster="docs/media/rooms-chat.png" width="100%"></video>

Animated preview: open the floating **Rooms** panel, browse Chat / Tasks / Bots,
open **+ Add bot**, and return to the room chat. The WebM version is in
[`docs/media/demo.webm`](docs/media/demo.webm).

### Screenshots

| Chat | Tasks |
|---|---|
| ![Chat](docs/media/rooms-chat.png) | ![Tasks](docs/media/rooms-tasks.png) |
| **Bots editor** | **Add bot** |
| ![Bots](docs/media/rooms-bots.png) | ![Add bot](docs/media/rooms-add-bot.png) |
| **New room from a session** |  |
| ![New room](docs/media/rooms-new-room.png) |  |

## Requirements

- **OpenCode 2.5.x** with the V2 plugin API. Tested on OpenCode 2.5.1.
- **Node 22.5+** recommended for SQLite memory; older Node falls back to JSON memory.
- No `npm install` or `vite build` is required for normal use. OpenCode supplies
  `@opencode/plugin`.
- Linux, macOS, or Windows with a writable data directory.

## Install from a release

The runtime archive contains the plugin and `docs/media` used by this README.
The full archive additionally includes `test/`, `package-lock.json`,
`vite.config.ts`, and `.gitignore`; both run the same code.

```bash
# Runtime TGZ (lean)
mkdir -p ~/.local/share/opencode-rooms
tar -xzf opencode-rooms-0.6.15.tgz --strip-components=1   -C ~/.local/share/opencode-rooms

# or Runtime ZIP (lean)
unzip opencode-rooms-0.6.15-runtime.zip -d ~/.local/share

# or Full archive
tar -xzf opencode-rooms-0.6.15-full.tgz -C ~/.local/share
# full zip extracts as opencode-rooms/
```

Point `~/.config/opencode/opencode.jsonc` at the extracted directory:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/root/.local/share/opencode-rooms",
      "options": {
        "web": true,
        "webHost": "127.0.0.1",
        "webPort": 43125,
        "maxBytes": 536870912,
        "freeFloorBytes": 1073741824
      }
    }
  ]
}
```

Replace `/root` with your home directory if needed. Reload OpenCode. Then verify:

```text
room_web({})
```

It returns a URL like `http://127.0.0.1:43125/?token=...`, creates/reuses a room
for the current chat session, and opens the web console.

## Install

Targets the **OpenCode V2** plugin API (`@opencode/plugin` 2.5.x, OpenCode 2.5.1
tested). It does not use the removed V1 `@opencode-ai/plugin` hook format.

### Install from a local checkout

Add the plugin directory to `~/.config/opencode/opencode.jsonc`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": [
    {
      "package": "/root/Project/opencode-rooms",
      "options": {
        "maxBytes": 536870912,
        "freeFloorBytes": 1073741824,
        "maxRooms": 24,
        "maxMessages": 1000,
        "web": true,
        "webHost": "127.0.0.1",
        "webPort": 43125
      }
    }
  ]
}
```

OpenCode reloads config live; no restart is required. The package is loaded through
its `package.json` `exports` / `index.js` and registers the `room_*` tools. A local
plugin directory is required; a single `.js` file is not a V2 plugin entrypoint.

If installing from npm/Git, publish this folder as a package and load it the same
way. The entry point is `index.js`; `package.json` declares it.

Verified against OpenCode 2.5.1: the server log shows
`loading plugin id=/root/Project/opencode-rooms`, and a real agent session called
`room_create` successfully.

### Desktop floating button

The package now also ships the GUI part `./gui-experimental`:

- A floating **Rooms** button appears at the bottom-right of OpenCode Desktop.
- It opens a form to choose a room and bot, then edit **name, role, model,
  agent, prompt and read-only**. Model and agent are dropdowns populated from
  the running host.
- The form calls the plugin RPC (`list`, `update`) and saves to the same room
  state used by `room_bot_update`.

This button is a **Desktop GUI** feature. OpenCode CLI/TUI has no GUI surface for
a floating button; use `room_bot_update` there. The server part and GUI are in
the same package, so no separate install is needed.

For local development, rebuild the GUI after editing `src/gui.tsx`:

```bash
npx vite build
```

The Desktop app reloads the rebuilt `dist/gui-experimental.cjs`.

### Web console (web/TUI)

OpenCode web does not load the Desktop `gui-experimental` bundle. For that case
the server part starts a small **localhost web console** automatically:

- `room_web({})` returns its URL.
- **Chat tab**: live, detailed room timeline with sender, recipient, kind,
  delivery state, task references and day separators. Bots with an
  `in_progress` task get Codex-style animated working dots; the header shows
  how many bots are working.
- **Tasks tab**: full task board with status, priority, assignee, dependencies,
  attempts, results and evidence.
- **Bots tab**: choose a room/bot and edit name/role/model/agent/prompt/read-only.
  **+ Add bot** creates a new room member through the current room lead, with
  role, model/agent, model tier, prompt and optional isolated worktree.
  **Delete bot** removes a member; deleting the last lead closes the room.
- Model and agent are dropdowns populated from the running host (`/api/options`).
- The message composer posts as `operator`. The message is stored in the room
  mailbox and delivered to idle bots with the normal `room_send` routing. Use
  **Room (all bots)**, **Lead**, or a specific member as the recipient.
- Hover a message and press **Reply** to quote it. The quote is stored as
  `replyTo` on the new message, so the chat can render the original sender and
  excerpt even after the feed refreshes.
- Bots can reply with `to: "operator"`. Operator is a virtual console
  recipient, not a session; the message is stored immediately and shown in the
  chat feed without mailbox delivery.
- Filter the feed by sender (operator, lead, or any member) without leaving the
  room.
- Chat/tasks update through Server-Sent Events (`/api/events`); the page falls
  back to 5-second polling only if EventSource fails. Unsent text is preserved.
- Default bind: `127.0.0.1:43125`; if that port is busy, an ephemeral port is
  used and `room_web` returns the actual URL.
- The URL includes a random `?token=...`; the API rejects requests without that
  token. You can set a fixed token with `webToken` / `OPENCODE_ROOMS_WEB_TOKEN`.
- It is localhost-only by default. To use from another device, use a tunnel:

  ```bash
  cloudflared tunnel --url http://127.0.0.1:<port>
  # then replace the local origin with the https://*.trycloudflare.com origin,
  # keeping the ?token=... part
  ```

  Do not expose the port without the token.

### Current-session room

`room_web({})` now creates/reuses a room named `chat-<session suffix>` when the
calling chat session has no room. The web console opens on that room instead of
showing demo rooms; archived demo data stays cold and is not listed.

The **New room** button loads current root sessions from `/api/sessions` and
creates a room from the selected session. `POST /api/rooms/create` and
`POST /api/bots/remove` back the UI; both are token-protected.

### MCP / IM bridge

`room_mcp({})` returns both endpoints with the auth token:

```text
MCP: http://127.0.0.1:<port>/mcp?token=...
IM:  http://127.0.0.1:<port>/api/im?token=...
```

MCP is stateless JSON-RPC over POST:

```json
{"jsonrpc":"2.0","id":1,"method":"initialize","params":{}}
{"jsonrpc":"2.0","id":2,"method":"tools/list"}
{"jsonrpc":"2.0","id":3,"method":"tools/call",
 "params":{"name":"room_status","arguments":{"room":"room_..."}}}
```

Tools: `rooms_list`, `room_status`, `room_read`, `room_send`,
`room_memory_search`, `room_decide` (plan/merge approval).

IM webhook accepts a text command and returns a reply:

```json
POST /api/im
{"channel":"telegram","text":"approve plan room_..."}
```

Commands: `rooms`, `status <room>`, `send <room> <text>`,
`approve|reject plan <room> [feedback]`,
`approve|reject merge <room> <preview_id>`.

The bridge reuses the web-console token; keep it localhost-only or behind an
authenticated tunnel.

## Quick start

```text
1. room_create({ name: "checkout-fix", purpose: "Fix duplicate Stripe webhooks" })
2. room_task_add({ room, title: "Write failing regression test" })
3. room_task_add({ room, title: "Fix idempotency", depends_on: [testTask] })
4. room_spawn({
     room, name: "coder", role: "coder",
     model: "anthropic/claude-sonnet-5-5",
     prompt: "You implement one task at a time. Run tests and report evidence.",
     task: "Claim the test task and implement it."
   })
5. room_spawn({
     room, name: "reviewer", role: "reviewer", agent: "plan",
     prompt: "You review only. Report findings, never edit files.",
     task: "Wait for the coder, then review."
   })
6. room_send({ room, to: "*", text: "Plan is on the board. Claim only your own task." })
```

Each bot has its own **name, role, model, agent and persistent job prompt**.
`room_bot_update` changes them later without recreating the bot:

```text
room_bot_update({
  room, name: "coder", new_name: "parser",
  model: "openai/gpt-5.4", agent: "build",
  prompt: "You are parser. Keep answers to one sentence."
})
```

Workers call `room_tasks`, `room_task_claim`, `room_task_update` and `room_send`
themselves. The lead watches with `room_status` and reads unread mail with
`room_inbox`. Delivery uses OpenCode's `delivery: "queue"`, so a busy member is
not interrupted; `room_inbox` is only a fallback.

## Tools

| Tool | Purpose |
|---|---|
| `room_create` | Create a room; optional plan, budgets and model tiers. |
| `room_list` | List rooms + archived count/disk pressure. |
| `room_memory_add` | Store durable room/project memory. |
| `room_memory_search` | Search room/project memory. |
| `room_memory_forget` | Delete a memory entry by id. |
| `room_transcript_list` | List SQLite transcript pointers from message compaction. |
| `room_archive` | Lead archives a closed room immediately. |
| `room_archive_list` | List cold archived rooms in this project. |
| `room_archive_restore` | Restore an archived room as closed; then `room_reopen`. |
| `room_worktree_list` | List member worktrees and branches. |
| `room_worktree_remove` | Lead removes a member worktree; periodic GC cleans closed rooms. |
| `room_merge_preview` | Lead-only diff/stat preview of a member worktree. |
| `room_merge_decide` | Lead/operator records merge approve/reject. |
| `room_merge` | Execute an approved preview; abort on conflict. |
| `room_join` | Join as worker; optional per-member budget. |
| `room_spawn` | Spawn a bot; optional worktree, budget and `model_tier`. |
| `room_bot_update` | Reconfigure a bot; model/tier/agent/role/prompt/budget. |
| `room_plan` | Lead submits/replaces the plan before spawning. |
| `room_plan_decide` | Lead approves/rejects a plan (operator can approve in web). |
| `room_heartbeat` | Mark a member alive during long work; feeds stale detection. |
| `room_web` | Return the web-console URL; auto-creates a room for the current chat session. |
| `room_mcp` | Return MCP and IM bridge URLs with the auth token. |
| `room_send` | Send to lead/member/all; stored first, queued to the target session. |
| `room_inbox` | Read and acknowledge unread mail (fallback). |
| `room_task_add` | Add a task with optional dependencies. |
| `room_task_claim` | Atomic claim; checks dependencies, one open task and room/member budget. |
| `room_task_update` | Update using `attempt_id`; completed requires result/evidence; stale attempts rejected. |
| `room_tasks` | List the task board. |
| `room_status` | Members, plan, budget, live/stale, tasks, usage and disk. |
| `room_gc` | Run garbage collection now. |
| `room_close` | Close a room (kept for audit). |
| `room_reopen` | Reopen a closed room. |

## Disk safety

Defaults (all configurable):

| Limit | Default | Behavior |
|---|---:|---|
| Total room state | 512 MB | `room_gc` runs before a write if over 80%; writes fail if still over. |
| Free-space floor | 1 GB | No room writes if the filesystem has less free space. |
| Per-room state | 64 MB | GC trims that room's message/task history. |
| Rooms | 24 | Old closed rooms are archived or deleted first; active rooms are never deleted. |
| Messages/room | 1,000 | Append-only log is compacted; newest and undelivered mail is kept first. |
| Message size | 8 KB | Larger messages are rejected. |
| Job prompt size | 16 KB | Longer per-bot prompts are truncated. |
| Tasks/room | 200 | Old terminal tasks are pruned; pending/running tasks are kept. |
| Idle room | 7 days | Active room with no activity and no running task is closed. |
| Closed room | 7 days | Closed room is archived after TTL; under pressure it is deleted to free space. |
| Archive | 128 MB / 100 rooms / 30 days | Archived rooms are purged oldest-first when over cap or pressure. |
| Room memory | 50 entries / 64 KB | Oldest entries are trimmed; stored in `room.json`, not compacted with messages. |
| Project memory | 100 entries / 128 KB | Stored under `memory/`; survives room close/GC. |
| Transcripts | 8 / 64 KB each / 512 KB total | Dropped-message JSONL pointers created on compaction. |

GC runs at startup, every 5 minutes (`OPENCODE_ROOMS_GC_INTERVAL_MS`) and before
writes when pressure is high. `room_gc({ aggressive: true })` trims harder. An
active room is never deleted, even when the cap is exceeded; writes are refused
instead. Closed rooms become archive entries, but the archive still counts
toward the global cap and is purged oldest-first when over `archiveMaxBytes` or
under pressure. This is intentional: a full disk must not silently destroy live
work, and cold state must not defeat the cap.

State lives under:

```text
$XDG_DATA_HOME/opencode/rooms    (or ~/.local/share/opencode/rooms)
  room_<slug>_<hash>/
    room.json          # members, tasks, limits
    messages.jsonl     # capped mailbox
  archive/
    room_<slug>_<hash>/  # cold archive: same room.json + messages.jsonl
  gc.json              # last GC summary (small)
```

Each project is recorded in `room.json`; `room_list` only shows rooms for the
current project. The store uses atomic writes for JSON/JSONL and a small
directory lock for atomic task claims. A crashed process leaves at most a stale
lock, which is removed after 30 seconds.

### What is not stored

- No full conversation transcripts; only bounded snippets + pointers on compaction.
- No file snapshots or code artifacts.
- No copies of the workspace.
- No unbounded logs.

If a room's workers produce code, that lives in the workspace/OpenCode history.
The room is coordination state, not a backup system.

## Configuration

Options are read from `ctx.options` (the `options` object in `plugins`), then
environment variables:

| Option | Env | Default |
|---|---|---:|
| `root` | `OPENCODE_ROOMS_DIR` | `~/.local/share/opencode/rooms` |
| `maxBytes` | `OPENCODE_ROOMS_MAX_BYTES` | 512 MB |
| `freeFloorBytes` | `OPENCODE_ROOMS_FREE_FLOOR_BYTES` | 1 GB |
| `roomMaxBytes` | `OPENCODE_ROOMS_ROOM_MAX_BYTES` | 64 MB |
| `maxRooms` | `OPENCODE_ROOMS_MAX_ROOMS` | 24 |
| `maxMembers` | `OPENCODE_ROOMS_MAX_MEMBERS` | 8 |
| `maxMessages` | `OPENCODE_ROOMS_MAX_MESSAGES` | 1000 |
| `maxMessageBytes` | `OPENCODE_ROOMS_MAX_MESSAGE_BYTES` | 8192 |
| `maxPromptBytes` | `OPENCODE_ROOMS_MAX_PROMPT_BYTES` | 16384 |
| `maxTasks` | `OPENCODE_ROOMS_MAX_TASKS` | 200 |
| `idleRoomTtlDays` | `OPENCODE_ROOMS_IDLE_TTL_DAYS` | 7 |
| `closedRoomTtlDays` | `OPENCODE_ROOMS_CLOSED_TTL_DAYS` | 7 |
| `archiveTtlDays` | `OPENCODE_ROOMS_ARCHIVE_TTL_DAYS` | 30 |
| `maxArchived` | `OPENCODE_ROOMS_MAX_ARCHIVED` | 100 |
| `archiveMaxBytes` | `OPENCODE_ROOMS_ARCHIVE_MAX_BYTES` | 128 MB |
| `budgetCostUsd` | `OPENCODE_ROOMS_BUDGET_COST_USD` | 0 = unlimited |
| `budgetTokens` | `OPENCODE_ROOMS_BUDGET_TOKENS` | 0 = unlimited |
| `memberBudgetCostUsd` | `OPENCODE_ROOMS_MEMBER_BUDGET_COST_USD` | 0 = unlimited |
| `memberBudgetTokens` | `OPENCODE_ROOMS_MEMBER_BUDGET_TOKENS` | 0 = unlimited |
| `budgetRouteAt` | `OPENCODE_ROOMS_BUDGET_ROUTE_AT` | 0.8 |
| `maxMemoryEntries` | `OPENCODE_ROOMS_MAX_MEMORY_ENTRIES` | 50 |
| `maxMemoryBytes` | `OPENCODE_ROOMS_MAX_MEMORY_BYTES` | 64 KB |
| `maxProjectMemoryEntries` | `OPENCODE_ROOMS_MAX_PROJECT_MEMORY_ENTRIES` | 100 |
| `maxProjectMemoryBytes` | `OPENCODE_ROOMS_MAX_PROJECT_MEMORY_BYTES` | 128 KB |
| `maxTranscripts` | `OPENCODE_ROOMS_MAX_TRANSCRIPTS` | 8 |
| `transcriptMaxBytes` | `OPENCODE_ROOMS_TRANSCRIPT_MAX_BYTES` | 64 KB |
| `maxTranscriptTotalBytes` | `OPENCODE_ROOMS_MAX_TRANSCRIPT_TOTAL_BYTES` | 512 KB |
| `autoGc` | `OPENCODE_ROOMS_AUTO_GC` | true |
| `web` | `OPENCODE_ROOMS_WEB` | true |
| `webHost` | `OPENCODE_ROOMS_WEB_HOST` | 127.0.0.1 |
| `webPort` | `OPENCODE_ROOMS_WEB_PORT` | 43125 |
| `webToken` | `OPENCODE_ROOMS_WEB_TOKEN` | random per start |
| `gcIntervalMs` | `OPENCODE_ROOMS_GC_INTERVAL_MS` | 300000 |

## Delivery semantics

- `room_send` writes to `messages.jsonl` first, then queues to the target session.
- `delivery: "queue"` is host-managed: a busy target finishes its turn first.
- A `session.idle` event retries any mail whose delivery failed.
- Multiple queued messages to one member are delivered as one prompt.
- An agent is told to reply with `room_send`; acknowledgement-only messages are
  explicitly discouraged.
- `room_inbox` marks messages read. Delivery does not mark read.

## Task semantics

```text
pending -> in_progress -> completed | failed | cancelled
```

- Only `completed` dependencies unlock a dependent task.
- Claiming is atomic and checks dependencies.
- A member can hold only one `in_progress` task at a time; finish it before claiming another.
- Claiming increments `attempt` and creates a new `attempt_id`.
- Every update must present the current `attempt_id`; a stale update is rejected.
- `completed` requires a non-empty result or evidence.
- `failed`/`cancelled` never unlock dependents.

## Plan and liveness

Create a room with `require_plan: true` when the plan must be reviewed before
workers exist:

```text
room_create({ name: "feature", require_plan: true })
room_plan({ room, text: "roster + task DAG + acceptance criteria" })
# room_spawn is blocked until approval
# operator presses Approve plan in the web console, or lead uses room_plan_decide
room_plan_decide({ room, decision: "approved" })
```

Members call `room_heartbeat({ room, activity: "running tests" })` during long
work. `room_status` and the web member sidebar show `alive`, `working`, `stale`
(no activity for 10 minutes), or `unknown`.

Use `room_spawn({ ..., worktree: true })` for a writer that must not touch the
room checkout. The host creates the worktree; the child session is pointed at
it. Spawn failure removes the new worktree. `session.step.ended` events
accumulate `usage.cost/inputTokens/outputTokens`, shown by `room_status` and the
web member card.

Review a writer's worktree before merging:

```text
room_worktree_list({ room })       # branch + directory
room_merge_preview({ room, member: "coder" })
# -> preview id, hash, files, stat, diff
room_merge_decide({ room, preview_id, decision: "approved", feedback: "..." })
room_merge({ room, preview_id })
# -> commits worktree, git merge --no-ff, aborts on conflict
room_worktree_remove({ room, member: "coder", force: true })
```

`room_merge` refuses a stale preview, a dirty base checkout, or an unapproved
preview. It commits the worktree, runs `git merge --no-ff`, and on conflict runs
`git merge --abort` so the base checkout is untouched. Periodic GC removes
worktrees for closed rooms.

Budgets are opt-in; `0` means unlimited:

```text
room_create({
  name: "bounded",
  budget_cost_usd: 2.00,
  budget_tokens: 200000,
  member_budget_cost_usd: 0.50,
  member_budget_tokens: 50000
})
room_spawn({ ..., budget_cost_usd: 0.25, budget_tokens: 20000 })
room_bot_update({ ..., budget_tokens: 30000 })
```

`room_spawn` refuses to create a worker when the room budget is already
exceeded. `room_task_claim` refuses new work when the room or that member is at
or over budget. Finishing or reporting existing work is still allowed. Budget
checks use accumulated telemetry, so a free model can show `$0.0000` while its
token budget still applies.

Durable memory:

```text
room_memory_add({ room, scope: "room", kind: "decision",
                  text: "Parser uses the fast path", tags: ["parser"] })
room_memory_search({ room, scope: "room", query: "parser" })
room_memory_forget({ room, scope: "room", id: "mem_..." })
```

0.6.10 live SQLite check:

```text
room_memory_search(query="compaction")
-> migrated legacy room memory into memory/memory.db

room_memory_add(scope=room, kind=fact, tags=["sqlite","transcript"])
-> mem_mxm0rcfw_40b40fe1

room_memory_search(query="SQLite")
-> SQLite memory index verified in 0.6.9; transcript pointers are bounded.

room_transcript_list -> (none)  # no compaction in this live room yet
```

`node:sqlite` + compaction transcript test:

```text
# tests 29
# pass 29
# fail 0
compaction writes bounded SQLite transcript pointers
memory survives store restart + message compaction
```


Room and project memory are indexed in SQLite (`memory/memory.db`) with a JSON
cache for message injection and migration. Room memory is injected into the next
room message and survives message compaction. Project memory survives room
close/archive/GC. Both are capped and evicted oldest-first.

On compaction, dropped messages are written to bounded JSONL transcripts under
the room and a SQLite pointer is stored. Inspect pointers with
`room_transcript_list`. `node:sqlite` is used when available (Node 22.5+);
otherwise memory falls back to the JSON path.

Budget-aware model tiers:

```text
room_create({
  name: "routed",
  budget_tokens: 200000,
  budget_route_at: 0.8,
  cheap_model: "provider/cheap",
  balanced_model: "provider/balanced",
  strong_model: "provider/strong",
  model_fallbacks: ["provider/backup"]
})
room_spawn({ ..., model_tier: "cheap" })   # explicit tier
room_spawn({ ... })                        # balanced normally, cheap near budget
room_bot_update({ ..., model_tier: "strong" })
```

An explicit `model:` always wins. Without one, the selected tier is checked
against the live model catalog; unavailable models fall back through the
configured list. The router is budget-aware, not a cost-scoring marketplace.

## Safety notes

- `room_spawn({ worktree: true })` asks the host's worktree API for an isolated
  directory and targets the child session there. The worktree is removed if
  spawn fails. Closed-room worktrees are cleaned by periodic GC; active ones use
  `room_worktree_remove`. Git worktrees live outside the room's disk cap.
- Worktree isolation is opt-in. Without it, run workers in separate worktrees if
  they write files concurrently. This is deliberate: automatic worktrees are a large disk
  multiplier and this plugin is built for a 14 GB server.
- `read_only` is metadata. To enforce read-only behavior, pass a read-only
  OpenCode agent such as `plan`/`explore` and keep its permission rules.
- `room_close` does not delete state. Use `room_gc` or the TTL.
- GC never deletes an active room. If active rooms alone exceed the cap, writes
  fail with `ROOM_DISK_FULL`; close old rooms or raise the cap.

## Full source and references

The release `-full.zip` / `-full.tgz` contains the complete repository: `src/`,
`test/`, `dist/`, `docs/`, config examples, license, and lockfile. `node_modules/`
is not included because the OpenCode host provides `@opencode/plugin`.

- `docs/CODE_OVERVIEW.md` — file map, 32 tools, HTTP API, state layout, tests.
- `docs/PLUGIN_REFERENCES.md` — additional OpenCode team/mailbox/worktree/
  approval plugins and a concrete roadmap for rooms.

## Troubleshooting

| Symptom | Fix |
|---|---|
| `room_web` returns a URL but page is blank | Open the **exact** URL with `?token=...`; do not strip the query string. |
| Port 43125 is busy | Use the URL returned by `room_web`; the plugin chooses another port automatically. |
| Desktop has no **Rooms** button | Confirm `dist/gui-experimental.cjs` exists and the package is loaded as a V2 plugin; reload the app. Use `room_web` in web/TUI. |
| New bot fails | The room must have a live lead session. Create/reuse a room with `room_web({})` or **New room**. |
| `SQLite is an experimental feature` warning | Expected on Node 22.5+; memory still works. On older Node it falls back to JSON. |
| Can't reach web console from another machine | Keep localhost bind and use an SSH forward or an authenticated tunnel, including the `?token=` query. |
| Plugin not loaded | Check OpenCode logs for `loading plugin id=...`; verify `package` points to the extracted folder with `index.js`. |

## Development

```bash
npm install
npm test
npm run check
npm pack --dry-run
```

The test suite uses Node's built-in test runner and fake OpenCode sessions. It
covers room/message compaction, task claim/attempt correctness, expired-room GC,
write-pressure auto-GC, disk-floor blocking, the V2 tool surface, plugin cleanup,
the web-console room-detail/operator-message/reply API, bot replies to the web
operator, plan-gated spawn, one-task enforcement, completion evidence,
heartbeat/liveness, worktree rollback, cost/token usage, archive cap/restore and
cold discovery. Current result: **32 tests passed**.

0.6.15 governance check in the running web console:

```text
room: plan-ui-demo  (require_plan: true)
plan box: 1
plan head: Plan / DRAFT / by lead
approve button: 1
after click: Plan / APPROVED / by lead / operator
sendmsg: Plan approved.
errors: []
```

0.6.1 worktree + usage live check:

```text
worktree: /root/.local/share/opencode/worktree/00ac12/rooms-plan-ui-demo-wt-bot-c8eb02
room_status: wt-bot(...,alive,cost=0.0000,tok=1808,wt=rooms-plan-ui-demo-wt-bot-c8eb02)
web bot card: Worktree: /root/.../rooms-plan-ui-demo-wt-bot-c8eb02
              Usage: $0.0000 · 7.6k tok
errors: []
```

0.6.4 worktree review + cleanup live check:

```text
room_worktree_list -> wt-bot(coder) branch=rooms-plan-ui-demo-wt-bot-c8eb02 dir=/root/...
room_merge_preview -> preview=merge_... hash=dc4451... files=0 (no diff)
room_merge_decide -> Merge preview merge_... is approved.
room_worktree_remove -> Removed /root/.../rooms-plan-ui-demo-wt-bot-c8eb02.
room_worktree_list -> (none)
```

0.6.6 model routing live check:

```text
room: routing-demo
budget: cost=0.0000/∞ tokens=287/200000
models: cheap=opencode/muse-ember-1.1-free
        balanced=opencode/flint-v1.1-free
        strong=opencode/hy4-flash-free
        fallbacks=opencode/iceman-free
```

0.6.15 SSE live check:

```text
events requests: 2
room detail requests before update: 2
operator message -> UI update in 806 ms
room detail requests after update: 2   (no polling fetch)
errors: []
```

0.6.2 cold archive live check:

```text
room_archive({room}) -> Archived ... at 2026-12-13T14:17:02.666Z
room_archive_list -> room_archive-demo_306174 archive-demo archived=...
                     archive state 1.2 KB cap 128 MB maxRooms 100
room_archive_restore -> Restored ... as closed
room_reopen -> active again
```

Live smoke test on OpenCode 2.5.1 (a real `big-pickle` session):

```bash
opencode --standalone run --auto \
  'Call room_create with {"name":"final smoke"}. Then room_spawn ...'
```

Observed result: the server log showed
`loading plugin id=/root/Project/opencode-rooms`; the agent called
`room_create` and `room_spawn`; the spawned `coder` session replied; the room
file contained both `lead` and `coder`, and two mailbox lines (`ping` / `pong`).

A second live run in the **currently running** OpenCode 2.5.1 server exercised
customization:

- `room_spawn({ name:"parser", model:"...", agent:"build", prompt:"..." })`
- `room_bot_update({ name:"parser", new_name:"parser2", role:"reviewer", model:"...", agent:"plan", prompt:"...", read_only:true })`
- `room_send` to the renamed bot; it replied with its new name, role and job
  instruction.

The final room file contained:

```text
parser2  role=reviewer  agent=plan  readOnly=true
model=tokenrouter/deepseek/deepseek-v4.1-flash-1017-free
prompt="You are parser2. Review only; ..."
```

The whole room state was **20 KB**.

Web-console live verification (Playwright against the running server):

```text
$ room_web({}) -> http://127.0.0.1:<port>/ (token required)
title: OpenCode Rooms
fab: 1
rooms: ["chat-ui-demo", "gui-rpc-test"]
live: "1 bot working"
working dots: 1
authors: ["operator", "writer", "scout", "scout", "operator"]
filters: ["All messages", "From operator", "From lead", "From scout", "From writer"]
task titles: ["Render Codex-style working dots", "Verify chat console data"]
task statuses: ["in progress", "completed"]
```

Sending a quoted reply from the composer produced:

```text
replybar visible: true
reply label: REPLYING TO WRITER
sendmsg: Sent · delivered to 1
quotes: ["↪ writer: Writer online. The detailed chat view is rendering ..."]
```

The stored message had `replyTo: msg_...`, and the room detail API returned the
same sender/recipient/reply metadata. The page is a localhost console, not an
injected OpenCode-web GUI slot; it uses the same server state and is available
in web/TUI environments where the Desktop `gui-experimental` bundle is not
loaded.

`node_modules/` is not part of the plugin package; the prebuilt `dist/` folder
is included. `opencode.example.jsonc` shows the complete V2 config.

## License

MIT
