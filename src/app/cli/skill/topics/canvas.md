# Canvas, Spaces and nodes

## Where things go

New nodes land in your current Space, or on the root canvas when you are outside every Space
(there `node list` lists the whole project). For helpers we recommend `--near @self`: it puts them next to you. `--space <s>`
picks a Space. To put a node on the canvas outside any Space:
`opencove node create note --root-canvas --text …` (outside OpenCove add `--project`).
`--x --y --width --height` place exactly.

```sh
opencove node create note --near @self --title "Progress" --text "Review started"
opencove node create note --root-canvas --text "Canvas note" --focus
opencove node update Progress --x 400 --y 200
opencove canvas focus node --node Progress
```

Rules the Worker enforces, as the app does:

- Coordinates never change membership. Only `node move --to <space>` or `--root-canvas` does.
- `node update` geometry grows the node's Space and its ancestors in the same write; Spaces
  never shrink, other nodes stay where they are and membership stays unchanged.
- An explicit position that makes two sibling Spaces overlap is refused (`layout.would_overlap`,
  nothing changed, `next` offers a placement that works). `--allow-overlap` waives only that.
- A position inside a Space the node does not belong to, or a Space drawn over a node it does not
  own, is always refused.
- Automatic placement never refuses. When the Space is full it grows it and pushes neighbouring
  Spaces and nodes aside, as dragging in the app does; `pushed` lists what moved. A warning
  (`space_overlap`, `space_covers_node`) means the push could not clear an overlap. Sizes outside
  a kind's range are adjusted (`appliedFrame`).

## Move, group and tidy

```sh
opencove node move --node Progress --node Checklist --to Review
opencove node move --kind note --all --to Review --dry-run
opencove node copy Progress --to Review --title "Progress 2"
opencove space create --name "Ideas" --move Flow --move Beta
opencove space create --name "Review notes" --in Review --move Checklist
opencove space update --space Review --color green --grow 100 --dry-run
opencove space move --space Review --near @self
opencove canvas arrange --space Review --dry-run
```

`node move` keeps agents and terminals running, keeps a group's relative positions and grows the
destination. `node copy` copies a note, task, website, document or folder (content and color). `space create --move` groups nodes like Create Space in the app and pushes other
Spaces and nodes aside (`pushed`). `space update` changes only the boundary; `space move` moves
the Space with everything in it. `canvas arrange` is Arrange in the app; membership never changes.

## Several nodes at once

`node update`, `node move`, `node delete`, `agent stop` and `terminal stop` take one target,
repeated `--node`, or a filter (`--kind`, `--state`, `--title`, `--spawned-by`) confirmed with
`--all`. A filter covers your current Space unless `--space`, `--project` or `--root-canvas`.
Preview with `--dry-run`. The result has `changed` and `failed` counts and one row per node in
`results`; exit 1 if any row failed. Several nodes share only `--color`, `--width`, `--height`
and `--pinned`. States are listed by `opencove help selectors`.

```sh
opencove node update --kind task --state todo --color red --all --dry-run
opencove node delete --kind terminal --state exited --project @self --all --dry-run
```

## Notes, tasks and names

Read notes and tasks before changing them, and keep others' findings. `note append` adds text;
`note update` replaces it. `node convert` turns a note into a task in place. Claim a task with
`task claim` (an atomic hold, not a tag) in the task's Space; only the holder, an agent that
started it, an Operator-level agent or the user releases it. Finish with `ai_done`; `done` is for the user.

```sh
opencove note update Progress --text-file ./progress.md
opencove node convert --node Idea --kind task --dry-run
opencove task update Docs --priority high --tag docs
opencove task list --status todo --project @self
```

A nonblank `--title` on an agent or terminal pins its window name; omit it to keep automatic
titles. Rename later with `node update <node> --title`.

## Archive and remove

`space archive` is Archive in the app: it stops the sessions inside, removes the Space and its
nodes, and saves a record (`space list --archived`); it cannot be undone from the CLI. Git
worktrees stay unless `--delete-worktree`. `project remove` removes a project and stops its
sessions; files stay on disk. Both need the user's request, a `--dry-run` first, and
`--including-self` when they contain you. Agents cannot `project add`: the user adds projects.

## Give a delegated agent its own worktree

The project must be a Git repository with an initial commit, and the Space's directory must be
the repository root (a child created with `--in` inherits its parent's directory). Create the
Space, bind a worktree, then start the agent there:

```sh
opencove space create --name "Review work"
opencove worktree create --space space-123 --name review-work
opencove node create agent --space space-123 --title "Reviewer" --prompt "Review the login changes" --wait --read --timeout 10m
```

Use the ID the first command returns. For worktree create, --name is optional (default: the
Space's name); `--base <ref>` or `--branch <existing>` choose where it starts. A non-Git project
fails with exit 1, `worktree.not_a_git_repo` ("This directory is not a Git repository."); start
the agent only after the worktree exists.

```sh
opencove space get --space Review --git
opencove worktree rename-branch fix-login --space Review --dry-run
opencove worktree list
```

`space get --git` adds the branch, changed-file counts and pull request. `worktree
rename-branch` and `worktree archive` (removes only the worktree; the Space stays) act on the
Space's own worktree.

## Delegation limits

Agents and terminals that agents start share six live slots per creation tree. A node started
by the user has `lineageDepth` 1; each agent-created generation adds one, up to depth 3. A slot frees when a session ends, not when a turn
ends. `opencove whoami --tree` lists the occupants with their state.
