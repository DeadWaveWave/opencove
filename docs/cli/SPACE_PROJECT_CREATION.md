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
The Worker chooses the position and returns the applied `rect`; `--frame` needs `--in`. `--directory` is passed unchanged to the Worker:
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
nodes inside other Spaces are moved in with `node move --to` rules, and other Spaces and
nodes in the way are pushed aside exactly as the app does (`pushed: [{id, kind, title, from,
to}]`). A wrap that would newly overlap a sibling Space is refused with
`layout.would_overlap` unless `--allow-overlap`; `--dry-run` (also with `--in`) reports the
rectangle and membership without saving, and has no `id`. The result adds
`wrappedNodeIds` (wrapped in place), `movedNodeIds` (moved in from other Spaces), `pushed`
and `warnings`, plus `dryRun: true` for a dry run.

For a child, `--frame '{"x":100,"y":100,"width":600,"height":400}'` requests a full
canvas boundary. Without a frame, the Worker encloses the moved nodes with padding,
or uses a 420×300 boundary centered in the parent when no nodes are moved. It first
fits the boundary inside the parent, then expands it as needed to enclose the
moved nodes. Moved nodes keep their positions and sizes; the child and its ancestors
grow when necessary. An adjusted explicit frame produces one stderr notice;
stdout always contains the applied rect.

`space create` returns `{id, changed, name, projectId, parentSpaceId, rect, directoryPath,
movedNodeIds, wrappedNodeIds, pushed, dryRun?, warnings}`; `-q` prints only the ID. Top-level results have `parentSpaceId: null` and `movedNodeIds: []`.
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
by up to n, as far as it can without covering another Space or a node the Space does not own;
the result reports `grown` per side, `growLimitedBy` and the warning `grow_limited`, and it is
refused only when no side can grow (with a free position in `next`). A Space also grows by
itself when nodes are added to it. A boundary that newly overlaps a sibling Space is refused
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
in those queries describes access scope. Frame updates also return `appliedFrame`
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
`{mountId, name, rootPath, endpointId}`.

`project rename` trims the name and rejects a blank one, like the project menu in OpenCove. It
returns `{changed, revision, id, name, previousName, warnings}`. The same name succeeds with
`changed: false` and writes nothing. The folder on disk is not renamed.

`project remove` does what Remove project does in OpenCove. The project, its Spaces and nodes leave
the canvas and its task templates and roles are dropped (the two per-project human-only settings
maps; see [Agent access](AGENT_ACCESS.md)). Terminal and agent sessions are stopped, except an agent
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

## Git: worktrees and branches

```sh
opencove space get --space "Review" --git
opencove worktree list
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

```sh
opencove worktree rename-branch fix-login --space "Review" --dry-run
opencove worktree archive --space "Review"
```

`space get --git` adds `space.git`, what the Space header shows: `{worktreePath, mainWorktree, branch,
head, detached, changedFiles, stagedFiles, unstagedFiles, untrackedFiles, conflictedFiles,
pullRequest}` (`pullRequest` is `{number, title, state, isDraft, url}` or null). A Space with no
folder, or a folder outside a Git repository, gets `git: null` and the reason in top-level `warnings`.
`worktree list` lists the project repository's worktrees (`path`, `head`, `branch`).
`worktree rename-branch <name>` is Rename branch in the Space header: it renames the branch of the
Space's own worktree and nothing else; the repository's main folder and a detached head are
refused (`worktree.rename_branch_failed`, "Nothing was changed."). It returns
`{changed, dryRun, space, from, to, warnings}`. `worktree archive` is described under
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
shows like any other; `space list --archived` lists the records. Archived Spaces cannot be
restored. There is no `space delete`. `space archive` is a canvas operation for access purposes
although it stops sessions.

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

