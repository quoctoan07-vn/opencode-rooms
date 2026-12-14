# Code overview — opencode-rooms 0.6.15

This is a map of the complete implementation. The full source archive contains
every file listed here, including tests, the prebuilt GUI bundle, and the
development build config. `node_modules/` is intentionally excluded; OpenCode
provides `@opencode/plugin`.

## Entry points

```text
index.js                 package entry, re-exports the plugin/runtime/store
src/plugin.js            V2 plugin definition, 32 room_* tools, RPC, web startup
src/gui.tsx              OpenCode Desktop floating Rooms button/dialog
src/rpc.js               RPC contract shared by Desktop GUI and the server
dist/gui-experimental.cjs prebuilt Desktop GUI bundle (no user build needed)
```

`src/plugin.js` exports `default Plugin.define({ setup })`. `setup(ctx)` builds a
`RoomStore`, a `RoomService`, registers the tools and RPC methods, starts the
localhost web console, subscribes to `session.idle` for mailbox flushing, and
runs the periodic GC timer. Its returned cleanup closes the web server, aborts
the event loop, clears the timer, and runs a final GC.

## Modules

| File | Lines | Responsibility |
|---|---:|---|
| `src/plugin.js` | 1200 | Plugin setup, 29 `room_*` tools, RPC handlers, web startup, event/GC lifecycle |
| `src/store.js` | 1555 | Room/member/task/message persistence, limits, locks, compaction, GC, status |
| `src/service.js` | 853 | Spawn/join/update members, prompt injection, mailbox delivery, operator messages |
| `src/web-page.js` | 1239 | Standalone localhost chat UI (HTML/CSS/JS) |
| `src/web.js` | 621 | HTTP server, token auth, room list/detail/message/update APIs |
| `src/gui.tsx` | 233 | Desktop GUI: floating button, bot selector/editor |
| `src/rpc.js` | 109 | RPC schema: `list`, `options`, `update` |
| `src/disk.js` | 137 | Disk measurement, cap/floor guard, `ROOM_DISK_FULL` |
| `src/util.js` | 215 | Atomic JSON writes, JSONL, locks, IDs, name/path validation |
| `src/memory-db.js` | 211 | SQLite memory index + transcript pointers |

## State layout

Default root: `$XDG_DATA_HOME/opencode/rooms` (or `~/.local/share/opencode/rooms`).

```text
rooms/
  gc.json                  last GC summary
  room_<slug>_<hash>/
    room.json              room, members, plan, tasks, limits, counters
    messages.jsonl         append-only mailbox/chat log
    .lock/                 short-lived cross-process write lock
  archive/
    room_<slug>_<hash>/    cold room.json + messages.jsonl
  memory/
    <projectHash>.json     project-scoped memory
```

Rooms are never deleted while `status=active`. Closed rooms are deleted after
the TTL. GC compacts messages, prunes tasks, and may close idle rooms. If free
disk is below the floor, writes fail with `ROOM_DISK_FULL` instead of filling
the filesystem.

## Tools (32)

| Tool | Purpose |
|---|---|
| `room_create` | Create a room; caller becomes lead; optional required plan |
| `room_list` | List rooms, archives count, members, disk pressure |
| `room_join` | Join current session as member |
| `room_spawn` | Create a child OpenCode session with name/role/model/agent/prompt |
| `room_bot_update` | Update name/role/model/agent/prompt/read-only |
| `room_send` | Store a message and queue delivery |
| `room_inbox` | Read/ack unread mail (fallback to push) |
| `room_task_add` | Add a task, assignee, dependencies, priority |
| `room_task_claim` | Atomic claim; one in-progress task per member; creates `attempt_id` |
| `room_task_update` | Update status/result/evidence; completion requires proof; stale attempt rejected |
| `room_tasks` | Read task board |
| `room_status` | Room/plan/budget/live-status/usage/disk/message/task status |
| `room_plan` | Lead submits/replaces the plan |
| `room_plan_decide` | Lead/operator approves or rejects the plan |
| `room_heartbeat` | Mark a member alive with an activity note |
| `room_archive` | Lead archives a closed room immediately |
| `room_archive_list` | List cold archived rooms |
| `room_archive_restore` | Restore an archived room as closed |
| `room_worktree_list` | List member worktrees/branches |
| `room_worktree_remove` | Lead removes a member worktree |
| `room_merge_preview` | Lead-only diff/stat preview |
| `room_merge_decide` | Lead/operator merge review decision |
| `room_merge` | Execute an approved preview; abort on conflict |
| `room_memory_add` | Store durable room/project memory |
| `room_memory_search` | Search room/project memory |
| `room_memory_forget` | Delete a memory entry |
| `room_transcript_list` | List SQLite transcript pointers |
| `room_web` | Return the tokenized localhost web-console URL |
| `room_mcp` | Return MCP and IM bridge URLs |
| `room_gc` | Run GC manually |
| `room_close` | Close room and optionally interrupt members |
| `room_reopen` | Reopen a closed room |

## Web API

The web console binds to `127.0.0.1` by default and requires `?token=...` or the
`x-room-token` header. It only reads room state; it does not expose arbitrary
files or paths.

| Method | Path | Purpose |
|---|---|---|
| GET | `/` | Chat/tasks/bots UI |
| GET | `/healthz` | Liveness |
| GET | `/api/options` | Model/agent choices for the editor |
| GET | `/api/rooms` | Room summaries + bot config |
| POST | `/mcp` | Stateless MCP JSON-RPC bridge |
| GET | `/api/sessions` | List root sessions for New room |
| POST | `/api/rooms/create` | Create a room from a session |
| POST | `/api/bots` | Add/spawn a room bot through the lead |
| POST | `/api/bots/remove` | Remove a bot (last lead closes room) |
| POST | `/api/im` | Inbound IM commands and approval replies |
| GET | `/api/events?room=...` | SSE room updates + initial snapshot |
| GET | `/api/room?room=...&limit=250` | Members, messages, tasks, stats |
| POST | `/api/plan` | Operator approves/rejects a required plan |
| POST | `/api/messages` | Operator message + optional `reply_to` |
| POST | `/api/rooms/update` | Admin bot update |

## Chat behavior

- Feed: sender, recipient, time, kind, delivery/read markers, task/attempt IDs.
- Filter by operator/lead/member.
- Reply quote stores `replyTo`; the UI resolves the original excerpt.
- Operator is a virtual recipient; bot `room_send({to:"operator"})` is stored
  without session delivery.
- Codex-style dots are a UI indicator derived from tasks with
  `status=in_progress`, not token-level streaming.
- Chat/tasks stream over `/api/events` (SSE); polling is a fallback only.
  The feed is capped at the latest 250 messages; total counts come from the store.

## Persistence and delivery

- `room.plan` is optional; `planRequired` blocks `room_spawn` until approved.
- `lastSeenAt/activity` are touched by heartbeat, claims, task updates and mail.
- `worktree` on a member points at the host-created isolated directory.
- `usage` accumulates cost/input/output tokens from `session.step.ended`.
- `room.limits` carries room/member cost+token caps; `member.budget` overrides them.
- `room_spawn` and `room_task_claim` enforce budget before creating/claiming work.
- `room_merge` commits the worktree, runs `git merge --no-ff`, and aborts on conflict.
- `room.modelTiers` + `room.modelFallbacks` route cheap/balanced/strong models.
- `budgetRouteAt` (default 0.8) switches to the cheap tier near budget.

- `room.json` writes use `writeJsonAtomic` (temp file + rename).
- `messages.jsonl` is append-only; compaction rewrites atomically.
- Cross-process writes use a directory lock with stale-lock recovery.
- `room_send` stores first, then `deliverRoom` queues prompts for targets.
- `session.idle` triggers `flushForSession` for messages not yet delivered.
- Persistent job prompts are re-injected with every room message and also
  written to session instruction entries when the host supports them.

## Desktop GUI

`src/gui.tsx` adds a floating **Rooms** button and a dialog for room/bot
selection and editing. It uses `RoomsRpc` (`list`, `options`, `update`). The
prebuilt `dist/gui-experimental.cjs` is included, so installing the package does
not require running Vite.

The web console is separate because OpenCode web does not load Desktop GUI
bundles. Both read/write the same room state.

## Tests

| File | Coverage |
|---|---|
| `test/store.test.js` | Create/join, compaction, operator replies, task DAG, attempts, GC, disk |
| `test/disk-growth.test.js` | Pressure GC, hard cap, active-room protection, archive cap/restore |
| `test/merge.test.js` | Real git worktree diff/preview/approval/merge/conflict cleanup |
| `test/plugin.test.js` | V2 setup/tools/RPC/cleanup, plan/budget gates, worktree rollback, memory injection, usage with fake sessions |
| `test/routing.test.js` | Cheap-tier selection, budget pressure, unavailable-model fallback |
| `test/web.test.js` | Token auth, detail API, operator message, reply quote, UI markers |

Current result: **32/32 pass**.

## Commands

```bash
npm install        # development only
npm test
npm run check
npm run build:gui  # only when changing src/gui.tsx
npm pack --dry-run
```

## Full source archive

The repository contains the complete source. The release artifacts include a
`-full.zip` / `-full.tgz` with `src/`, `test/`, `dist/`, docs, config examples,
license, and lockfile. Runtime package (npm tarball) intentionally excludes
tests and development files.
