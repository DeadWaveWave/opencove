# Create Spaces and add projects

Use `space create` to organize work without building API JSON. Space selectors accept
an exact ID, a case-sensitive name, a unique ID prefix of at least six characters,
or `@self`. Node selectors in `--move` use the same forms.

```sh
opencove space create --name "Review"
opencove space create --name "Migration" --project project-123 --directory /workspace/migration
opencove space create --name "Review notes" --in @self --move "Brief" --move "Checklist"
opencove space create --name "Triage" --near "Review" --move "Brief" --move "Checklist"
opencove project add --path /workspace/app --name "App"
```

A top-level Space uses your terminal node’s **current project**, including when the
terminal is on the root canvas. Outside an OpenCove terminal, provide `--project`.
The Worker chooses the position and returns the applied `rect`; `--frame` needs `--in`. `--directory` is passed unchanged to the Worker:
it must be an existing absolute local directory within the project’s default mount.
Symlinks cannot escape that mount. Omit it to use the mount root; remote default
mounts are currently unsupported.

With `--in`, creation uses the selected parent Space. `--project` optionally narrows
the parent lookup. Children inherit their parent’s directory, so `--directory`
cannot accompany `--in`. Repeat `--move` to move direct members of the parent into
the child. Duplicate node selections are moved once. The child is never drawn over a node or
Space that is not its member: what is in its way inside the parent is pushed aside the shortest way,
the right preferred (a child Space with its members), keeping the 24-unit gap; the parent and
its ancestors grow around it and push what their growth reaches, as Create Space does on the
root canvas. The result adds `pushed` and `ancestorsGrown` (`[{id, name, from, to}]`); a dry
run reports the same rows. A
plan that would still cover a non-member is refused (`layout.would_overlap`, reason
`space_no_room`, "Nothing was changed.").

Without `--in`, `--move` groups nodes into the new top-level Space in one write, like
Create Space in OpenCove: root-canvas nodes are wrapped where they are (their bounding
box plus 24 units of padding, at least the minimum Space size; nodes do not move), and
nodes inside other Spaces are moved in with `node move --to` rules, and other Spaces and
nodes in the way are pushed aside exactly as the app does (`pushed: [{id, kind, title, from,
to}]`). A wrap that would newly overlap a sibling Space is refused with
`layout.would_overlap` unless `--allow-overlap`; `--dry-run` (also with `--in`) reports the
rectangle and membership without saving, and has no `id`. The result adds
`wrappedNodeIds` (wrapped in place), `movedNodeIds` (moved in from other Spaces), `pushed`
and `warnings`, plus `dryRun: true` for a dry run.

`--near <selector>` places a new top-level Space beside a root Space or a root-canvas node of
the same project (the selector forms above; a name matching both a Space and a node means the
Space; `@self` and `@parent` mean nodes). It takes the first free side in the order right,
below, left, above, 24 units from the anchor; free means clear of root Spaces (as shown, so a
Space without a stored rectangle counts with its members' bounds) and of nodes it will not own.
With `--move` every selected node is moved in, root-canvas nodes too (not wrapped in place), the
Space is sized as a wrap of those nodes would be, and when no side is free the right-hand side is
cleared with the same push-away as above (`pushed`). Without `--move` the Space has the default
size and, when no side is free, takes the nearest free slot instead (`side: "nearest"`, not
adjacent). The result adds `placement: {near: {id, kind: "space"|"node", name}, side:
"right"|"below"|"left"|"above"|"nearest"}`; `--dry-run` reports the same `placement` and
`pushed`. An anchor inside a Space, a child Space or an anchor in another project is refused with
`common.invalid_input` (exit 2, "Nothing was changed.", `next` = your command without `--near`);
an unknown anchor names `space list` and `node list`. `--near` with `--in` is refused for now
("--near is not available with --in yet"). An older Worker without `near` gets exit 5 and nothing
is sent.

For a child, `--frame '{"x":100,"y":100,"width":600,"height":400}'` requests a full
canvas boundary. Without a frame, the Worker encloses the moved nodes with padding,
or uses a 420×300 boundary centered in the parent when no nodes are moved. It first
fits the boundary inside the parent, then expands it as needed to enclose the
moved nodes. Moved nodes keep their positions and sizes; the child and its ancestors
grow when necessary. An adjusted explicit frame produces one stderr notice;
stdout always contains the applied rect.

`space create` returns `{id, changed, name, projectId, parentSpaceId, rect, directoryPath,
movedNodeIds, wrappedNodeIds, pushed, placement?, dryRun?, warnings}`; `-q` prints only the ID. Top-level results have `parentSpaceId: null` and `movedNodeIds: []`.
`rect` is `{x,y,width,height}` in canvas coordinates, matching `space get` and
`space list`; null means no saved geometry. The separate `boundary` field in
get/list describes access scope, including mounts and capabilities.
`project add` returns `{id, name, path, defaultSpace}`; `defaultSpace` is
`{id, name, directoryPath, rect}`, or null if absent. A relative `--path` is resolved from the
CLI's working directory. An existing project at the same path is reused with its saved name and
default Space; a different `--name` is not applied, and stderr says so with the `project rename`
command that would apply it. Both commands support
`--pretty` and `--fields`; neither supports table output. Failed commands leave
stdout empty and are never automatically retried. If an older Worker reports
success without details, the CLI asks you to inspect the existing result rather
than repeat the creation command.

**Adding a project needs the Operator agent control level.** An agent at Collaborator, and
any plain terminal's session grant, receives exit 4 (`details.requires: "operator_level"`) and
nothing is changed. This refusal is final for that session; do not retry with another credential.

## Place nodes in Spaces

When a node is created in a Space without a position, the Worker tries, in order: a free slot
inside the Space; the nearest slot outside whose growth covers no other Space and no node outside
the Space; then it grows the full Space and pushes the neighbouring Spaces and nodes aside, as
dragging in the app does, and lists them in `pushed`. The Space and its ancestors grow with
padding. Details: [layout guard](CANVAS_NODE_CONTROL.md#layout-guard).

`space create --in <space> --move @parent` can move your recorded parent when it is a direct
member of the selected Space. The Worker resolves parentage; moving never changes lineage.

## Rename Spaces and adjust their boundaries

```sh
opencove space update --space @self --name "Review"
opencove space update --space "Review" --width 1200 --height 800
opencove space update --space "Review" --grow 100 --dry-run
opencove space update --space "Review" --color green
```

Select a Space explicitly with `--space`; the same selectors as `space get` apply.
Supply at least one of `--name`, `--color`, `--x/--y/--width/--height` (any subset;
`--frame <json>` is the earlier spelling) and `--grow <n>`. `--grow` moves each side outward
by up to n. Only what lies directly ahead of a side limits it (a sibling Space, unless
`--allow-overlap`, or a node the Space does not own; something beside or diagonal never does,
unless the grown corner would bring it closer than the gap): the side stops the placement gap
(24) short of it, and a nested Space stops where an ancestor could not grow further. The
ancestors that grow along are reported in `ancestorsGrown` (as for `space create --in`) and
named in the notice. The result reports `grown` per side and `limitedBy` (`side`, `wanted`,
`got`, `by`) for each side that got less than asked, with the warning `grow_limited` and one
stderr notice (`Notice: grew right 300, bottom 300; Space "Main" grew along.`; a dry run prints
the one sentence `Dry run: would grow …; Space "Main" would grow along. Nothing was changed.`);
when no side can grow it changes nothing (`changed: false`, exit 0). A Space also grows by
itself when nodes are added to it; `canvas arrange` fits it tightly around its content again,
which gives back room added with `--grow`. A boundary that newly overlaps a sibling Space is refused
with `layout.would_overlap` (with `next`) unless `--allow-overlap`; covering a node the Space
does not own is always refused. `--dry-run` reports `changed` as what would change, writes nothing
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

The result also carries `{id, name, projectId, parentSpaceId, rect, directoryPath}`.
`rect` matches the geometry returned by `space get` and `space list`; `boundary`
in those queries describes access scope. `space get` also lists the direct child Spaces as
`childSpaces: [{id, name}]`. Frame updates also return `appliedFrame`
and `frameAdjusted`; the latter compares only explicitly requested components.
An adjustment prints one notice to stderr. `movedNodeIds` is retained for
compatibility and is always empty. Use `--fields` or `--pretty`; table output is
unavailable. The name and affected boundaries are saved together. On a conflict,
inspect the Space again before deciding whether to repeat the update.
Session grants may rename Spaces and adjust their boundaries. Directory and
worktree bindings, parentage and membership remain unchanged; use `worktree`
commands for bindings.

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

`project get` composes existing reads and returns `{id, name, path, worktreesRoot,
activeSpaceId, spaces, nodes: {total, byKind, rootCanvas}, mounts}`. `spaces` is the number of
Spaces, including child Spaces; `rootCanvas` counts nodes outside every Space. `mounts` lists
`{mountId, name, rootPath, endpointId}`. `activeSpaceId` is a stored default (the project's
first root Space), not the Space any window shows: do not use it to find a Space; `whoami` and
`context` name yours.

`project rename` trims the name and rejects a blank one, like the project menu in OpenCove. It
returns `{changed, revision, id, name, previousName, warnings}`. The same name succeeds with
`changed: false` and writes nothing. The folder on disk is not renamed.

`project remove` does what Remove project does in OpenCove. The project, its Spaces and nodes leave
the canvas and its task templates and roles are dropped (the two per-project settings
maps; see [Agent access](AGENT_ACCESS.md)). Terminal and agent sessions are stopped, except an agent
whose Claude session OpenCove manages, as in the app. Files on disk, project mounts and approved
folders are never touched, so `scope.mounts` lists mounts that stay behind. Removing the last
project is allowed. `--dry-run` returns the same result with `changed: true, dryRun: true` (what
the removal would change) and `scope: {spaces, nodes: {total, byKind}, sessions, mounts,
containsCaller}`, and writes nothing. `sessions` lists `{nodeId, kind, title, sessionId, status, live}`
for each session in the project; `live: true` marks one that is running now, the ones a removal
actually stops, and the dry-run sentence names them (`would remove project "App" and stop 2 running
sessions ("Tests", "Server")`). A managed Claude session that is left running has `kept: true`.

The removal is one atomic write; sessions are stopped after it commits. A session that refuses to
stop does not undo the removal: the result carries `runtimeCleanup: {attempted, ok, failed}` with the
session or node IDs that did not stop and a warning, and a notice goes to stderr. A project that
contains your own terminal is refused with `common.invalid_input` (exit 2, `details.reason:
"including_self_required"`), "Nothing was changed" and `next` holding your command with
`--including-self` added, unless you pass `--including-self`, which also ends your terminal. `--dry-run` applies the same
check. A removal cannot be undone; re-adding the folder creates a new, empty project.

## Git: worktrees and branches

```sh
opencove space get --space "Review" --git
opencove worktree list
opencove worktree create --space "Review" --base main
opencove worktree create --space "Review" --branch feature/login
opencove worktree create --space "Review" --name fix/login
opencove worktree create --space "Hotfix" --name hotfix/login --keep-name
```

`worktree create` gives a Space bound to the project root its own Git worktree and binds the
Space to it; the Space takes the branch name unless `--keep-name` (Worker input `keepSpaceName`;
an older Worker refuses it with exit 5). `--name` is the new branch exactly as written
(`fix/login` stays `fix/login`; only the worktree's directory name is made filesystem-safe); a
name Git refuses is a usage error before anything changes (`Branch name cannot contain "..".
Nothing was changed.`). Without `--name` the branch is a lowercase slug of the Space name. The
new branch starts at `HEAD`. `--base <ref>` starts it at another branch, tag or commit.
`--branch <name>` checks out an existing local branch instead of creating one. `--branch` cannot
be combined with `--name` or `--base` (exit 2). The command fails with "Nothing was changed" when
the base is not a branch, tag or commit (`Base "x" is not a branch, tag or commit in this
repository`), when the branch does not exist (`Branch "x" does not exist`), or when the branch is
already checked out in another worktree (`Branch "x" is already checked out at <path>`), when
a new branch already exists (`Branch "x" already exists.`, with `next` checking it out with
`--branch` when no worktree holds it), or when the Space already has its own folder (`Space "x"
already has the worktree <path> on branch "y".`, `next`: `worktree archive`).
It returns `{projectId, spaceId, worktree: {path, head, branch}, spaceDirectoryPath, spaceName,
spaceRenamed, previousSpaceName}`: `head` is the commit the new worktree is on, and
`spaceRenamed` says whether the Space's name changed. When the worktrees root (default
`<project>/.opencove/worktrees`) lies inside the repository's working tree, the repository's own
`.git/info/exclude` gets one `/<root>/` line, so the worktrees never show in its `git status` or get
recorded by `git add -A`; no tracked file such as `.gitignore` is changed. When `--name` was given and the Worker
created another branch (an older Worker slugs names: `fix/login` becomes `fix-login`), the result
adds `warnings: ["branch_renamed"]` and stderr says `Created branch "fix-login", not "fix/login":
this Worker rewrites branch names.` The Space is updated after the Git step by a
compare-and-swap that replays onto concurrent canvas writes; if the Space was archived, removed or
bound elsewhere meanwhile, the command fails with `worktree.create_failed`, says the worktree exists
and that no Space uses it (`details.worktree`, `spaceUpdated: false`), and `next` offers
`space create --directory <worktree>` (a worktree inside the project folder) and `worktree list`, never a second `worktree create`. A new
Space on its own worktree is `space create` followed by `worktree create --space <new Space>`.

```sh
opencove worktree rename-branch fix-login --space "Review" --dry-run
opencove worktree archive --space "Review"
```

`space get --git` adds `space.git`, what the Space header shows: `{worktreePath, mainWorktree, branch,
head, detached, changedFiles, stagedFiles, unstagedFiles, untrackedFiles, conflictedFiles,
pullRequest}` (`pullRequest` is `{number, title, state, isDraft, url}` or null). A Space with no
folder, or a folder outside a Git repository, gets `git: null` and the reason in top-level `warnings`.
`worktree list` lists the project repository's worktrees (`path`, `head`, `branch`, and
`spaces`: the Spaces whose folder is that worktree; the main checkout lists the Spaces that use the
project folder). `-o table` prints BRANCH, SPACE, PATH and a short HEAD.
`worktree rename-branch <name>` is Rename branch in the Space header: it renames the branch of the
Space's own worktree and nothing else; the repository's main folder and a detached head are
refused (`worktree.rename_branch_failed`, "Nothing was changed."). It returns
`{changed, dryRun, space, from, to, warnings}`; like the app it keeps the Space's name, and
`space` is the Space read after the rename. `worktree archive` is described under
[Archive Spaces](#archive-spaces).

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

## Archive Spaces

```sh
opencove space archive --space "Review" --dry-run
opencove space archive --space "Review"
opencove space archive --space space-123 --delete-worktree --delete-branch
```

`space archive` is Archive in OpenCove for one Space and every Space inside it:
the sessions of their nodes are stopped, the nodes and Spaces leave the canvas,
and one archive record is saved that the archive records window in OpenCove
shows like any other; `space list --archived` lists the records (`nodes`: saved nodes,
`closed`: windows closed without a snapshot, so the two add up to what the archive listed). For each
worktree, stderr says what happened to it and its branch (`Worktree /trees/hotfix removed; branch
fix/empty-password kept.`), dry run too. Archived Spaces cannot be
restored. There is no `space delete`. `space archive` is a canvas operation for access purposes
although it stops sessions.

Run `--dry-run` first. It lists `spaces`, `nodes` (`id`, `kind`, `title`,
`spaceId`, `saved`: whether the record keeps the node; websites, images, documents, folders and
roles close without a snapshot), `sessions` that would be stopped (a managed Claude session is
not stopped: `kept: true, keptReason: "managed_claude_session"`), `worktrees` (path, branch,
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

