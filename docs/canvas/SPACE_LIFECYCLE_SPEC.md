# Space Lifecycle Spec

本规格定义 Space 在画布里的创建、组织、执行目录、Space Worktree 和归档语义。目标是让用户看到的是稳定的 “Space” 心智，而不是被迫理解 root space / child space / worktree binding 等内部实现细节。

Status: Implemented for the Space lifecycle and Space Worktree slice. Runtime behavior, archive records, and targeted unit coverage are expected to match this document; future changes to Space creation, archive, or Worktree conversion must update this spec in the same change.

## Problem Class

这是成熟的 workspace organization 与 Git worktree lifecycle 问题。主流编辑器会把多个工程根组织在同一个 workspace 里，让用户按项目和文件夹工作；Git worktree 则把同一 repository 的多个 working tree 建模为独立目录。OpenCove 的本地约束是：Space 同时承担画布组织、节点归属、执行目录和 Git worktree 入口，如果不拆开这些语义，就会在 child-space、归档、恢复和工作树删除之间制造隐式副作用。

## External References

- [VS Code Multi-root Workspaces](https://code.visualstudio.com/docs/editor/multi-root-workspaces): 一个 workspace 可以组织多个 folder root，用户心智是“在同一工作区管理多个根”，而不是暴露内部 root 类型。
- [Git `worktree`](https://git-scm.com/docs/git-worktree): linked working tree 是 repository 之外的独立工作目录，创建、移除和 branch 关系需要遵守 Git 自身约束。

迁移原则：

- UI label 表达用户意图，内部 root / child 区分只影响命中位置和状态迁移。
- 视觉组织关系和执行根必须分离建模。
- 删除、归档和 worktree cleanup 必须显式，不得从视觉包含关系推断外部文件系统删除。

## Core Model

Space 有两类不同事实：

- 视觉组织：`parentSpaceId` 表示画布上的包含关系。它决定创建位置、拖拽边界、布局、命中测试和归档树范围。
- 执行边界：`targetMountId`、`boundary`、`directoryPath` 和 Space Worktree binding 表示文件、PTY、Agent、Task 和 Git 操作的执行 scope。

`parentSpaceId` 不等价于执行目录继承。一个 child Space 可以先作为父 Space 内的视觉组织区域存在，也可以在满足约束后成为独立 Space Worktree。反过来，一个 Space 是否是 Worktree 不应由它是否有 parent 推断。

## User-Facing Semantics

创建入口：

- 在画布空白处右键，显示 `Create Space`，创建 top-level Space。
- 在某个 Space 内右键，显示 `Create Space`，内部创建 child Space。
- Space 的 `...` 菜单不提供 `Create Child Space`。位置敏感的右键菜单已经能表达创建意图，`...` 菜单继续承载当前 Space 自身的操作。
- 在**文件夹节点**上右键，选择 `Create Space from This Directory`，以该文件夹目录创建 top-level Space。文档节点不显示该项；已被某个 Space 拥有的节点也不显示（在 Space 内创建属于 child Space，由位置敏感的 `Create Space` 表达）。

用户不需要看到 `child space` 文案。只有在 archive / worktree guard 这类需要解释影响范围的地方，UI 才可以用“inside this Space”、“contained Spaces”一类范围描述，而不是把实现类型暴露为主要动作。

## Lifecycle Operations

Create:

- Blank canvas create 产生 top-level Space。提交前先解析项目默认 mount，把其 `mountId` 和工作目录一起保存；远程项目的本机元数据目录不是 Space 执行目录。缺少有效位置时创建失败，不降级到本机；异步解析期间切换项目或卸载画布后不再写回。
- Inside Space create 产生 child Space，并把 `parentSpaceId` 指向被命中的最内层 Space。
- Node directory create 产生 top-level Space，绑定被右键**文件夹节点**的目录；已被 Space 拥有的节点不走此路径。目录路径复用菜单的 `getFilesystemNodeUri` 解析器，mount 选择复用 `resolveBestMount`（最长包含根，domain 规范化处理 Windows 大小写——含盘符根 `D:\`——与 macOS `/private` 别名），mount 列表复用只读 `listProjectMounts`（`mount.list` 查询）。把命中的 `mountId` 与 `directoryPath` 一起保存。节点没有可用目录、或目录不在任何 mount 范围内时，给出警告并中止，不写 Space；mount 解析是查询，绝不改写 mount 拓扑。`mount.list` 返回后按 `lifetime.active` 校验画布生命周期，查询期间切换项目或卸载画布则不写回，与 blank-canvas create 一致。
- 新建 child Space 初始使用父 Space 的视觉上下文；执行上下文必须通过 shared Space scope resolver 得到，调用方不能自己用 parent 链猜目录。

Move / resize / arrange:

- Top-level Space 在画布内自由布局。
- Child Space 保持在 parent Space 视觉边界内，移动或缩放时不得破坏 parent-child tree。
- 视觉变化只更新 layout / rect / parent 关系，不得自动改写 worktree binding。
- Worker 侧 `space.move`（CLI `space move`）是“连同内容移动”的唯一入口：目标 Space、所有 descendant Spaces 和它们拥有的 nodes 平移同一个 delta；node 归属与 runtime 不变；一次 CAS 写入（`commitNodeMutation`）。定位方式三选一：显式左上角、相对 delta、`near` 另一个 Space / node（依次尝试右、下、左、上，取第一个不产生新重叠的位置）。
- `space.move` 的 `to` 改变 `parentSpaceId`：`{kind:'space'}` 嵌套、`{kind:'root'}` 取消嵌套。不能移入自身或自己的 subtree；新的祖先链用 `growSpaceAncestors` 扩大以包住它；旧 parent 不收缩。改 parent 不改写 directory / mount / worktree binding；若会让一条祖先链出现第二个 Space Worktree，拒绝（`common.invalid_input`）。
- 结果新产生的同级 Space 重叠（同 parent 或都在 root，触边不算，parent/child 包含不算）以 `layout.would_overlap` 拒绝且不写入；`allowOverlap: true` 时写入并返回 `warnings: ["space_overlap"]`。已在目标状态时返回 `changed: false` 且不写入；`dryRun` 不写入。

Node operations:

- 窗口的目录由所属 Space 给出。拖放只对**所属 Space 改变**的窗口询问目录不一致、校验并改写预期目录；留在原 Space 或根画布内的移动不询问、不拒绝、不改写目录，与 Worker 的 `node.move` 一致（#981）。
- 启动位置只有一条规则：`src/contexts/space/application/resolveLaunchLocation.ts` 的 `resolveLaunchLocation`。新窗口、Reload session、从 Task 记录恢复、CLI 的 `agent restart` 和 `node create` 都用它；它只做决定，调用方先列出位置，**得到结果后才结束正在运行的会话**：
  - 新窗口在 Space 的目录启动；在根画布上从默认位置（第一个 mount）启动，有本地文件夹的项目也一样。只有项目没有任何已知位置时才用项目自己的文件夹。默认位置连不上时按它的原因失败，不退回本机。
  - 运行过的窗口保留自己的目录和所在机器：更换默认位置、另一台机器上有相同路径，都不会移动它。根画布上由它记录的 `workerBinding` 决定机器，没有记录时取包含其目录的位置；在 Worker 上运行过的窗口不会在本机启动。在本机运行过的窗口只回到它记录的那个位置，那个位置已删除或重建时不属于任何位置，与重启后的恢复一致。
  - 在 Space 中，位置由 Space 决定。该位置不在窗口记录的机器上时拒绝启动，路径相同也一样。只有两边都是 Worker、而记录的 Worker 已不在项目的任何位置中时，才当作同一台 Worker 重新连接，照常启动。
  - 重新运行 Task 会复用它的 Agent 窗口：Task 在 Space 中，或目录变了，就在 Task 所在的位置启动；否则留在原来的机器上。
  - 目录不在将要启动的位置之内时拒绝，并用专门的句子说明（Worker 与本机各一句，中英文，`outsideMountMessageKey`）；正在运行的会话继续运行。
  - 重新启动不改变窗口应在的目录：在别处运行的窗口之后仍有“目录不匹配”徽标（`expectedDirectoryAfterRelaunch`）。
  - 例外：没有本地文件夹的项目里，“本机、不属于任何位置”的记录来自旧版本的 Reload，按没有记录处理，下一次 Reload 回到它的 Worker。
- 根画布的目录就是新窗口在那里启动的目录：默认位置的根；没有已知位置时是项目自己的文件夹，没有本地文件夹的项目（其 path 是分配的元数据目录）则未知。目录未知时不询问、不拒绝、不写入，Task 窗口的恢复对话框也不显示当前目录。`rootCanvasDirectory.ts` 是唯一来源，返回带类型标记的 `RootCanvasDirectory`，比较或记录窗口目录的函数只接受它，所以“目录不匹配”徽标和拖放询问与启动规则一致。没有记录目录的旧终端是在项目自己的文件夹里启动的，用 `resolveUnrecordedWindowDirectory`。桌面端的位置由 `useWorkspaceMountRepair` 列出并发布到 `useProjectMountsStore`；它同时把以前写成元数据目录的 `expectedDirectory` 改为默认位置。Worker 在写入前从 topology 读取同一份 mount 列表。
- 用选中窗口创建 Space 时，按**将要创建的 Space 的目录**校验选中的窗口；在根画布目录或项目自己的文件夹运行的窗口也可以放进所选的另一个位置，由窗口徽标说明它在哪里运行，都不是才拒绝。目录用 `isSameScopePath` 比较，拼写差异（结尾分隔符、Windows 大小写）不算不同目录。
- 在某个 Space 内创建或拖入节点时，节点归属到命中的最内层 Space。
- 创建所有窗口节点时，以折叠图标的可见尺寸计算碰撞，不为其隐藏的展开尺寸预留空间。优先寻找目标 Space 内的位置；空间不足时允许向外放置，再扩展该 Space 和祖先边框，不能因为子 Space 当前矩形已满而拒绝创建。
- 创建后的自动扩容同样使用可见尺寸，持久化只更新窗口位置和 Space 边框，保留折叠窗口原本的展开尺寸。
- 子 Space 自动扩容时先推开同父级直接节点和兄弟 Space，再将更新后的内容收容到父级，逐层向上处理。兄弟 Space 的子树整体平移且只应用一次位移；不能仅按顶层 Space 分组而忽略内部区域碰撞。
- 一个 node 最多属于一个 Space。
- Agent、Terminal、Task run 和 file operations 从 owning Space 解析执行 scope，而不是从 active top-level Space 推断。

Worktree conversion:

- Top-level Space 和 child Space 都可以成为 Space Worktree，只要满足 worktree eligibility。
- 转换为 Space Worktree 会创建或绑定一个独立物理目录，并只更新目标 Space 的执行边界。
- 转换 child Space 不会把 parent Space 转换为 worktree，也不会改变 sibling child Spaces。
- 多个 sibling child Spaces 可以分别成为独立 Space Worktree，用于在一个组织 Space 下管理多个 repo / service / branch 工作目录。

Archive:

- 归档目标是一个 Space subtree：target Space、所有 descendant Spaces，以及这些 Spaces 拥有的 nodes。
- 普通 child Space 归档只归档该 child subtree，不提供 worktree / branch 删除选项。
- Child Space Worktree 归档可以针对该 child 自己的 worktree / branch 提供删除选项。
- Parent Space 归档如果包含 descendant Space Worktree，必须逐个列出这些 descendant worktree deletion choices；不得因为归档 parent 就隐式删除所有 child worktrees。
- Archive record 必须能快照整个 subtree。旧的 single-space archive record 继续兼容读取和展示，但新记录不能只保存 target Space 的 `nodeIds`。

Worker-side archive（`space.archive`，CLI `space archive`）:

- 与 GUI Archive 等价的 Worker 操作：scope 用共享的 `resolveSpaceArchiveScope`；记录由 `buildWorkerSpaceArchiveRecord` 生成，与渲染端 `buildSpaceArchiveRecord` 对同一文档的输出逐字段相同（单测锁定），因此出现在 GUI 的 archive records window 中且无法区分来源。最多保留 50 条记录（与 GUI 相同）。
- 顺序与提交点：(1) 只读预检：scope、自我保护、将被删除的 worktree 的 Git 状态；任何拒绝或 `dryRun` 都不改变任何东西。(2) **提交点**：一次 CAS 写入同时删除 scope 内 Spaces / nodes（关系清理与 node delete 相同）并追加 archive record；冲突时基于新文档重新规划，scope 内 Space 集合变化则不写入并报错。(3) 按 node delete 的方式停止被删除 nodes 的 runtime；停不下来的 runtime 不回滚提交，在 `runtimeCleanup.failedNodeIds` 与 `warnings: ["runtime_stop_failed"]` 中报告。(4) 最后才执行请求的 worktree / branch 删除；Git 失败不触碰文档（文档已一致），以 `removed: false`、`error` 与 `worktree_remove_failed` 报告，worktree 保留在磁盘上。
- Worktree 默认保留（与 GUI 默认勾选可能不同）：只有 `deleteWorktree` 才删除 scope 内**所有** Space Worktree，`deleteBranch` 需与之同用。将删除的 worktree 有未提交改动，或将删除的 branch 未合并进默认分支（无法判断也算），在没有 `discardUncommitted` 时以 `worktree.remove_uncommitted_changes` 拒绝，并在 `details.wouldLose` 精确列出。
- scope 包含调用者自己的 node 时，没有 `includingSelf` 即以 `common.invalid_input`（`details.reason: including_self_required`）拒绝。
- 与 GUI 的差异：Worker 记录的 `git.pullRequest` 恒为 null（不查询 GitHub）；GUI 先逐个关闭 agent / terminal 再删除，Worker 先提交删除再停止 runtime；GUI 可选择不保存记录，Worker 总是写一条记录；GUI 对 descendant worktree 逐个选择，Worker 的删除选项作用于 scope 内全部 worktree。

Archive persistence / review:

- Space archive record 是归档后的可查看历史，不定义“恢复 Space”或“重放 Space”能力。
- Archive records window 展示旧记录时继续按旧 single-space 结构渲染；展示新 subtree 记录时必须能表达被归档的 Space tree、node ownership 和 execution boundary snapshot。
- 旧 archive record 缺少 subtree 快照时，只按旧语义展示单个 Space 和它的 nodes，不尝试凭空重建 descendant Spaces。

## Worktree Eligibility

`getSpaceWorktreeEligibility(…).canCreate` 必须至少满足：

1. 当前 Space 没有 worktree ancestor。
2. 当前 Space 没有 worktree descendant。
3. 当前 Space 的 repo source 可解析。
4. Git worktree 操作可在该 repo source 上执行，并遵守 Git 自身 branch / path 约束。

这意味着一条 ancestor chain 上最多只有一个 Space Worktree boundary，但 sibling child Spaces 可以同时拥有各自的 Space Worktree boundary。

## Archive Scope Model

Archive flow 先计算 scope，再驱动 UI 和副作用：

```ts
archiveScope = {
  targetSpace,
  descendantSpaces,
  archivedSpaceIds,
  archivedNodeIds,
  worktreeSpacesInScope,
}
```

规则：

- `archivedSpaceIds` 决定 workspace state 删除哪些 Spaces。
- `archivedNodeIds` 决定关闭/删除哪些 durable nodes 和 runtime windows。
- `worktreeSpacesInScope` 决定归档 UI 需要列出哪些 optional Git cleanup actions。
- Git cleanup 是 per-worktree explicit choice，不是 archive Space 的隐式副作用。

## State Ownership

| State | Owner | Notes |
| --- | --- | --- |
| `parentSpaceId` / layout / node membership | workspace context | durable visual organization |
| `targetMountId` / `boundary` / `directoryPath` | workspace + space model | durable execution boundary projection |
| Git worktree list / branch status | worktree context | runtime observation from Git |
| Space Worktree creation/removal side effects | worktree context + mount routing | external filesystem / Git operation |
| Archive record | workspace context | durable snapshot for user-visible history |
| Archive deletion choices | archive UI flow / `space.archive` input | explicit user intent, not durable default truth |
| Runtime stop on archive | Worker session owner | after the document commit, like node delete |

Settings defaults may preselect deletion checkboxes, but they do not replace explicit per-worktree choices in a scoped archive flow.

## Invariants

1. UI creation label stays `Create Space`; root vs child is derived from hit target.
2. Visual containment never implies external filesystem deletion.
3. A Space ancestor chain has at most one Space Worktree boundary.
4. Sibling child Spaces may each become independent Space Worktrees.
5. Archive records for new subtree archives include all archived Spaces and nodes.
6. Runtime close / cleanup failures must not leave durable Space deletion and archive snapshot creation inconsistent.
7. Node directory create applies to folder nodes that no Space owns yet, and writes a Space only when the folder directory resolves inside an existing project mount; otherwise it aborts with a warning and never falls back to a local location. A project switch or unmount while `mount.list` resolves writes nothing. The folder / owner / directory decision is a single pure function (`resolveTopLevelSpaceDirectoryFromNode`) shared by the menu, the pre-query warning and a post-query re-check on the current document, so a second click, a move into a Space, or a folder navigation during the wait writes nothing. The context menu closes on click, before the query.
8. A drop that leaves a window in the Space (or on the root canvas) it was in never asks about a directory mismatch, never refuses the move and never writes the window's directories.
9. No window is compared with, or recorded as expected in, the allocated metadata directory of a project without a local folder. An unknown root canvas directory asks, refuses and writes nothing.
10. Where a session starts is decided once, by `resolveLaunchLocation`, before a running session is ended. A reload never moves a window to another computer, also not to the same path, and an unreachable location never falls back to another.

## Verification Anchors

- Unit: Space tree helpers, innermost hit resolution, `getSpaceWorktreeEligibility`, archive scope calculation, archive record normalization, scoped worktree cleanup choices, node-directory create invariants (mount hit writes `mountId` + directory, outside-mount abort, lifetime abort, in-Space / non-folder guard).
- Integration: persistence compatibility for old archive records and new subtree archive records, including archive review rendering and node ownership colors.
- E2E: `Create Space` from blank canvas vs inside Space, absence of `Create Child Space` from `...`, sibling child Space Worktree creation, blocked ancestor/descendant Worktree conversion, ordinary child archive, child Worktree archive, parent archive with descendant Worktrees.

Current targeted checks:

- `tests/unit/contexts/space/createChildSpace.spec.ts`
- `tests/unit/contexts/space/spaceTree.spec.ts`
- `tests/unit/contexts/space/spaceArchiveScope.spec.ts`
- `tests/unit/contexts/space/spaceWorktreeEligibility.spec.ts`
- `tests/unit/contexts/spaceArchiveRecords.spec.ts`
- `tests/unit/contexts/spaceWorktreeWindow.archive.spec.tsx`
- `tests/unit/contexts/spaceWorktreeWindow.flow.spec.tsx`
- `tests/unit/contexts/workspaceSpaceActionMenu.spec.tsx`
- `tests/unit/contexts/useSpaces.createSpaceFromNodeDirectory.spec.tsx`
- `tests/unit/contexts/resolveSpaceMountContext.spec.ts`
- `tests/unit/contexts/spaceOwnership.directory.spec.tsx` (directory check of a node drop)
- `tests/unit/contexts/useSpaces.document.spec.tsx` (create Space with selected windows)
- `src/contexts/space/application/resolveLaunchLocation.spec.ts` (where a session starts), `tests/unit/contexts/agentNodeLifecycle.location.spec.tsx` (reload and restart), `tests/unit/contexts/nodeControl.rootCanvasLocation.spec.ts` (`node.create`)
- `src/contexts/space/application/rootCanvasDirectory.spec.ts` and `tests/unit/contexts/rootCanvasDirectory.guard.spec.ts` (one owner of the root canvas directory)
- `tests/unit/app/useWorkspaceMountRepair.placeholder.spec.tsx` (published locations, repair of a stored expectation)
- `tests/contract/controlSurface/nodeMove.spec.ts`
- `tests/e2e/workspace-canvas.agent-launcher.remote-project.spec.ts` (root canvas of a remote project, reload on its Worker, default location of a local project)
- `tests/unit/contexts/space/spaceMoveOverlap.spec.ts`
- `tests/unit/contexts/spaceMoveLayout.spec.ts`
- `tests/unit/contexts/spaceArchivePlan.spec.ts` (GUI record parity)
- `tests/contract/controlSurface/spaceMove.spec.ts`
- `tests/contract/controlSurface/spaceArchive.spec.ts`
- `tests/contract/worker-cli/cli.space-lifecycle.spec.ts`
