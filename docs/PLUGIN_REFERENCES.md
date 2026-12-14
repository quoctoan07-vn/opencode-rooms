# Plugin references for opencode-rooms

Last checked: 2026-12. OpenCode V2 is moving quickly; verify the host version and
the plugin's `peerDependencies` before installing. This document is research,
not a dependency list. No code is copied from these projects.

## Shortlist

| Project | Type | Why it matters for rooms |
|---|---|---|
| [hueyexe/opencode-ensemble](https://github.com/hueyexe/opencode-ensemble) | Parallel teams | Closest existing plugin: peer messaging, shared task board, worktree isolation, live dashboard |
| [mdsohail99/opencode-agent-teams](https://github.com/mdsohail99/opencode-agent-teams) | Hierarchical swarm | V2-native, 2-level subagents, in-process, worktree sandboxing |
| [serkanalgur/opencode-nexus](https://github.com/serkanalgur/opencode-nexus) | Orchestration + cost | DAG, cost-aware routing, self-healing, dashboard, SQLite memory |
| [ZaxbyHub/opencode-swarm](https://github.com/ZaxbyHub/opencode-swarm) | Gated pipeline | Architect + independent review/test/security gates + evidence |
| [jcarlosrodicio/opencode-agent-orchestration-kit](https://github.com/jcarlosrodicio/opencode-agent-orchestration-kit) | Workflow harness | Durable handoffs, independent review, approval gates, delivery path |
| [panwar-stack/opencode-agent-team](https://github.com/panwar-stack/opencode-agent-team) | Team + plan mode | 12 team tools, plan submit/approve before implementation |
| [eedocsmith0/agent-mailbox](https://github.com/eedocsmith0/agent-mailbox) | Mailbox/IPC | Append-only JSONL mailboxes, ack/request/heartbeat, task claims |
| [dbpolito/opencode-board](https://github.com/dbpolito/opencode-board) | Desktop Kanban | Board tasks linked to sessions, task tools, start-session flow |
| [kagan-sh/kagan-opencode](https://github.com/kagan-sh/kagan-opencode) | Supervised Kanban | Worktree per task, review findings, human-controlled merge |
| [vampaz/opencode-session-kanban](https://github.com/vampaz/opencode-session-kanban) | GUI session board | Live session cards, drag/drop, agent can move its own card |
| [@log0u7/opencode-memory](https://github.com/log0u7/opencode-memory) | Memory | SQLite/FTS5 memory, compaction survival, transcript pointers |
| [awesome-opencode/awesome-opencode](https://github.com/awesome-opencode/awesome-opencode) | Catalog | Curated index of OpenCode plugins/agents/themes |

## Ported into 0.6.15

These ideas were implemented in this repository, not copied as code:

| Feature | Reference | Implementation |
|---|---|---|
| Plan approval before spawn | DSH staged plan, panwar `team_plan_submit/decide` | `room_create({require_plan:true})`, `room_plan`, `room_plan_decide`, web Approve/Reject |
| One in-progress task per member | DSH agent-teams, ensemble claim invariant | `RoomStore.claimTask` rejects a second open task |
| Completion evidence | swarm gates, agent-teams attempt/evidence | `room_task_update` rejects `completed` without result/evidence |
| Heartbeat + stale members | agent-mailbox heartbeat, ensemble watchdog | `room_heartbeat`, member `lastSeenAt/activity`, 10-minute stale threshold |
| Live member state | ensemble dashboard | web sidebar shows working/alive/stale/unknown |
| Reply/quote + operator chat | DSH-style chat, web console | `replyTo`, operator virtual recipient, filters, Codex-style dots |
| Atomic claims / stale attempts | agent-teams, ensemble | existing `attempt_id` + one-task check |
| Worktree isolation | ensemble, mdsohail/agent-teams, kagan | `room_spawn({worktree:true})`, host worktree API, rollback on failure |
| Worktree cleanup + merge review | ensemble, kagan | `room_worktree_list/remove`, closed-room cleanup, `room_merge_preview/decide/execute` with conflict abort |
| Bounded memory | memory plugins, nexus | room/project memory tools, message injection, caps, compaction/GC survival |
| SSE dashboard | ensemble dashboard | `/api/events` streaming, initial snapshot, update/reconnect test, polling fallback |
| SQLite memory + transcript pointer | memory plugins, nexus | `memory/memory.db`, room/project tools, compaction JSONL + pointer, restart test |
| MCP / IM bridge | dsh-dots, dsh-im | stateless `/mcp`, IM `/api/im`, approval commands, token auth |
| Cold archive | ensemble archive, dsh-agent-teams archive | closed rooms move to `archive/`, `room_archive_list/restore`, oldest-first cap |
| Budget caps | nexus cost intelligence | room/member cost+token limits; spawn and new claims blocked; updates still allowed |
| Budget-aware model tiers | nexus cost routing | cheap/balanced/strong, fallback catalog, `budgetRouteAt`, explicit model wins |
| Cost/token telemetry | nexus, ensemble activity | `session.step.ended` → member `usage.cost/inputTokens/outputTokens`; shown in `room_status` and web |

All reference areas in this document are now represented; future work is refinement and security hardening.
See the roadmap below.

## What to study first

### 1. opencode-ensemble — closest product

It runs parallel agents in separate sessions, each with its own context and task,
coordinated through peer messaging and a shared task board. It also ships a
real-time dashboard and worktree isolation.

**Borrow:**

- health/agent cards and a live dashboard instead of a 5-second polling page
- worktree-per-writer, with merge review kept outside the agent
- atomic task claims and dependency visualization
- a single "team" object that owns members, tasks, messages, and state

**Do not copy blindly:** its TUI companion and dashboard add dependencies; rooms
should stay runnable with the OpenCode host alone.

### 2. agent-mailbox — strongest mailbox lesson

This is an append-only JSONL mailbox designed for agents that cannot be
interrupted during long shell commands. It adds `request`, `ack`, `issue`,
`stop`, heartbeat, stale-peer detection, and a shared task board.

**Borrow:**

- explicit ack/request lifecycle instead of only `delivered/read`
- heartbeat and stale-peer detection
- one append-only log per member (or a mailbox partition), not one room file
- idempotent message IDs and replay-safe reads
- a CLI fallback for shell-only sessions

**Gap in rooms today:** one `messages.jsonl` per room, no receipt/ack/discard
semantics, and no heartbeat.

### 3. opencode-swarm — quality gates with evidence

Swarm separates architect, implementation, review, test, and security. A task
is done only when review and tests pass; evidence is stored under `.swarm/` and
can be inspected later. The workflow is resumable.

**Borrow:**

- task `kind` (`requirements/implementation/verification/review/repair`)
- evidence object with command, exit code, artifacts, and verdict
- review by a different agent, with `pass/fail` required
- retry/repair rounds and escalation
- durable run state so a restart can resume

**Gap in rooms today:** `room_task_update` can mark completed without evidence
or a reviewer verdict.

### 4. agent-teams + OAK + panwar — approval before execution

- `dsh-agent-teams` (DSH reference): staged plan, approve, then spawn.
- `opencode-agent-teams` (mdsohail99): hierarchical swarms and worktree.
- OAK: bounded roles, explicit handoffs, independent review, optional approval.
- panwar: `team_plan_submit` / `team_plan_decide` before implementation.

**Borrow:** a room plan state (`draft → approved → running`), lead-only approval,
and a rule that no writer can be spawned before approval. This is the biggest
governance gap in rooms.

### 5. nexus + memory plugins — cost and continuity

Nexus adds cost-aware routing, DAG execution, self-healing, dashboard, and
SQLite memory. `@log0u7/opencode-memory` keeps decisions/lessons in SQLite,
exports a transcript before compaction, and injects a pointer instead of a lossy
summary.

**Borrow:**

- token/cost per member/task and a budget stop
- exact/free/unknown cost states, never fake zero
- project-scoped memory with explicit save/search tools
- transcript pointer on compaction

**Gap in rooms today:** cost/token telemetry exists, but routing, budget enforcement, memory and compaction survival do not.

### 6. board / kagan / session-kanban — UI patterns

- Board: global Kanban, cards linked to sessions, manual status, task tools.
- Kagan: each task is a worktree session with intake/review/merge gates.
- Session Kanban: every card is a live session; drag/drop and agent-driven moves.

**Borrow:**

- task detail drawer with linked sessions and evidence
- dependency arrows, not just text IDs
- worktree/branch badge on session cards
- "wait for linked sessions" and outcome display
- separate "my backlog" from agent task board

## Reference feature matrix

Legend: `yes` = documented by the project; `partial` = present but limited;
`?` = not verified from the README; `—` = not a focus. Verify before relying on it.

| Project | Team sessions | Mailbox | Task DAG | Worktree | Review gate | Dashboard | Cost/memory |
|---|---|---|---|---|---|---|---|
| opencode-rooms 0.6.15 | yes | yes | yes | partial (opt-in + merge) | partial (plan + evidence) | SSE + polling fallback | partial (SQLite + telemetry + routing) |
| opencode-ensemble | yes | yes | yes | yes | partial | yes | — |
| mdsohail99/agent-teams | yes (2-level) | ? | yes | yes | partial | — | — |
| nexus | yes | ? | yes | — | partial | yes | yes |
| swarm | yes | ? | yes | — | yes | CLI evidence | — |
| OAK | yes | handoffs | workflow DAG | — | yes | — | token (optional) |
| panwar/agent-team | yes | yes | yes | — | plan approval | — | — |
| agent-mailbox | yes | yes | yes | — | — | CLI | — |
| opencode-board | session links | — | Kanban | — | — | Desktop | — |
| kagan | yes | task-based | yes | yes | yes | Kanban | — |
| memory plugin | — | — | — | worktree-aware | — | — | memory |

## Proposed roadmap for rooms

### v0.6 — governance

1. `room_plan` / `room_plan_approve`: draft roster + tasks before spawn.
2. One open task per member, enforced in `claimTask`.
3. `room_task_update` rejects `completed` without evidence; reviewer verdict.
4. Per-member mailbox partitions + `request/ack` + discard stale messages.
5. Task `kind` and quality-gate state.

References: panwar plan mode, swarm gates, agent-teams attempt/receipt.

### v0.7 — runtime safety

1. Heartbeat and stale-member detection; replace `liveStatus: unknown`.
2. Token/cost tracking per member/task; budget stop with exact/free/unknown.
3. Retry/backoff and interrupted-run recovery.
4. Archive closed rooms instead of immediate TTL deletion.
5. Worktree option for writer tasks; merge review stays human-controlled.

References: ensemble, nexus, kagan, agent-mailbox.

### v0.8 — UI and memory

1. Server-sent events or WebSocket instead of 5-second polling.
2. Dependency graph and agent cards; task drawer with linked sessions.
3. Cost/token cards and health ring.
4. SQLite memory scoped to project/worktree; transcript pointer on compaction.
5. Optional MCP bridge and IM notification adapters.

References: ensemble dashboard, nexus, session-kanban, memory plugins.

## Cautions

- **Version drift:** OpenCode V2 plugin APIs are experimental; pin versions and
  test against the host. `opencode-workspace` is retired and V1-only.
- **Licenses:** some repositories do not expose a license file. Do not copy code
  until the license is confirmed.
- **Dependency weight:** rooms must remain installable without a build step and
  without a database daemon. Keep new libraries optional.
- **Disk cap:** any memory/evidence/archive feature must go through the same
  disk guard; never let it fill the 14 GB volume.
- **Security:** worktree merge, shell, and external side effects need explicit
  approval; a prompt is not a permission boundary.
- **No fake autonomy:** a task is done only with evidence; a review is valid only
  when performed by a different agent.
