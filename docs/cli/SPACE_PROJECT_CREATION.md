# Create Spaces and add projects

Use `space create` to organize work without building API JSON. Space selectors accept
an exact ID, a case-sensitive name, a unique ID prefix of at least six characters,
or `@self`. Node selectors in `--move` use the same forms.

```sh
opencove space create --name "Review"
opencove space create --name "Migration" --project project-123 --directory /workspace/migration
opencove space create --name "Review notes" --in @self --move "Brief" --move "Checklist"
opencove project add --path /workspace/app --name "App"
```

A top-level Space uses your terminal node’s **current project**, including when the
terminal is on the root canvas. Outside an OpenCove terminal, provide `--project`.
The Worker chooses an empty position and returns the applied `rect`. There is no
`--frame` for top-level creation. `--directory` is passed unchanged to the Worker:
it must be an existing absolute local directory within the project’s default mount.
Symlinks cannot escape that mount. Omit it to use the mount root; remote default
mounts are currently unsupported.

With `--in`, creation uses the selected parent Space. `--project` optionally narrows
the parent lookup. Children inherit their parent’s directory, so `--directory`
cannot accompany `--in`. Repeat `--move` to move direct members of the parent into
the child. Duplicate node selections are moved once.

Without `--in`, `--move` groups nodes into the new top-level Space in one write, like
Create Space in OpenCove: root-canvas nodes are wrapped where they are (their bounding
box plus 24 units of padding, at least the minimum Space size; nodes do not move), and
nodes inside other Spaces are moved in with `node move --to` rules. A wrap that would
newly overlap a sibling Space is refused with `layout.would_overlap` unless
`--allow-overlap`; `--dry-run` reports the rectangle and membership without saving.
The result adds `wrappedNodeIds` (wrapped in place), `movedNodeIds` (moved in from
other Spaces) and `warnings`, plus `dryRun: true` for a dry run.

For a child, `--frame '{"x":100,"y":100,"width":600,"height":400}'` requests a full
canvas boundary. Without a frame, the Worker encloses the moved nodes with padding,
or uses a 420×300 boundary centered in the parent when no nodes are moved. It first
fits the boundary inside the parent, then expands it as needed to enclose the
moved nodes. Moved nodes keep their positions and sizes; the child and its ancestors
grow when necessary. An adjusted explicit frame produces one stderr notice;
stdout always contains the applied rect.

`space create` returns `{id, name, projectId, parentSpaceId, rect, directoryPath,
movedNodeIds}`. Top-level results have `parentSpaceId: null` and `movedNodeIds: []`.
`rect` is `{x,y,width,height}` in canvas coordinates, matching `space get` and
`space list`; null means no saved geometry. The separate `boundary` field in
get/list describes access scope, including mounts and capabilities.
`project add` returns `{id, name, path, defaultSpace}`; `defaultSpace` is
`{id, name, directoryPath, rect}`, or null if absent. An existing project at the
same path is reused with its saved name and default Space. Both commands support
`--pretty` and `--fields`; neither supports table output. Failed commands leave
stdout empty and are never automatically retried. If an older Worker reports
success without details, the CLI asks you to inspect the existing result rather
than repeat the creation command.

**Agents cannot add projects.** A terminal session grant receives exit 4 with a
human-decision error. Ask the user to add the project in OpenCove. This refusal is
final; do not retry with another credential.

## 创建 Space 与添加项目

使用 `space create` 整理工作，无需手写 API JSON。`--in` 接受完整 ID、区分大小写的
名称、至少六个字符的唯一 ID 前缀或 `@self`；`--move` 的节点选择器也支持这些形式。

顶层 Space 默认使用终端节点**当前所属的项目**，终端位于 root canvas 时也适用。
在 OpenCove 终端外调用时，请提供 `--project`。位置由 Worker 自动安排，结果包含实际
`rect`，顶层创建不接受 `--frame`。`--directory` 原样传给 Worker，必须是项目默认
mount 内已存在的本地绝对目录，符号链接也不能越界；省略时使用 mount 根目录。
目前不支持远程默认 mount。

指定 `--in` 可在父 Space 内创建子 Space，`--project` 可缩小父 Space 的查找范围。
子 Space 继承父目录，不能同时指定 `--directory`。重复使用 `--move` 可移入多个父
Space 的直属节点，相同节点只移动一次。不带 `--in` 时，`--move` 像 OpenCove 的“创建 Space”一样把节点编入新的顶层 Space（根画布节点原地包围，其它 Space 中的节点按 `node move --to` 规则移入），重叠时返回 `layout.would_overlap`，除非 `--allow-overlap`。

子 Space 的 `--frame` 接受完整的 `{x,y,width,height}` JSON 对象。不指定时，边界
优先包围所选节点并留出间距；没有所选节点时，在父 Space 中心使用 420×300 的边界。
Worker 先将边界适配到父 Space 内，再确保它完整包住所选节点，必要时逐级扩展祖先。
所选节点的位置和尺寸保持不变。若显式 frame 被调整，stderr 会提示实际 rect。
stdout 中的 rect 始终是实际采用的值。

`space create` 返回 `{id,name,projectId,parentSpaceId,rect,directoryPath,movedNodeIds}`；
`rect` 为画布坐标中的 `{x,y,width,height}`，与 `space get`、`space list` 一致；
null 表示尚未保存几何边界。get/list 中独立的 `boundary` 表示 mount、capabilities 等
访问范围。顶层 Space 的 `parentSpaceId` 为 null，`movedNodeIds` 为空数组。`project add` 返回
`{id,name,path,defaultSpace}`，默认 Space 包含 `{id,name,directoryPath,rect}`，没有时为
null。相同路径的已有项目会复用其保存的名称和默认 Space。两个命令均支持 `--pretty`
和 `--fields`，不支持表格输出；失败时 stdout 为空，不自动重试。旧版 Worker 若仅返回
成功而缺少详情，CLI 会引导查询已有结果，避免重复创建。

**智能体不能添加项目。** 终端 session grant 会收到退出码 4，提示此操作需要用户在
OpenCove 中决定。请用户在 OpenCove 添加项目，不要重试或借用其他凭证。

## Place nodes in Spaces

When creating a node in a Space without a position, the Worker first finds a full
slot inside it. If full, it searches right, then down, before left and up. The
Space and its ancestors grow with padding; existing nodes keep their positions.

在 Space 内创建节点且未指定位置时，Worker 优先寻找内部的完整空位；空间不足时依次
向右、向下搜索，最后才考虑左侧和上方。目标 Space 及其祖先逐级扩展，已有节点保持原位。

`space create --in <space> --move @parent` can move your recorded parent when it is a direct
member of the selected Space. The Worker resolves parentage; moving never changes lineage.
中文：`--move @parent` 可以移动记录中的父节点，但该节点必须直接属于 `--in` 指定的 Space。

## Rename Spaces and adjust their boundaries

```sh
opencove space update --space @self --name "Review"
opencove space update --space "Review" --width 1200 --height 800
opencove space update --space "Review" --grow 100 --dry-run
opencove space update --space "Review" --color green
```

Select a Space explicitly with `--space`; the same selectors as `space get` apply.
Supply at least one of `--name`, `--color`, `--x/--y/--width/--height` (any subset;
`--frame <json>` is the legacy spelling) and `--grow <n>` (every side moves outward by
n). A Space also grows by itself when nodes are added to it. A boundary that newly
overlaps a sibling Space is refused with `layout.would_overlap` (with `next`) unless
`--allow-overlap`. `--dry-run` reports `changed` as what would change, writes nothing
and keeps the revision. The result adds `changed`, `dryRun`, `revision`, `from` and
`to` (the boundary before and after) and `warnings`; an update that changes nothing
does not write. `--color` takes a label
color (gray, red, orange, yellow, green, blue, purple) or `none` to clear it; the
result then includes `labelColor` (null when cleared). Names follow `space create`: surrounding
whitespace is removed and blank names are rejected. A frame accepts any nonempty
subset of x, y, width and height; values must be finite and dimensions positive.
All four fields change only the Space boundary. Member nodes keep their positions
and sizes, and child Spaces keep their rects. To move a Space together with its
contents, use `space move`.

The applied boundary is the smallest rectangle containing both the requested
frame and the fixed contents with padding: 24 canvas units around direct nodes
using their displayed sizes (including compact cards), and 12 around child Spaces.
Requested x/y can therefore be adjusted, and dimensions may grow even for a
position-only request. For example, requesting x=1000 when a member starts at
x=24 expands the frame back to x=0 to keep that member inside. Ancestors grow as
needed; neighboring Spaces and their members stay in place. An empty Space can
use any finite position and positive dimensions. A Space without a saved boundary
can be renamed; open it in OpenCove before changing its frame.

Output is `{id, name, projectId, parentSpaceId, rect, directoryPath, movedNodeIds}`.
`rect` matches the geometry returned by `space get` and `space list`; `boundary`
in those queries describes access scope. Frame updates also return `appliedFrame`
and `frameAdjusted`; the latter compares only explicitly requested components.
An adjustment prints one notice to stderr. `movedNodeIds` is retained for
compatibility and is always empty. Use `--fields` or `--pretty`; table output is
unavailable. The name and affected boundaries are saved together. On a conflict,
inspect the Space again before deciding whether to repeat the update.
Session grants may rename Spaces and adjust their boundaries. Directory and
worktree bindings, parentage and membership remain unchanged; use `worktree`
commands for bindings.

## 重命名 Space 与调整边界

使用 `space update --space <选择器>` 编辑已有 Space，至少提供 `--name` 或 `--frame`
之一，也可同时提供。选择器与 `space get` 相同。名称规则与 `space create` 一致：
去除首尾空白，不接受空名称。`--frame` 接受 x、y、width、height 的非空子集，数值
必须有限，宽高必须为正数。四个字段都只调整 Space 的边界：成员节点的位置和尺寸、
子 Space 的 rect 均保持不变。需要连同内容一起移动时，请使用 `space move`。
`--color` 设置标签颜色（gray、red、orange、yellow、green、blue、purple），`none` 清除；
此时结果包含 `labelColor`。

实际边界取同时包围请求框和固定内容的最小矩形：直属节点周围保留 24 个画布单位，
按其显示尺寸计算（包括折叠卡片）；子 Space 周围保留 12 个。因此，请求的 x/y 也可能
被调整；即使只指定位置，宽高也可能增大。例如，成员位于 x=24 时请求 x=1000，
实际边界会向左扩展到 x=0，确保成员仍在其中。祖先 Space 按需扩张，相邻 Space
及其成员保持原位。空 Space 接受任意有限坐标和正数尺寸。没有已保存边界的 Space
可以改名；调整其边界前，请先在 OpenCove 中打开它。

返回 `{id,name,projectId,parentSpaceId,rect,directoryPath,movedNodeIds}`；`rect` 与
`space get`、`space list` 返回的几何边界一致，查询中的 `boundary` 则表示访问范围。
修改 frame 时另含 `appliedFrame` 和 `frameAdjusted`，后者只比较显式请求的分量。
发生调整时，stderr 显示一次提示。`movedNodeIds` 为兼容保留，始终为空数组。
支持 `--fields` 和 `--pretty`，不支持表格输出。

名称和受影响的边界一次保存；如遇并发冲突，请重新查询 Space 后再决定是否更新。
智能体终端可以改名和调整边界；目录、worktree 绑定、父子关系和成员归属保持不变。
需要修改 worktree 绑定时，请使用 `worktree` 命令。

## Rename, inspect and remove projects

```sh
opencove project get --project "App"
opencove project rename --project "App" --name "Review"
opencove project remove --project "Review" --dry-run
opencove project remove --project "Review"
```

`--project` accepts `@self`, a full ID, an exact name or a unique ID prefix of at least six
characters. `project get` and `project rename` default to your own terminal's project;
`project remove` has no default and always needs `--project`.

`project get` composes existing reads and returns `{id, name, path, worktreesRoot, active,
activeSpaceId, spaces, nodes: {total, byKind, rootCanvas}, mounts}`. `spaces` is the number of
Spaces, including child Spaces; `rootCanvas` counts nodes outside every Space. `mounts` lists
`{mountId, name, rootPath, endpointId}`.

`project rename` trims the name and rejects a blank one, like the project menu in OpenCove. It
returns `{changed, revision, id, name, previousName, warnings}`. The same name succeeds with
`changed: false` and writes nothing. The folder on disk is not renamed.

`project remove` does what Remove project does in OpenCove. The project, its Spaces and nodes leave
the canvas, the active project moves to the first remaining one when it was the removed one, and
its task templates and roles are dropped. Terminal and agent sessions are stopped, except an agent
whose Claude session OpenCove manages, as in the app. Files on disk, project mounts and approved
folders are never touched, so `scope.mounts` lists mounts that stay behind. Removing the last
project is allowed. `--dry-run` returns the same result with `changed: true, dryRun: true` (what
the removal would change) and `scope: {spaces, nodes: {total, byKind}, sessions, mounts,
containsCaller}`, and writes nothing. `sessions` lists `{nodeId, kind, title, sessionId, status}`
for each session in the project; a managed Claude session that is left running has `kept: true`.

The removal is one atomic write; sessions are stopped after it commits. A session that refuses to
stop does not undo the removal: the result carries `runtimeCleanup: {attempted, ok, failed}` with the
session or node IDs that did not stop and a warning, and a notice goes to stderr. A project that
contains your own terminal is refused with `common.invalid_input` (exit 2, `details.reason:
"including_self_required"`), "Nothing was changed" and `next` holding your command with
`--including-self` added, unless you pass `--including-self`, which also ends your terminal. `--dry-run` applies the same
check. A removal cannot be undone; re-adding the folder creates a new, empty project.

## Create a worktree from a chosen base or an existing branch

```sh
opencove worktree create --space "Review" --base main
opencove worktree create --space "Review" --branch feature/login
opencove worktree create --space "Review" --name fix-login
```

`worktree create` gives a Space bound to the project root its own Git worktree and binds the
Space to it; the Space takes the branch name. By default a new branch named after the Space (or
`--name`) starts at `HEAD`. `--base <ref>` starts it at another branch, tag or commit.
`--branch <name>` checks out an existing local branch instead of creating one. `--branch` cannot
be combined with `--name` or `--base` (exit 2). The command fails with "Nothing was changed" when
the base is not a branch, tag or commit (`Base "x" is not a branch, tag or commit in this
repository`), when the branch does not exist (`Branch "x" does not exist`), or when the branch is
already checked out in another worktree (`Branch "x" is already checked out at <path>`).

## 重命名、查看与移除项目

`project get` 返回项目路径、Space 数量、按类型统计的节点数量与 mounts；`project rename` 去除
名称首尾空白、拒绝空名称，相同名称返回 `changed: false` 且不写入；`project remove` 与应用中的
“移除项目”一致：项目、其 Space 与节点从画布移除，终端与 agent 会话被停止，磁盘文件、mounts 与
已批准目录保持不变。`--dry-run` 只报告范围，不写入。包含你自己终端的项目会被拒绝（
`common.invalid_input`，`details.reason: "including_self_required"`，退出码 2），除非传入 `--including-self`。移除一经提交即生效；个别会话未能停止时，
结果中的 `runtimeCleanup.failed` 会列出，项目仍已移除。

## 选择基准或使用已有分支创建 worktree

`worktree create --base <ref>` 让新分支从指定的分支、标签或提交开始；`--branch <name>` 检出已有的
本地分支而不是新建，且不能与 `--name`、`--base` 同时使用。基准或分支不存在，或分支已在其他
worktree 中检出时，命令失败且不做任何修改。

## Move and nest Spaces

```sh
opencove space move --space "Review" --by 400,0
opencove space move --space "Review" --near "Planning"
opencove space move --space "Review" --to "Sprint" --dry-run
opencove space move --space space-123 --root-canvas --x 0 --y 1200
```

`space move` moves a Space together with everything in it: its boundary, its
member nodes and every Space inside it shift by the same offset, so their
relative positions stay the same. Node membership and running sessions do not
change. Choose at most one placement: `--x` and `--y` (the new top-left corner),
`--by dx,dy`, or `--near <space or node>`. `--near` tries right of the reference,
then below, left and above, with a 24-unit gap, and takes the first position that
overlaps no sibling Space; `@self` and `@parent` select nodes.

`--to <space>` nests the Space in another Space and `--root-canvas` makes it
top-level; without a placement it keeps its position when that position is free;
an un-nested Space that would overlap its former parent lands beside it instead. A Space cannot move into
itself or into a Space inside it. The new parent and its ancestors grow (12 units
of padding) to contain it; the former parent keeps its size. Directory, mount and
worktree bindings are not changed, and a move that would put a Space Worktree
inside another Space Worktree is refused.

A move with explicit coordinates (`--x/--y`, `--by`) whose result newly overlaps a
sibling Space (same parent, or both on the root canvas; touching edges and
parent/child containment do not count; a Space without a stored rect counts by its
members' bounds) fails with `layout.would_overlap` (exit 1, `next` with a `--near` or
destination-only placement) and changes nothing. `--allow-overlap` accepts it and
returns `warnings: ["space_overlap"]`. Automatic placement (`--near`, a plain `--to`
or `--root-canvas`) never refuses; it warns when it could not avoid an overlap. A move that changes nothing returns
`changed: false` without a write; `--dry-run` reports the result without saving.

The result is `{changed, revision, dryRun, id, name, projectId, parentSpaceId,
previousParentSpaceId, rect, previousRect, delta, movedSpaceIds, movedNodeIds,
resizedSpaceIds, warnings}`.

## 移动与嵌套 Space

`space move` 连同内容移动 Space：边界、成员节点和内部所有 Space 平移同一偏移，相对位置
不变，节点归属与运行中的会话不变。位置最多选一种：`--x`/`--y`（新的左上角）、
`--by dx,dy` 或 `--near <Space 或节点>`（依次尝试参照物右、下、左、上，间距 24，取第一个
不与同级 Space 重叠的位置；`@self`、`@parent` 表示节点）。`--to <Space>` 嵌入另一个
Space，`--root-canvas` 取消嵌套；不能移入自身或其内部的 Space。新的父级及其祖先按需扩大，
原父级尺寸不变；目录、mount 与 worktree 绑定不变，嵌套后同一祖先链出现两个 Space Worktree
时拒绝。结果新产生同级 Space 重叠时返回 `layout.would_overlap`（退出码 1），不做任何修改；
`--allow-overlap` 接受并返回 `warnings: ["space_overlap"]`。未发生变化时返回
`changed: false` 且不写入；`--dry-run` 只报告不保存。

## Archive Spaces

```sh
opencove space archive --space "Review" --dry-run
opencove space archive --space "Review"
opencove space archive --space space-123 --delete-worktree --delete-branch
```

`space archive` is Archive in OpenCove for one Space and every Space inside it:
the sessions of their nodes are stopped, the nodes and Spaces leave the canvas,
and one archive record is saved that the archive records window in OpenCove
shows like any other. Archived Spaces cannot be restored. There is no
`space delete`.

Run `--dry-run` first. It lists `spaces`, `nodes` (`id`, `kind`, `title`,
`spaceId`), `sessions` that would be stopped, `worktrees` (path, branch,
`action: keep|delete`), `wouldLose`, and whether a real run needs
`--including-self` (`requiresIncludingSelf`) or `--discard-uncommitted`
(`requiresDiscardUncommitted`). It changes nothing and never refuses for those two
reasons.

Git worktrees and branches are kept by default. `--delete-worktree` removes the
worktree of every Space Worktree in scope and `--delete-branch` (only with
`--delete-worktree`) also deletes their branches. If a worktree to be removed has
uncommitted changes, or a branch to be deleted is not merged into the default
branch (or Git cannot tell), the archive fails with
`worktree.remove_uncommitted_changes` and `details.wouldLose` unless
`--discard-uncommitted` is given. A Space that contains your own node fails with
`common.invalid_input` (exit 2, `details.reason: "including_self_required"`) unless
`--including-self` is given.

The canvas change is one save: nodes, Spaces and the record are removed and
written together, or not at all. Sessions are stopped afterwards, like
`node delete`; a session that does not stop is reported in
`runtimeCleanup.failedNodeIds` with `warnings: ["runtime_stop_failed"]`.
Requested worktree removal runs last; a Git failure leaves the worktree on disk
and is reported per worktree (`removed: false`, `error`) with
`warnings: ["worktree_remove_failed"]` (or `branch_delete_failed`). The record's
`git.pullRequest` is always null when written by the Worker.

`worktree archive` is different: it removes only a Space's worktree and points
the Space back at the project folder; the Space and its nodes stay.

## 归档 Space

`space archive` 等同于 OpenCove 中的 Archive：作用于目标 Space 及其内部所有 Space，停止
其节点的会话，从画布移除这些节点和 Space，并保存一条归档记录，在 OpenCove 的归档记录窗口中
与 GUI 创建的记录无异。归档无法恢复，也没有 `space delete`。先运行 `--dry-run`：列出
Space、节点、将停止的会话、worktree、`wouldLose`，以及实际执行是否需要
`--including-self` / `--discard-uncommitted`，不做任何修改。worktree 与分支默认保留；
`--delete-worktree` 删除范围内所有 Space Worktree，`--delete-branch` 必须与其同用。将被删除
的内容有未提交改动或未合并分支时，除非指定 `--discard-uncommitted`，否则以
`worktree.remove_uncommitted_changes` 拒绝并列出 `details.wouldLose`。范围包含调用者自己的
节点时，除非指定 `--including-self`，否则以 `common.invalid_input`（退出码 2）拒绝。画布修改
一次保存；之后才停止会话、最后删除 worktree，失败分别在 `runtimeCleanup` 与 `worktrees[].error`
中报告，不回滚归档。`worktree archive` 只移除 worktree 并让 Space 指回项目目录，Space 与
节点保留。
