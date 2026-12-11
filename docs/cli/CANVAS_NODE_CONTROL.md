# CLI Canvas Node Control

OpenCove CLI 可以通过 Control Surface 管理画布节点。CLI 是 client，不是 owner；所有读写都通过 `node.*` 和 `canvas.focus` contracts，禁止直接读写 DB、renderer store 或 runtime handle。

## Supported Node Kinds

当前 CLI 管理以下 node kind：

- `note`
- `task`
- `website`
- `agent`
- `terminal`

`node.update` 支持：

- `note`
- `task`
- `website`

- `agent`、`terminal`：重命名，也可同时更新 frame；不接受任何 data 字段。

Agent 和 Terminal 的运行时行为不通过通用 `node.update` 表达；它们通过 session / PTY contracts 管理。

## Commands

Query:

```bash
opencove node list [--root-canvas | space locator] [--kind <kind>] [--pretty]
opencove node get --node <selector> [--space <selector>] [--pretty]
```

Command:

```bash
opencove node create note [--root-canvas | space locator] [--title <text>] [--text <text>] [--frame <json>] [--focus] [--pretty]
opencove node create task [--root-canvas | space locator] --requirement <text> [--title <text>] [--priority <low|medium|high|urgent>] [--tag <tag>] [--frame <json>] [--focus] [--pretty]
opencove node create website [--root-canvas | space locator] --url <url> [--title <text>] [--pinned] [--session-mode <shared|incognito|profile>] [--profile <id>] [--frame <json>] [--focus] [--pretty]
opencove node create agent [--root-canvas | space locator] [--title <text>] [--prompt <text>] [--provider <id>] [--model <id>] [--full-access true|false] [--task <nodeId>] [--frame <json>] [--focus] [--pretty]
opencove node create terminal [--root-canvas | space locator] [--title <text>] [--shell <path>] [--command <text>] [--profile <id>] [--frame <json>] [--focus] [--pretty]
opencove node update --node <selector> [--title <text>] [kind data options] [--x <n>] [--y <n>] [--width <n>] [--height <n>] [--color <color|none|auto>] [--allow-overlap] [--pretty]
opencove node update note --node <id> [--title <text>] [--text <text>] [--frame <json>] [--pretty]
opencove node update task --node <id> [--title <text>] [--requirement <text>] [--priority <low|medium|high|urgent>] [--status <todo|doing|ai_done|done>] [--tag <tag>] [--frame <json>] [--pretty]
opencove node update website --node <id> [--title <text>] [--url <url>] [--pinned <true|false>] [--session-mode <shared|incognito|profile>] [--profile <id>] [--frame <json>] [--pretty]
opencove node update agent --node <selector> [--title <text>] [--frame <json>] [--pretty]
opencove node update terminal --node <selector> [--title <text>] [--frame <json>] [--pretty]
opencove node move --node <selector>... (--to <space selector> | --root-canvas | --near <node selector>) [--near <node selector> | --x <n> --y <n>] [--allow-overlap] [--dry-run]
opencove agent stop --node <selector>
opencove agent restart --node <selector> [--including-self] [--timeout <duration>]
opencove node delete --node <selector> [--space <selector>] [--pretty]
opencove canvas focus node --node <id> [--pretty]
opencove canvas focus space [space locator] [--pretty]
```

Geometry: every `node create <kind>` and both `node update` forms accept `--x --y --width --height`
as the readable spelling of `--frame <json>`; using both spellings together is a usage error (exit 2).
`--allow-overlap` passes through to the layout guard below. `node update` (both forms) accepts
`--color <gray|red|orange|yellow|green|blue|purple|none|auto>`: `none` shows no label color, `auto`
follows the Space (`labelColorOverride: null`). `node get`/`update` report `node.labelColor` only when
the node overrides its Space color.

The kind-agnostic `node update --node <selector>` reads the node with `node get`, then sends the same
`node.update` payload as `node update <kind>`. Options of another kind are refused before anything is
written (exit 2), naming the options that apply to that kind. Agent and terminal nodes take no data
options. `node update <kind>` keeps working unchanged.

`--focus` 是 create 的 CLI 编排：

1. 调用 `node.create`。
2. 成功后调用 `canvas.focus`。
3. 返回 node result 和 focus delivery metadata。

Focus 失败不会回滚已创建的 node。显示 root canvas 上的新节点时，用创建命令的 `--focus`，或 `opencove canvas focus node --node <id>`。

## Near placement (V1)

Recommend `--near @self` for agents creating helper notes, terminals or agents:

```sh
opencove node create note --near @self --text "Progress"
opencove node create terminal --near @self --title "Checks"
opencove node create agent --near @self --prompt "Review the tests"
```

All supported create kinds accept `--near <node selector>` (ID, exact name, unique prefix,
`@self`, `@parent`). It is explicit opt-in: omitting it preserves existing behavior.
The reference supplies its current project and direct Space, or root if it has no Space.
An external caller can supply a reference ID without `--project`. An explicit project or
Space locator is a consistency constraint; the reference must belong directly to that Space.
`--root-canvas --near <selector>` overrides membership and searches beside the reference's
Space in the reference's project. A size-only `--frame '{"width":520,"height":420}'` requests
that size near the reference. Width-only, height-only and empty frames are also allowed; x/y
(including null coordinate keys) are refused before mutation. Sizes outside the kind's range
are adjusted to fit; inspect `appliedFrame` and `frameAdjusted`. Create/update help lists each
kind's minimum and maximum dimensions from the same shared constants used by runtime enforcement.

Near candidates first prefer no container/ancestor growth, then growth whose resulting container
and every grown ancestor avoid unrelated Space rectangles, then all other growth. Within each
tier, candidates keep the compact nearest-edge ordering: right column (top-aligned, then stacking
down), row below, left column, then further out. Parent/descendant containment is intentional
and is not treated as a Space collision. Other Space rectangles remain solver obstacles.
The same pure growth plan is used for ranking and the creation CAS; ranking and size clamping
are recomputed on every attempt. The CAS inserts membership and grows ancestors together.
If all candidates require intersecting Space envelopes, placement still uses its last tier;
this is a preference, not a global non-overlap guarantee. Existing nodes stay fixed. Missing Space
rectangles use bounds derived from members and child Spaces; only missing target/ancestor
rectangles are seeded during insertion. Empty unrelated Spaces with no rectangle are ignored.
Near is an anchor preference, not a distance guarantee; growing Space envelopes can overlap.

The CLI requires `features.nodeNearPlacementV1 === true`, including through `api call`.
Unsupported Workers fail with `cli.unsupported` (exit 5) and an upgrade hint, without creation.
The Worker revalidates the reference and target on each CAS attempt; missing references return
`node.not_found`. Target identity changes fail with existing cleanup and no relaunch.
References resolve only on the connected Worker; no origin fallback or automatic remote routing.
Reference selection does not change authenticated creator identity, grants or runtime restrictions.
Only the final frame and membership persist, with no continuing near relationship.

## Space Locator

CLI 将 locator flags 转成 DTO，真正解析在 workspace application logic 内完成。

支持的 locator：

```bash
--space <spaceId>
--space-name <name>
--project <projectId>
--worker <endpointId-or-display-name> --branch <branch>
--worker <endpointId-or-display-name> --path <absolute-path>
```

规则：

- 一次请求只能使用一种 locator mode。
- `--project` 可用于收窄 `--space-name`、`--worker --branch` 或 `--worker --path`。
- 匹配必须唯一；无匹配返回 `space.not_found`，多匹配返回 ambiguity error。
- CLI 不自行推断 cwd、branch、mount 或 worktree 归属。

## Root canvas and defaults

`--root-canvas` 把新节点放在项目画布上，不加入任何 Space。可用 `--project <selector>` 选择项目；在 OpenCove 内省略时使用调用者项目，外部调用必须显式指定项目。该选项不能与 `--space`、`--space-name`、`--worker`、`--branch` 或 `--path` 同用。

```sh
opencove node create note --root-canvas --project project-123 --text "Canvas note" --focus
opencove node list --root-canvas --project project-123
```

在 OpenCove 内，`node create` 未指定目标时读取调用者节点的当前归属：在 Space 内则创建到该 Space，在所有 Space 外则创建到 root canvas。启动后移动终端也采用新归属；读取调用者失败会报错，不会默认为 root。显式 `--project` 不会自动选择 root，创建时还需指定 Space 或 `--root-canvas`。

`node list` 在 Space 内默认列该 Space，在所有 Space 外默认列调用者项目的全部节点。`--root-canvas` 仅列选定项目中 `spaceId: null` 的节点；`--kind`、`--fields`、`--limit` 和 table 输出仍可组合使用。在 OpenCove 外未指定项目的 list 沿用当前活跃项目。

root 创建未指定 x/y 时，在 OpenCove 内优先放在你旁边：你在 Space 内时，从该 Space 的右侧开始寻找空位；你在所有 Space 外时，从你的节点右侧开始。定位以目标项目中调用者的当前归属和位置为准，避开已有节点及所有具有边界矩形的 Space。调用者节点属于其他项目，或在 OpenCove 外调用时，从画布原点开始寻找空位。若会话绑定的节点已删除或不属于当前 Worker，创建会返回 node.not_found；请从有效的 OpenCove 节点继续。

这只是尽力靠近调用者的提示，不保证可见；需要显示新节点时使用 `--focus` 或 `opencove canvas focus node --node <id>`。仅指定 width/height 的 `--frame` 仍会自动定位；指定 x/y 时沿用既有坐标规则，完整 x/y 精确定位且不做避让。root 创建要求项目已有默认 mount 和可用 endpoint。

远端托管 agent 的连接方式和限制与其他画布命令一致；本次不新增远端路由或授权能力。结果结构不变，root 节点的 `spaceId` 为 `null`。

## Control Surface Contracts

Operation ids:

- `node.list`
- `node.get`
- `node.create`
- `node.update`
- `node.move`
- `node.delete`
- `canvas.focus`

DTO 定义：

- `src/shared/contracts/dto/nodeControl.ts`

Handlers：

- `src/app/main/controlSurface/handlers/nodeControlHandlers.ts`

Usecases：

- `src/contexts/workspace/application/nodeControl/*`

## Frame results

`node update --frame` (or `--x/--y/--width/--height`) grows the node's Space and ancestors with padding in the same update, without shrinking boundaries, moving other nodes or changing membership. Coordinates never change membership: when that growth would make the Space overlap a sibling Space it did not overlap before, the update is refused with `layout.would_overlap`, and coordinates inside a Space the node does not belong to (also for a root-canvas node) are refused with `inside_other_space`, unless `allowOverlap` (`--allow-overlap`) is passed. Use `node move` to change Space.

中文：`node update --frame` 在同一次更新中扩展所属 Space 和各级祖先并保留留白，不缩小边界、不移动其它节点、不改变归属。坐标不会改变归属：若扩展会让该 Space 与原本不重叠的同级 Space 重叠，更新被拒绝（`layout.would_overlap`），除非传入 `--allow-overlap`。改变归属请用 `node move`。

With `--frame`, every supported kind reports `appliedFrame` and `frameAdjusted`
after create or update. Only explicitly requested components count as adjusted;
automatic placement does not. Adjustments print one stderr notice naming the kind,
including with `--focus`, while stdout remains JSON. Notes are clamped to width
220–360 and height 140–260 canvas units; a 400×300 request applies 360×260.
Task creation keeps these result fields even without `--frame`.

## Moving nodes between Spaces (`node.move`)

`node.move` (command, class canvas, grant policy `allow`) is the only way to change membership:

```jsonc
{ "nodeIds": ["node-123"],                 // 1–50 nodes, all in one project
  "to": { "kind": "space", "spaceId": "space-456" } | { "kind": "root" },
  "placement": { "kind": "near", "nodeId": "node-789" } | { "kind": "at", "x": 0, "y": 0 },
  "allowOverlap": true, "dryRun": true }     // all optional except nodeIds and to
```

- `to` may be omitted only with near placement: the destination is the reference's own container.
  With `to`, a near reference must belong directly to that destination.
- Nodes, reference and destination must share one project; otherwise `common.invalid_input`
  (`details.reason: "cross_project"`). Unknown IDs are `node.not_found` / `space.not_found`.
- Without placement, each node that changes container gets a free slot from the same placement
  solver creation uses (inside the destination Space, or on the root canvas beside the node's old
  Space), each avoiding the previous ones. Nodes already in the destination stay where they are.
- `near` places the group's bounding box beside the reference; `at` puts the group's top-left corner
  at x/y. Both keep the nodes' relative offsets. With `at`, every node rectangle must lie inside the
  destination's rectangle and intersect no other Space except the destination's ancestors (for root:
  no Space at all); otherwise `common.invalid_input` (`outside_destination` / `inside_other_space`)
  with `details.next`.
- The destination and its ancestors grow by the creation growth rule. The source never shrinks: a
  source without a stored rectangle keeps its pre-move bounds as its rectangle.
- A task that is `doing` or linked to a running agent is refused (`node.unsupported_operation`), as
  on the canvas. Agents and terminals keep their session; like a canvas drop, their expected
  directory becomes the destination's directory.
- Already in the destination with no placement: success with `changed: false` and no write.
  `dryRun` returns the planned result and writes nothing. Otherwise the request is one CAS write.
- Result: `{changed, dryRun, revision, projectId, spaceId, nodes: [{id, kind, title, fromSpaceId,
  spaceId, frame, changed}], warnings}`.

The CLI `node move` requires the operation in the Worker catalog (older Worker: exit 5 before any
write). `--to` takes a Space selector, `--root-canvas` the root canvas, `--node` repeats.

## Deleting nodes (`node.delete`)

`node.delete` (command, class canvas, grant policy `allow`) removes 1–50 nodes in one CAS write:

```jsonc
{ "nodeIds": ["node-123", "node-456"],   // or the original { "nodeId": "node-123" }
  "dryRun": true, "includingSelf": true } // both optional
```

- Relations are cleaned by the shared planner `planNodeRemoval`
  (`src/contexts/workspace/domain/nodeRemovalPlan.ts`), the same rule as Close in the app: a removed
  task unlinks its agent; a removed agent releases its task (link cleared, `doing` back to `todo`)
  and prepends its session record to `agentSessions` (newest first, at most 50). Space `nodeIds` and
  `collapsedNodeIds` lose the node. Runtimes (sessions, website and plugin windows) stop after the
  write; a failure adds `warnings: ["runtime_stop_failed"]`.
- A concurrent write between the snapshot and the commit fails the delete (`persistence.invalid_state`);
  nothing is stopped.
- Unknown IDs in `nodeIds` are per-target failures (`ok: false`, `error.code: "node.not_found"`);
  the others are still deleted. The single `nodeId` form keeps failing with `node.not_found`.
- A set containing the session grant's own node is refused with `common.invalid_input`
  (`details.reason: "including_self_required"`) and nothing changes, unless `includingSelf`.
- `dryRun` writes nothing and reports `requiresIncludingSelf`.
- Result: `{changed: n, failed: n, dryRun, requiresIncludingSelf, revision, results: [{target, ok,
  changed, node: {id, kind, title, projectId, spaceId, runningSession, linkedTaskId,
  linkedAgentNodeId}, runtimeCleanup, error?}], warnings}`; the `nodeId` form also returns
  `nodeId`, `projectId`, `spaceId` and `runtimeCleanup`.
- Image assets stay on disk: the canvas image store is owned by the desktop process
  (`workspace:delete-canvas-image`), not by the Worker.

CLI: `node delete --node <selector>…` (repeatable) or the filter form
`node delete --kind <kind> [--state <state>] [--space <selector>|--project <selector>] --all`, with
`--dry-run` and `--including-self`. The filter form needs `--all`; inside OpenCove its scope
defaults to the caller's project, outside it needs `--space` or `--project`. Matches are written 50
per request; self-protection is checked across all batches before the first write. Exit 1 when any
target failed. `agent stop` accepts `--including-self` for the caller's own agent window.

### State filter

`node list --state` and `node delete --state` require `--kind` and use one vocabulary:
terminal `running|exited|unknown` (the terminal run record), agent
`running|standby|waiting|restoring|exited|failed|stopped` (lifecycle status), task
`todo|doing|ai_done|done`. Other combinations are usage errors listing the valid states. Filtering
happens before `--limit`. `terminal.state`, `terminal.exitCode`, `terminal.startedAt`,
`terminal.endedAt` and `terminal.command` are projectable in `node list --fields`.

## Layout guard

One guard, `guardNodeLayout` (`src/contexts/workspace/application/nodeControl/nodeLayoutGuard.ts`),
decides placement for every canvas write: `node.create`, `node.update`, `node.move`, `space.create`
(including `--move` grouping), `space.update` and `space.move`. It compares the rectangles the canvas
shows before and after the planned write; a Space without a stored rectangle is compared by the
bounds derived from its members, on both sides. Sibling pairs (same parent, or both top-level) come
from `findNewSiblingSpaceOverlaps`; parent/child containment and touching edges are not overlaps.

- Explicit geometry (create with x or y, any node update frame, node move with `at`, space move with
  `--x/--y` or `--by`, any space update frame or `--grow`, a `space create --move` wrap of
  root-canvas nodes) that makes sibling Spaces newly overlap is refused with `layout.would_overlap`
  (exit 1, "Nothing was changed.", `details.overlaps`, `next` with a placement that works).
- Explicit node coordinates that put the node inside a Space it is not a member of (or, for
  `node move`, outside its destination) are refused with `common.invalid_input` and
  `details.reason` `inside_other_space` / `outside_destination`, with `node move --to` in `next`.
  Coordinates never change membership.
- `allowOverlap: true` (`--allow-overlap`) accepts either and reports `warnings: ["space_overlap"]`.
- Automatic placement (create without x/y, `--near`, node move without `at`, space move with
  `--near` or a plain `--to`/`--root-canvas`, top-level `space create`) never refuses; it returns
  `warnings: ["space_overlap"]` when it could not avoid one. `node.create`/`node.update` results
  carry `warnings` only when non-empty.

Until the CLI error envelope carries `next`, the CLI shows Worker-suggested commands in `hint`
(`Next: "…"`). A node selected with `--space S` that lives elsewhere answers `node.not_found` naming
its real container, with `opencove node move --node <id> --to <S>` in the hint.

## Arranging a canvas (`canvas arrange`)

`opencove canvas arrange (--project <selector> | --space <selector>) [--dry-run]` runs the same
layout as Arrange in the GUI for a project's root canvas or one Space; membership never changes.
The result follows the other canvas commands:
`{changed, revision, projectId, spaceId, dryRun, nodes, spaces, warnings}`, where `nodes` lists only
the windows whose frame changes, as `{id, kind, title, from, to, changed}`. With `--dry-run`,
`changed` (top level and per node) says what WOULD change and nothing is written; it is `false`
only when the canvas is already arranged. `spaces` lists Space boundaries that change. Example
(dry run):
`{"changed":true,"revision":8,"projectId":"project-123","spaceId":null,"dryRun":true,"nodes":[{"id":"node-123","kind":"note","title":"Progress","from":{"x":13,"y":7,"width":300,"height":200},"to":{"x":0,"y":0,"width":240,"height":160},"changed":true}],"spaces":[],"warnings":[]}`.
The earlier `moved[].nodeId` field is now `nodes[].id`.

## Node Semantics

Note:

- Create 默认 text 为空。
- Update 可修改 title、text 和 frame。

Task:

- Create 要求 `requirement`。
- Minimum task frame: width 220, height 260 canvas units; supplied dimensions are
  clamped by canonical sizing (maximum width 360, height 520). CLI results retain
  node.frame and add appliedFrame (the full applied frame) and frameAdjusted.
  Only explicitly supplied frame components count as adjusted; defaults do not.
  An adjustment prints one stderr notice, including with --focus; JSON stdout
  remains directly parseable. No CLI-side resizing or second mutation occurs.
- Priority 默认 `medium`。
- Tags 可重复传入。
- Update 可修改 title、requirement、priority、status、tags 和 frame。

Website:

- Create 要求 `url`。
- `sessionMode` 默认 `shared`。
- Runtime activation 不等同于 durable node creation；Control Surface 不返回 WebsiteWindow handle。

Agent:

- Create 会先通过 session launch path 启动 runtime。
- 可选 `--task <nodeId>`（`data.taskNodeId`）将新 agent 链接到同一 Space 的现有任务；根画布上的 agent 只能链接根画布任务。省略时 `agent.taskId` 为 `null`，任务不变；传入时必须是非空字符串（`null`、空白或其他类型返回 `common.invalid_input`）。智能体终端也可使用，无新增权限。
- 启动前验证任务存在于目标 project（否则 `node.not_found`）、类型为 task、位于同一 Space、没有仍存在的已链接 agent（否则 `common.invalid_input`）。指向已删除 agent 的旧链接允许替换。
- Worker 的 `commitCreatedNode` 在启动成功后基于最新状态再次验证，将 agent 节点、`agent.taskId`、任务的 `linkedAgentNodeId`、`status: 'doing'`、`updatedAt` 和 `lastRunAt` 在同一次 CAS 提交中写入（有 lineage 时使用 `commitCreatedNodeState`）。启动或确定未提交的写入失败不改变任务，后者沿用现有 session 清理；写入结果不确定时沿用读回保护，不误杀可能已提交的 session。
- 与画布 Run 新建 agent 一致，创建链接不新增 `agentSessions` 历史，保留已有记录；关闭或切换 session 时才归档。`--prompt` 仍由调用方提供，链接不会替换 prompt。
- 可选 `data.agentFullAccess`（CLI `--full-access true|false`）必须是布尔值；显式值在两个方向覆盖 Settings，仅作用于该 agent，智能体终端也可传入。
- 显式值保存在 agent 节点，relaunch、resume 和 app-restart recovery 使用 `node.agent.agentFullAccess ?? settings.agentFullAccess`；省略时继续跟随当前 Settings，不修改 Settings，也无需迁移旧数据。
- `node.update` 不能更改该启动时选择；agent update 只接受名称和 frame。
- 启动失败时不持久化 agent node。
- 持久化失败时 best-effort kill 已启动 session。

Terminal:

- Create 会通过 `pty.spawn` 或 `pty.spawnInMount` 创建 runtime。
- `command` 通过用户指定 shell 或平台默认 shell 执行。
- Spawn 失败时不持久化 terminal node。

命名与停止：

- 创建 agent/terminal 时，非空 `title` 会固定名称；省略或仅空白则继续使用自动标题。
- 重命名要求非空 title，去除首尾空白后按字面保存和显示，调用者提供的 provider 前缀也保留；旧 UI 装饰和自动标题维持原展示规则；可同时更新 frame，也可只更新 frame 并保留名称和固定状态。
- 标题与 pin/literal 标志是同一命名意图；未固定的 Renderer 自动标题不能在待发布状态合并或 guarded rebase 中覆盖它，其他本地编辑继续合并。
- 固定名称由 Worker 持久化；会话标题同步和启动标题不能覆盖它，已有未固定节点保持自动标题行为。
- `agent stop` 等同于界面里的 Close：只支持 agent 窗口，经 Worker 的 `node.delete` 删除节点并结束其进程，下次启动不会恢复它；已退出的 agent 窗口同样被关闭。远端 agent 窗口也允许，和界面 Close 一致。
- 返回 `{nodeId, sessionId, closed: true, runtimeCleanup: {attempted, ok}}`，exit 0；进程无法确认停止时 stderr 给出提示，exit 仍为 0，因为窗口已不在。
- terminal 被拒绝（exit 1，`node.unsupported_operation`）：关闭 terminal 也会结束其 shell，提示使用 `node delete --node <id>`；不发送终端输入。
- 关闭后每条回复自记录起保留 30 天，可用完整 node ID 读取（`agent read --node <id>`），见 `agent history clear`。
- 插件的 `host.agents.stop` / `host.terminals.stop` 不变：结束当前会话、保留窗口，下次启动照常恢复。

Delete:

- 删除 durable node，并从 Space membership 移除 node id；关联任务的 agent session 历史追加一条记录（与界面 Close 相同的规则）。
- Agent/Terminal runtime cleanup best-effort。
- Website runtime close best-effort。

Focus:

- `canvas.focus` 发布 sync event。
- 当前没有活跃 canvas client 时返回 `delivered: false`，不写 durable viewport。

## Restarting an agent (`agent.reload`)

`agent restart` does what the agent header's Reload session button does; it adds a trigger, not a
second relaunch path. Relaunch and node-to-session binding stay owned by the window that shows the
agent (`useAgentNodeLifecycle.reloadAgentNode`), so the Worker cannot restart an agent by itself:

1. `agent.reload` (command, class `runtime`) checks the target and the caller, then broadcasts the
   sync event `agent.reload_requested {requestId, projectId, nodeId}` to every connected window.
2. A window claims the request with `agent.reload.claim` (class `internal`) only when its mounted
   canvas shows that project and holds the agent node. It never switches the user's project.
3. The Worker grants each `requestId` once (`AgentReloadRequests`: the request leaves a map exactly
   once, by the first claim or by expiry after 3 s). Only the granted window runs Reload session;
   a second window, a replayed event or a late claim gets `granted: false`.
4. `agent.reload` returns `accepted: true` when a window claimed it, else `accepted: false` with
   nothing changed. The CLI then polls `node.get` until the node's `sessionId` differs from the one
   recorded before the request.

Results and errors:

- Success: `{changed: true, nodeId, previousSessionId, sessionId, warnings: []}`, exit 0.
- No window claimed it: `agent.restart_unavailable`, exit 1, "Restarting needs the OpenCove window
  that shows this agent. Ask the user to click Reload session in the agent's header. Nothing was
  changed."
- No new session before `--timeout` (default 30 s, 1 s to 10 m): `agent.restart_unconfirmed`,
  exit 124, with "Do not repeat agent restart" and `next: ["opencove node get --node <id> --fields
  sessionId"]`. The CLI never resends the request.
- Only `agent` nodes (`node.unsupported_operation`, reason `not_agent`). An older Worker without
  `agent.reload` fails with exit 5 before any request.

Session grants: a Collaborator may restart agents its own creation tree started (recorded lineage,
as `terminal send` uses); an Operator may restart any agent, as a person can with the button.
Restarting the caller's own agent ends the turn that asked, so it is refused (`common.invalid_input`,
reason `including_self_required`, exit 2) unless `--including-self` is passed.

## Finding things (`search`)

`opencove search <text>` is composed in the CLI from existing reads: `project.list`, `space.list`
and `node.list` for the project, plus one `node.get` per note (note text is not in `node.list`;
skipped when `--kind` excludes notes). It matches case-insensitively, as a substring, on node
titles, note text, task requirements and tags, website URLs, terminal commands and Space names.
It searches the caller's project unless `--project` picks another or `--space` keeps one Space and
its child Spaces; the result's `scope` (`projectId`, `projectName`, `spaceId`, `spaceName`) says
which. Result: `{ query, scope, matches: [{ type, id, kind?, title, spaceId, spaceName, field,
snippet }], total, truncated }`; title and name matches first; snippets are at most 80 characters
around the first match; 20 matches by default (`--limit`, `--full`). No match is exit 0 with
`matches: []`.

## Converting a note into a task (`node.convert`)

`opencove node convert --node <note> [--kind task] [--priority] [--status] [--dry-run]` sends one
`node.convert` (command, class `canvas`), one CAS write, matching the GUI's "Convert to Task": the
node keeps its ID, Space, position and label color; the trimmed note text becomes the requirement;
the title is the first 24 characters of the whitespace-collapsed text (`...` appended when longer);
the window takes the default task size for the current window-size setting, and its Space grows to
fit (a resulting sibling-Space overlap is reported as `warnings: ["space_overlap"]`). Status and
priority default to `todo`/`medium`. An empty note, a node of another kind, or another target kind
is invalid input (exit 2). A node that is already a task returns `changed: false` without a write.
Result: `{ changed, dryRun?, revision, from, node, warnings }`. Unlike the GUI, neighbouring windows
are not pushed aside.

## Task agent sessions

`node get` on a task includes `data.agentSessions`: the sessions recorded when a linked agent
closed, newest first, as `{ id, provider, sessionId, model, directory, startedAt, lastRunAt,
endedAt, exitCode, status }`. The recorded prompt is never returned. `task list` stays compact;
`task list --full` reads each task and adds `data.agentSessions`.

## Invariants

1. Query 不修改状态，也不移动视口。
2. 一个 node 最多属于一个 Space。
3. Mutation 后 `space.nodeIds` 必须引用存在的 node。
4. Node kind 必须匹配 kind-specific payload。
5. Space locator 歧义必须失败。
6. Focus 不覆盖 durable viewport。
7. Agent/Terminal runtime 交互不通过 `node.update` 表达。
8. Coordinates never change membership; only `node.move` changes which Space a node belongs to.
9. A node or Space write with explicit geometry never creates a new sibling-Space overlap, nor puts
   a node inside a Space it does not belong to, unless `allowOverlap` is passed; automatic placement
   that cannot avoid one reports `warnings: ["space_overlap"]`.
10. `node.move` never shrinks the source Space and never touches a moved node's runtime session.

## Verification Anchors

- `tests/unit/app/cliNodeControl.spec.ts`
- `tests/unit/contexts/nodeControl.spec.ts`
- `tests/unit/contexts/nodeControlMove.spec.ts`
- `tests/unit/contexts/nodeLayoutGuard.property.spec.ts`
- `tests/unit/contexts/space/spaceSiblingOverlap.spec.ts`
- `tests/contract/controlSurface/nodeMove.spec.ts`
- `tests/contract/worker-cli/cli.node-move-layout.spec.ts`
- `tests/unit/app/cliNodeMove.spec.ts`
- `src/app/cli/commands/nodes.ts`
- `src/app/main/controlSurface/handlers/nodeControlHandlers.ts`

## CLI output

成功 stdout 直接包含节点结果 JSON（例如 `node`、`revision`），没有 transport envelope。失败为非零 exit code，JSON 错误位于 stderr。`--fields` 投影已声明的输出字段，包括支持投影的专用 mutation 命令；generic `api call` mutation 和流式命令不支持。长文本使用 `--text-file`、`--requirement-file` 或 `--prompt-file`，`-` 表示 stdin。


Node selectors also accept `--space <selector>` for names and prefixes. Exact IDs
retain precedence; ambiguous names are refused with space names and note previews.
Lists accept `--limit <n>` and report cut-list totals in `truncated`; see the
[CLI output and selector guide](README.md#selector-diagnostics-and-bounded-output).

`session.stopNode` 只是按节点寻址的进程控制（插件 `stop` 使用）：自然退出的 agent 仍可有受其拥有的子进程，清理请求继续交给 termination owner。它不再有 `agentOnly`；CLI `agent stop` 改走 `node.delete`，与 Close 共用一条路径。

## Creation lineage and parent selectors

`@parent` selects the node that created your node through an OpenCove session grant.
The Worker resolves it from your authenticated identity. It can be a terminal or another node
kind; each command still checks whether the target supports that action. A root has no parent,
and a deleted parent cannot be addressed. A node literally named `@parent` must be selected by ID.
`@self` keeps its injected identity and `whoami` fallback; Space selection keeps its existing behavior.

Node get/list/create, agent get/list and context node summaries expose creation lineage:

- `spawnedBy`: the creator node ID, or `null` for a root or unavailable lineage.
- `lineageDepth`: A node started by the user has `lineageDepth` 1; each agent-created generation adds one (1 → 2 → 3). Unavailable lineage has `null` depth.
- `lineageStatus`: `recorded` for recorded creations, `root` without a recorded parent, or `unavailable` when lineage cannot be read. Missing fields mean an older Worker.

Lineage survives renames, moves, parent deletion, renderer saves and restart.

An agent node's lifecycle in `node get` and `node list` is recorded by the Worker that saw its process end, also when no renderer is connected: `status` is `exited` (exit code 0) or `failed` (non-zero), with `exitCode` and `endedAt`. Both fields are absent until set and on an older Worker. `stopped` means recovery could not resume the agent's conversation; closing the window is the only stop.

Use `node list --spawned-by @self` or `agent list --spawned-by @self` for direct children across
the project; an explicit `--space` or `--project` narrows results. Filtering precedes output limits.
`@parent` and `--spawned-by` require `features.nodeLineageV1`; older Workers fail with exit 5.

中文：`@parent` 由 Worker 根据已验证的会话身份解析，指向创建当前节点的父节点；父节点可以是终端。
用户启动的节点为 root，`lineageDepth` 为 1；Agent 每创建下一代，深度加 1（1 → 2 → 3）。父节点删除后返回 `parent_deleted`，
不会改变子节点的血缘记录。`--spawned-by @self` 只列出直接子节点，默认跨当前项目的所有 Space；
显式 Space／项目筛选仍有效。旧 Worker 不支持这些选择器或筛选时退出码为 5。

With `--spawned-by`, `--project` filters child results; the creator may belong to another project.
Full IDs, `@self` and `@parent` resolve the creator independently of that filter. Creator names
and prefixes use your session project, or an explicit Space’s project. Without session identity,
the selected project supplies the name lookup context. Use a full ID for a creator outside that context.
中文：`--project` 只筛选子节点，不要求创建者属于该项目。创建者名称／前缀默认在当前会话项目中查找；
显式 Space 提供其所属项目作为查找范围。没有会话身份时，使用选定项目查找名称。跨查找范围请用完整 ID。

## Existing-agent task claims and shared notes

Use `task claim --task <selector> [--agent <selector>]` to link an existing agent,
then `task release --task <selector> --status ai_done` to return the task for
review. These operations commit task and reciprocal agent changes together and
never start or stop a session. Use `note append --node <selector> --text <text>`
(or `--text-file <path|->`) for shared results. Append rechecks current text after
each revision conflict instead of replacing a body read earlier by the CLI.

The existing Worker persistence path remains the owner of these mutations. A
genuinely stale tab can still overwrite task fields, and ordinary note
replacement can overwrite appended text. There is no additional authority layer,
lease or deduplication ledger. See [task workflows](TASK_WORKFLOWS.md) for holder
rules, grant constraints, byte limits, output and uncertain-outcome recovery.
