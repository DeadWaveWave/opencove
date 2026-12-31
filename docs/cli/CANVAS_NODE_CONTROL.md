# CLI Canvas Node Control

The CLI manages canvas nodes through the Control Surface. It is a client, not an owner: every
read and write goes through the `node.*`, `space.*` and `canvas.*` operations, never the database,
the renderer store or a runtime handle. Recipes for agents: `opencove skill canvas`; the CLI
reference: [README](README.md).

## Supported Node Kinds

`note`, `task`, `website`, `agent` and `terminal` can be listed, read, created, updated, moved and
deleted. `document` and `folder` windows are created from a path (`node create document <path>`,
`node create folder <path>`, like dropping a file or folder on the canvas; the path is relative to
the caller's working directory and must be inside an approved folder); `node get` shows
`data: {kind, path, uri[, rootPath]}`. A document window shows the file itself (text, images,
audio, video; PDF, office files and archives show a placeholder). A folder window is always named
after its directory and takes no `--title`. Image nodes cannot be created from the CLI.

`node update` changes note, task and website data. Agent and terminal nodes take a title,
geometry and colour only; their runtimes are managed by the `agent`, `terminal` and session
operations.

## Commands

Query:

```bash
opencove node list [--root-canvas | space locator] [--kind <kind>] [--state <state>] [--title <text>] [--spawned-by <selector>] [--full]
opencove node get --node <selector> [--space <selector>]
opencove search "<words>" [--kind <kind>] [--space <selector>]
```

Command:

```bash
opencove node create note [--root-canvas | space locator | --near <selector>] [--title <text>] [--text <text>] [--frame <json>] [--focus]
opencove node create task [--root-canvas | space locator | --near <selector>] --requirement <text> [--title <text>] [--priority <low|medium|high|urgent>] [--tag <tag>] [--frame <json>] [--focus]
opencove node create website [--root-canvas | space locator | --near <selector>] --url <url> [--title <text>] [--pinned] [--session-mode <shared|incognito|profile>] [--profile <id>] [--frame <json>] [--focus]
opencove node create agent [--root-canvas | space locator | --near <selector>] [--title <text>] [--prompt <text>] [--provider <id>] [--model <id>] [--full-access | --no-full-access] [--task <selector>] [--frame <json>] [--focus]
opencove node create terminal [--root-canvas | space locator | --near <selector>] [--title <text>] [--shell <path>] [--command <text>] [--profile <id>] [--frame <json>] [--focus]
opencove node create document <path> [--root-canvas | space locator | --near <selector>] [--title <text>]
opencove node create folder <path> [--root-canvas | space locator | --near <selector>]
opencove node update --node <selector>... [--title <text>] [kind data options] [--x <n>] [--y <n>] [--width <n>] [--height <n>] [--color <color|none|auto>] [--allow-overlap] [--dry-run]
opencove node update note --node <selector> [--title <text>] [--text <text>] [--frame <json>]
opencove node update task --node <selector> [--title <text>] [--requirement <text>] [--priority <low|medium|high|urgent>] [--status <todo|doing|ai_done|done>] [--tag <tag>] [--clear-tags] [--frame <json>]
opencove node update website --node <selector> [--title <text>] [--url <url>] [--pinned | --no-pinned] [--session-mode <shared|incognito|profile>] [--profile <id>] [--frame <json>]
opencove node update agent --node <selector> [--title <text>] [--frame <json>]
opencove node update terminal --node <selector> [--title <text>] [--frame <json>]
opencove node move --node <selector>... (--to <space selector> | --root-canvas | --near <node selector>) [--x <n> --y <n>] [--allow-overlap] [--dry-run]
opencove node convert --node <selector> [--title <text>] [--priority <priority>] [--status <status>] [--dry-run]
opencove node delete (--node <selector>... | --kind <kind> --all) [--space <selector>] [--dry-run] [--including-self]
opencove agent stop --node <selector>
opencove agent restart --node <selector> [--including-self] [--timeout <duration>]
opencove canvas focus <name>
opencove canvas focus node --node <id>
opencove canvas focus space [space locator]
opencove canvas arrange [--space <selector> | --project <selector>] [--dry-run]
```

`node update`, `node move`, `node delete`, `agent stop` and `terminal stop` share one selection of
several nodes (repeat `--node`, or a filter with `--all`); see `opencove help selectors` and the
[CLI reference](README.md#several-nodes-at-once).

Geometry: every `node create <kind>` and both `node update` forms accept `--x --y --width --height`
as the readable spelling of `--frame <json>`; using both spellings together is a usage error (exit 2).
`--allow-overlap` passes through to the layout guard below. `node update` (both forms) accepts
`--color <gray|red|orange|yellow|green|blue|purple|none|auto>`: `none` shows no label color, `auto`
follows the Space (`labelColorOverride: null`). `node get`/`update` report `node.labelColor` only when
the node overrides its Space color.

The kind-agnostic `node update --node <selector>` reads the node with `node get`, then sends the same
`node.update` payload as `node update <kind>`. Options of another kind are refused before anything is
written (exit 2), naming the options that apply to that kind. Agent and terminal nodes take no data
options. `node update <kind>` keeps working unchanged. With `--node`, `--kind` is a check: nothing
is changed unless every named node is of that kind (`node.unsupported_operation`, `"Spec" is a task,
not a note. Nothing was changed.`). `node.update` carries the kind, so the Worker refuses a node
that was converted since; among several nodes that one is a failed row and the others are written.
The filter form also sends what it selected with (see [Selection kept until the
write](#selection-kept-until-the-write)): a node that no longer matches is refused
(`Note "Draft A" is in another Space now. Nothing was changed.`) and is that target's failed row.

`node.update` returns `{changed, dryRun?, revision, node, previous?, warnings?}`. `previous` holds
what was replaced: only the fields the write changed (`title`, `frame`, `labelColor` (`null` =
followed the Space), `data.<field>`), with their values before the write, computed from the state
the write planned on; a dry run reports the same `previous`, and `changed: false` has none. It is
not a guaranteed restore: `titleWasAutomatic: true` means the old title was automatic and this
write pinned the new one, so writing the old title back pins it as well; an empty old title
cannot be written back; Space growth from a frame change is not reverted.

`--focus` on create is CLI orchestration: it calls `node.create`, then `canvas.focus`, and returns
the node result with the focus delivery metadata. A failed focus never rolls back the created node.
To show a new node, for example on the root canvas, use the create command's `--focus` or
`opencove canvas focus node --node <id>`.

`opencove canvas focus <name>` focuses the one node or Space with that exact name and adds
`target: {kind, id, name}` to the result. When several nodes and Spaces share the name it exits 6
(`N nodes and Spaces are named "X". Nothing was focused.`) with one `next` per candidate; when
none does it answers `node.not_found`. It runs only from its exact spelling, never from a guess.
`delivered: false` with warning `no_window` means no OpenCove window shows the project.

## Near placement (V1)

Recommend `--near @self` for agents creating helper notes, terminals or agents:

```sh
opencove node create note --near @self --text "Progress"
opencove node create terminal --near @self --title "Checks"
opencove node create agent --near @self --prompt "Review the tests"
```

The result's `placement` is `{near: {id, kind, name}, side, distance}`: `side` is `right`,
`below`, `left`, `above` or a diagonal (`below-right`, `below-left`, `above-right`,
`above-left`). When the side is diagonal or the node is more than 24 away, stderr says so:
`Notice: the space beside "Fix login" was taken; the node is below-right of it, 34 away.`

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
Inside a Space, when every candidate would make the Space grow into a neighbour, the node goes
beside the Space's content and the neighbours are pushed aside (see the layout guard below). On
the root canvas nothing is pushed. Missing Space rectangles use bounds derived from members and
child Spaces; only missing target/ancestor rectangles are seeded during insertion. Empty
unrelated Spaces with no rectangle are ignored. Near is an anchor preference, not a distance
guarantee.

The CLI requires `features.nodeNearPlacementV1 === true`, including through `api call`.
Unsupported Workers fail with `cli.unsupported` (exit 5) and an upgrade hint, without creation.
The Worker revalidates the reference and target on each CAS attempt; missing references return
`node.not_found`. Target identity changes fail with existing cleanup and no relaunch.
References resolve only on the connected Worker; no origin fallback or automatic remote routing.
Reference selection does not change authenticated creator identity, grants or runtime restrictions.
Only the final frame and membership persist, with no continuing near relationship.

## Space Locator

The CLI turns locator options into a request; the Worker resolves them.

```bash
--space <selector>
--space-name <name>
--project <selector>
--worker <endpointId-or-display-name> --branch <branch>
--worker <endpointId-or-display-name> --path <absolute-path>
```

- One locator mode per request. `--project` narrows `--space-name`, `--worker --branch` and
  `--worker --path`.
- A match must be unique: none is `space.not_found`, several are ambiguous (exit 6).
- The CLI never infers the Space from the working directory, branch, mount or worktree.

## Root canvas and defaults

`--root-canvas` places a new node on the project canvas, outside every Space. `--project` picks
the project; inside OpenCove it defaults to the caller's project, outside OpenCove it is required.
It cannot be combined with `--space`, `--space-name`, `--worker`, `--branch` or `--path`.

```sh
opencove node create note --root-canvas --project project-123 --text "Canvas note" --focus
opencove node list --root-canvas --project project-123
```

Inside OpenCove, `node create` without a target uses the caller's current membership: inside a
Space it creates there, outside every Space on the root canvas. A terminal moved after it started
uses its new membership; failing to read the caller is an error, never a silent default to root.
An explicit `--project` alone does not choose root: add a Space or `--root-canvas`.

Lists cover the caller's current Space; outside every Space they cover the caller's project.
`--root-canvas` lists only nodes with `spaceId: null`. Results carry `scope` and `elsewhere`.

Without x/y, root creation inside OpenCove searches next to the caller (to the right of its Space,
or of its node when it is outside every Space), avoiding existing nodes and Space rectangles. A
caller node in another project, or a caller outside OpenCove, starts the search at the canvas
origin. A session whose node was deleted gets `node.not_found`. This is a best effort, not a
visibility guarantee; use `--focus`. A size-only `--frame` still places automatically; explicit
x/y place the node exactly there. A root agent or terminal starts in the project's default mount
(the first one), as in the app; its endpoint has to be reachable, and there is no fallback to
another. A project without mounts uses its own folder, and needs a mount when it has none. Root
nodes have `spaceId: null`.

## Control Surface Contracts

Operation ids:

- `node.list`
- `node.get`
- `node.create`
- `node.update`
- `node.move`
- `node.delete`
- `canvas.focus`

DTO definitions:

- `src/shared/contracts/dto/nodeControl.ts`

Handlers:

- `src/app/main/controlSurface/handlers/nodeControlHandlers.ts`

Use cases:

- `src/contexts/workspace/application/nodeControl/*`

## Frame results

`node update --frame` (or `--x/--y/--width/--height`) grows the node's Space and ancestors with padding in the same update, without shrinking boundaries, moving other nodes or changing membership. Coordinates never change membership: growth that would make the Space newly overlap a sibling Space is refused with `layout.would_overlap` unless `--allow-overlap` is passed, and coordinates inside a Space the node does not belong to (also for a root-canvas node) are refused with `inside_other_space` at all times. Use `node move` to change Space.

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
  "allowOverlap": true, "dryRun": true,      // all optional except nodeIds and to
  "expectedKinds": ["note"], "expectedState": "done", "expectedTitles": ["Draft A"],
  "expectedSpaceIds": ["space-123", null] }  // optional: what the caller selected by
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
- Every target must still match the `expected…` fields on the snapshot the move writes on
  (re-checked on every replay); one that does not refuses the whole move with
  `node.unsupported_operation` and nothing moves (see [Selection kept until the
  write](#selection-kept-until-the-write)).
- Already in the destination with no placement: success with `changed: false` and no write.
  `dryRun` returns the planned result and writes nothing. Otherwise the request is one CAS write.
- Result: `{changed, dryRun, revision, projectId, spaceId, nodes: [{id, kind, title, fromSpaceId,
  spaceId, frame, changed}], pushed, warnings}`; `pushed` lists what the move pushed aside (a dry
  run lists what it would push).

The CLI `node move` requires the operation in the Worker catalog (older Worker: exit 5 before any
write). `--to` takes a Space selector, `--root-canvas` the root canvas, `--node` repeats. A named node cannot be combined with the filters `--state`, `--all`, `--title` and `--spawned-by` (`Cannot use --node and --title together`); with `--node`, `--kind` is a check: nothing moves unless every named node is of that kind (`node.unsupported_operation`, `"Plan" is a task, not a note. Nothing was changed.`). `--near` names a node in the destination: it is looked up in `--to` (in the whole project when only `--near` is given), never in `--space`, which says where the nodes to move are. `--space` without a destination is refused, and the corrected command in `next` (`--to` in its place, `--project` kept) is a preview, since it looks the nodes up without `--space`. The kinds the caller named travel with the request as `expectedKinds`, so a node converted between the lookup and the write is refused by the Worker and nothing moves; the filter form also sends its `--state`, `--title` and the Space it looked in.

## Deleting nodes (`node.delete`)

`node.delete` (command, class canvas, grant policy `allow`) removes 1–50 nodes in one CAS write:

```jsonc
{ "nodeIds": ["node-123", "node-456"],   // or the original { "nodeId": "node-123" }
  "dryRun": true, "includingSelf": true,  // both optional
  "expectedKinds": ["task"], "expectedState": "done", "expectedTitles": ["Fix login"],
  "expectedSpaceIds": ["space-123"] }     // optional: what the caller selected by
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
- A target that no longer matches the `expected…` fields on the snapshot the delete writes on is a
  failed row (`ok: false`, `error: {code: "node.unsupported_operation", reason, message}`, for
  example `Task "Fix login" is todo now, not done. It was not deleted.`); the others are deleted.
  The single `nodeId` form refuses and changes nothing. See [Selection kept until the
  write](#selection-kept-until-the-write).
- A set containing the session grant's own node is refused with `common.invalid_input`
  (`details.reason: "including_self_required"`) and nothing changes, unless `includingSelf`.
- `dryRun` writes nothing and reports `requiresIncludingSelf`.
- Result: `{changed: n, failed: n, dryRun, requiresIncludingSelf, revision, results: [{target, ok,
  changed, node: {id, kind, title, projectId, spaceId, frame, labelColor?, runningSession,
  linkedTaskId, linkedAgentNodeId, data?}, runtimeCleanup, error?}], warnings}`; the `nodeId` form
  also returns `nodeId`, `projectId`, `spaceId` and `runtimeCleanup`. `node.data` is the removed
  content as `node get` shows it, for note, task, website, document and folder rows (also in a dry
  run); `frame` is where it stood and `labelColor` is present when it overrode its Space's color.
  With them `node create <kind> --space <spaceId> --title … --frame '<frame json>'` and
  `node update --color` put it back by hand as a new node with a new ID (there is no undo); agent
  and terminal rows have no `data` (a session cannot return).
- Image assets stay on disk: the canvas image store is owned by the desktop process
  (`workspace:delete-canvas-image`), not by the Worker.

CLI: `node delete --node <selector>…` (repeatable) or the filter form
`node delete --kind <kind> [--state <state>] [--space <selector>|--project <selector>] --all`, with
`--dry-run` and `--including-self`; the filters are `--kind`, `--state`, `--title`, `--spawned-by` and
`--root-canvas`. The filter form needs `--all` (without it the answer keeps the caller's scope in
`next`); its scope is the caller's current Space (the root canvas for a caller outside every Space, never
the whole project) unless `--space`, `--project` or `--root-canvas`
is given (a filter never widens it: `--spawned-by` selects within that scope), and `elsewhere > 0`
adds the same command for the whole project to `next`, always as `--project "@self" --dry-run` (also when the caller ran without a preview; for `node move` the suggestion keeps `--root-canvas`, the destination). Rows already committed are always printed; after a failure the rest are `…_not_sent` rows,
and the exit code is the first failed row's own. Matches are written 50
per request; self-protection is checked across all batches before the first write. With `--node`, `--kind` is an assertion: nothing is deleted unless every named node is of that kind (`node.unsupported_operation`, for example `"Fix login" is a task, not a note. Nothing was changed.`, with `next` `node list --kind …` and `node get --node …`). The kinds named with `--kind` are sent as `expectedKinds`, so the Worker refuses a node that was converted after the CLI read it; the filter form also sends its `--state`, `--title` and the Space it looked in, so a node moved, reopened or renamed after the CLI listed it is kept and reported. The kind shortcuts (`note rm`, `task rm`, `terminal rm`, …) carry their kind, so `note rm Report` never deletes a task named Report; the guesses that land on `node update`, `node move`, `node delete` and `node copy` (`note rename`, `note move`, `note duplicate`, `terminal close --all`) carry it the same way, in the singular or the plural and in either word order (`terminals close --all`, `close terminals --all`): one intent, however it is spelled, acts on one kind. Exit 1 when any
target failed. `agent stop` accepts `--including-self` for the caller's own agent window.

### Selection kept until the write

A set write selects its targets in the CLI (`node.list` and the filters), then names them by ID.
Rule: when the write commits, every target must still match what the caller's filter and scope
selected; a target that no longer matches is not written and is reported. `node delete`,
`node move`, `node update` and `agent stop` (which closes through `node.delete`) send:

| Field | Sent when | A target is refused when |
| --- | --- | --- |
| `expectedKinds` | `--kind` (`agent stop`: `agent`) | it is of another kind (`unexpected_kind`) |
| `expectedState` | `--state` | its state (the `--state` words of its kind) differs (`unexpected_state`) |
| `expectedTitles` | `--title` | its title is none of them, any case (`unexpected_title`) |
| `expectedSpaceIds` | the filter looked in one Space or on the root canvas, not with `--project` | it is in another Space or on the root canvas (`unexpected_space`; `null` is the root canvas) |

With `--node` only `expectedKinds` is sent. The Worker reads state and title with the same code the
CLI filters use (`src/shared/contracts/dto/nodeTargetMatch.ts`), checks in the order kind, Space,
state, title, and answers `node.unsupported_operation` with `details: {reason, nodeId, kind,
<current>, <expected>}` (for example `{reason: "unexpected_state", nodeId, kind: "task", state:
"todo", expectedState: "done"}`). The sentence names the node by kind and title and what it is now:
`Note "Draft A" is in another Space now.`, `… is on the root canvas now.`, `Task "Fix login" is todo
now, not done.`, `Note "Draft A" is titled "Final" now.`, followed by `It was not deleted.` (a row of
a several-node delete) or `Nothing was changed.` (a move, an update, a one-node delete).

`terminal stop` sends `session.stopNode` per terminal, which is bound to the session it read
(`sessionId`) and takes these fields too: a terminal renamed or moved after the listing is refused
(`Nothing was changed.`, a failed row) and its process keeps running. `session.stopNode` of 0.6.0 and
0.7.0 does not read them, so a Worker that does not advertise `controlSurfaceInputsV3` is sent the
stop without them: the selection was checked when it was read. Whether the Worker advertises it is
itself read before the stop: when that read gets no answer, the stop is not sent.

In the CLI a refused row keeps the Worker's sentence and adds `error.reason` (`node delete`,
`node update`, `agent stop`); `node move` moves all of its targets or none. A refusal of the whole
command prints the sentence as `message`, a hint per reason (for example `The node changed state
after this command selected it. Read it with the next command.`) and `next`
`opencove node get --node <id>`.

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
- A Space is never drawn over a node it does not own: `layout.would_overlap` with reason
  `covers_node`.
- `allowOverlap: true` (`--allow-overlap`) waives only a new overlap between sibling Spaces and
  reports `warnings: ["space_overlap"]`; `inside_other_space`, `outside_destination` and
  `covers_node` are never waived.
- Automatic placement (create without x/y, `--near`, `terminal run`, `task run`, `node convert`,
  node move without `at`, space move with `--near` or a plain `--to`/`--root-canvas`, top-level
  `space create`) never refuses. Into a Space it tries, in order: a free slot inside the Space;
  the nearest slot outside whose growth covers no other Space and no node outside the Space; then,
  as dragging in the app does, it puts the node beside the Space's content, grows the Space and
  pushes the neighbouring Spaces (with everything in them) and loose nodes aside. The result lists
  what moved in `pushed: [{id, kind, title, from, to}]` (`kind` is `space` or `node`; a pushed
  Space's members move with it and are not listed; empty when nothing moved): on
  `node create <kind>`, `terminal run`, `task run`, `node move` (also a dry run) and
  `node convert`. `warnings` (`space_overlap`, `space_covers_node`) now means the push could not
  clear an overlap, which is rare. On a canvas of more than 200 groups (Spaces plus nodes outside
  every Space) placement does not rank slots or push: it takes the plain slot, the Space grows
  toward free canvas, and the warnings report what it could not avoid. Plugin windows (`plugin open`) keep the earlier rule: their
  Space grows and nothing is pushed. `node.create`/`node.update` results carry `warnings` only when
  non-empty.
- A refused `node create` with coordinates names the Spaces, ends "Nothing was created.", and
  `next` holds the same command without coordinates (automatic placement), then in the Space the
  coordinates pointed into, then (sibling overlap only) with `--allow-overlap`.

A node selected with `--space S` that lives elsewhere answers `node.not_found` naming its real
container. A read is offered again on the match. A write is shown first: `next` holds
`opencove node get --node <id>` and, when the command has `--dry-run`, the caller's command on that
node as a preview; the same holds when only a similar title exists or the title was found outside
the project that was searched. A create whose Space name exists only in another project gets reads.

Canvas numbers have one domain (`canvasDomain.ts`): a coordinate (`x`, `y`) is at most ±10,000,000
and a width, height, offset (`--by`) or `--grow` at most 1,000,000. A value outside it is refused
with `common.invalid_input`, naming the field and the limit, before anything is planned; a test
walks every operation's input schema and fails on a geometry field without bounds or without a
type. A write whose changed Space or node would end with an edge beyond ±10,000,000 (repeated
grows or moves add up) is refused with reason `outside_canvas_domain`. The planners that search
or allocate over canvas units (grow, corners, the arrange grid, at most 64 columns) also end for
any finite input; an arrange too large for the grid is refused with reason `arrange_too_large`.

`node copy` keeps the source's label color, and a website copy keeps its pin, session mode and profile; the result shows the copy with its color. `node copy --kind <kind>` copies the node only if it is of that kind (`"Report" is a task, not a note. Nothing was changed.`), which is how a copy asked by kind (`note copy Report`, `notes duplicate Report`) never copies a same-named node of another kind. `node copy --dry-run` is answered by the CLI after it read the source: `node.create` has no dry
run, so the result says `workerChecked: false` and the sentence says that the Worker did not
check the copy: access, the destination and placement are checked by the real copy.

## Arranging a canvas (`canvas arrange`)

`opencove canvas arrange [--space <selector> | --project <selector>] [--dry-run]` runs the same
layout as Arrange in the GUI for a project's root canvas (default: the caller's project) or one
Space; membership never changes. Windows are packed row by row in the order of where they are now
(top edge first, then left edge), notes before tasks, agents and terminals, not by name or creation
order, as the app's Arrange does. When a Space cannot grow inside its parent it keeps its size
and is arranged within it (`Notice: there is no room to grow the Space inside its parent, so it
kept its size and was arranged within it.`); when its content does not fit that size nothing is
arranged (`… and its content does not fit its size, so nothing was arranged.`). A dry run
reports the same. Collapsed windows are arranged as cards, one block per container, the same way
as in the app; they keep their window size for when they are expanded. A child Space is never left
outside its parent: arranging a
Space packs its child Spaces first, each as one unresized block moved with everything in it, then
its own windows; arranging the canvas moves each top-level Space whole (its inside kept, only
shifted). A child that grows when arranged makes room in its parent (the parent's other content
is pushed aside, the parent and its ancestors grow); with no room it keeps its size and warns
`space_no_room`. Arrange fits each arranged Space around its content, so room added with
`space update --grow` is given back. Stderr says in one sentence what moved, naming at most
three windows: `Arranged Space "Review": moved 6 nodes ("Scratch", "Update deps", "Docs" and 3
more) and 2 Spaces; Space "Review" changed 2412×1544 → 2148×1084.`, or `Space "Review" is
already arranged. Nothing was changed.`; a dry run says the same as `Dry run: would move …; Space
"Review" would change …. Nothing was changed.` (`-q` keeps these lines). `-o table` lists each Space
or window that moves or changes size (KIND, TITLE, FROM, TO, SIZE), in a dry run too. A top-level Space that grows may then overlap a sibling Space or a node it
does not hold; that is allowed, as in the app, and reported: `warnings` gains `space_overlap` or
`space_covers_node`, `overlaps` lists `{spaceId, spaceName, parentSpaceId, with: {kind, id, name}}`,
and stderr names the arrange that separates them. The result follows the other canvas commands:
`{changed, revision, projectId, spaceId, dryRun, moved: {nodes, spaces}, nodes, spaces, warnings}`
(`moved` counts what moves), where `nodes` lists only
the windows whose frame changes, as `{id, kind, title, from, to, changed}`. With `--dry-run`,
`changed` (top level and per node) says what WOULD change and nothing is written; it is `false`
only when the canvas is already arranged. `spaces` lists Spaces whose boundary changes as
`{spaceId, name, rect, from, to}`. Example
(dry run):
`{"changed":true,"revision":8,"projectId":"project-123","spaceId":null,"dryRun":true,"nodes":[{"id":"node-123","kind":"note","title":"Progress","from":{"x":13,"y":7,"width":300,"height":200},"to":{"x":0,"y":0,"width":240,"height":160},"changed":true}],"spaces":[],"warnings":[]}`.

## Node Semantics

- Note: text defaults to empty; update changes title, text and frame. `node create note --title`
  fixes the title as a rename in the app does.
- Task: create needs `requirement`; priority defaults to `medium`; `--tag` repeats; update changes
  title, requirement, priority, status, tags and frame. Task frames are clamped to width 220–360
  and height 260–520; results keep `node.frame` and add `appliedFrame` and `frameAdjusted` (only
  explicitly supplied components count as adjusted) with one stderr notice.
- Website: create needs `url`; `sessionMode` defaults to `shared`. Starting the live page is not
  part of the durable node; the Control Surface returns no window handle.
- Agent: create launches the runtime through the session launch path first; a failed launch
  persists nothing, and a failed write kills the started session on a best-effort basis.
  `--task <selector>` links the new agent to an existing task in the same Space (root agents link
  root tasks only); the Worker rechecks it and commits the agent node, `agent.taskId`, the task's
  `linkedAgentNodeId`, `status: doing`, `updatedAt` and `lastRunAt` in one write. A task whose
  linked agent still exists is refused; a stale link to a deleted agent is replaced. An agent
  started for a task is titled `<provider> · <task title>`. `--full-access` / `--no-full-access`
  choose Full Access for that agent and its restarts (stored on the node, used by relaunch, resume
  and app-restart recovery); omitted, the agent follows Settings. `node update` cannot change it.
- Terminal: create spawns through `pty.spawn` or `pty.spawnInMount`; `command` runs in the given
  or default shell; a failed spawn persists nothing (`terminal.spawn_failed`, "…could not be
  started; nothing was created.", retryable). A `command` that ends at once did start: the node is
  created and reads as exited with its exit code.
- Names: a nonblank `--title` on create fixes the name; omitted or blank keeps automatic titles.
  A rename needs a nonblank title, is trimmed and shown literally (a provider prefix you type is
  kept), and can come with a frame; a frame-only update keeps the name. Fixed names are stored by
  the Worker and win over automatic titles.
- `agent stop` is Close in the app; see [Agent replies and waiting](AGENT_READ_WAIT.md#stopping-and-naming).
- Delete removes the durable node and its Space membership, records the linked task's agent
  session like Close does, and stops agent, terminal and website runtimes on a best-effort basis.
- Focus publishes a sync event; with no connected canvas window it returns `delivered: false` and
  writes no durable viewport.

## Restarting an agent (`agent.reload`)

`agent restart` does what the agent header's Reload session button does; it adds a trigger, not a
second relaunch path. Relaunch and node-to-session binding stay owned by the window that shows the
agent (`useAgentNodeLifecycle.reloadAgentNode`), so the Worker cannot restart an agent by itself:

1. `agent.reload` (command, class `runtime`) checks the target and the caller, then broadcasts the
   sync event `agent.reload_requested {requestId, projectId, nodeId}` to every connected window.
2. A window claims the request with `agent.reload.claim` (class `internal`) only when its mounted
   canvas shows that project and holds the agent node. It never switches the user's project.
3. The Worker grants each `requestId` once (`WindowIntentRequests`: the request leaves a map exactly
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
- The window refused or could not start it: the CLI repeats the sentence the window shows. A folder
  outside the location the agent would start in is refused before the running session is ended. After
  such a refusal the window says "The agent was not reloaded" and that its session goes on.
- No new session before `--timeout` (default 30 s, 1 s to 10 m): `agent.restart_unconfirmed`,
  exit 124, with "Do not repeat agent restart" and `next: ["opencove node get --node <id> --fields
  sessionId"]`. The CLI never resends the request. The same answer follows when the window does not know
  whether the agent restarted, because a request of the reload got no answer.
- Only `agent` nodes (`node.unsupported_operation`, reason `not_agent`). An older Worker without
  `agent.reload` fails with exit 5 before any request.
- At most 4 restarts per caller, and 32 in total, wait for a window at once; beyond that
  `common.unavailable` with `window_requests_per_caller_full` (see
  [Websites](WEBSITE.md#results-and-errors) for the shared wording).

Session grants: a Collaborator may restart agents its own creation tree started (recorded lineage,
as `terminal send` uses); an Operator may restart any agent, as a person can with the button. A
terminal the person opened (no creation record, known to run no agent) keeps the person's power
and may restart any agent in its project; the same exemption applies to `agent stop`,
`terminal stop`, `node delete` and `space archive` of running sessions.
Restarting the caller's own agent ends the turn that asked, so it is refused (`common.invalid_input`,
reason `including_self_required`, exit 2) unless `--including-self` is passed.

## Finding things (`search`)

`opencove search "<words>"` is composed in the CLI from existing reads (`project.list`,
`space.list`, `node.list`, plus one `node.get` per note unless `--kind` excludes notes). It reads
the query as words (a quoted phrase inside it is one word) and matches them case-insensitively in
titles, note text, task requirements and tags, website URLs, terminal commands, file paths and
Space names. Matches are ranked by how many distinct words they contain, title hits first; a match
missing some words lists the ones it has in `terms`, and `fullMatches` counts the matches that
have every word. It covers the whole project unless `--project` picks another or `--space` keeps one
Space and its child Spaces; `scope` says which. Result: `{query, scope, fullMatches, total,
truncated, matches: [{type, id, kind, title, spaceId, spaceName, field, snippet, terms?}]}`;
snippets are at most 80 characters; 20 matches by default (`--limit`, `--full`). No match exits 0
and says what was searched (`searched: {fields, terms}`); an empty `--space` search adds `next`
with the same search over the whole project.

## Converting a note into a task (`node.convert`)

`opencove node convert --node <note> [--title <text>] [--priority <priority>] [--status <status>] [--dry-run]`
sends one `node.convert` (class `canvas`), one write, matching the GUI's "Convert to Task": the node
keeps its ID, Space, position and label colour; the trimmed note text becomes the requirement; the
title is `--title`, else the note's own title, else the first 24 characters of the text (`...`
appended when longer). The window takes the default task size and its Space grows to fit (a
neighbours in the way are pushed aside as for any automatic placement). Status and priority
default to `todo` and `medium`. An empty note or a node of another kind is refused. A node that is
already a task returns `changed: false`; a different `--title`, `--priority` or `--status` is
refused with the `node update` command in `next`. Result: `{changed, dryRun, revision, from, node,
pushed, warnings}`.

## Task agent sessions

`node get` on a task includes `data.agentSessions`: the sessions recorded when a linked agent
closed, newest first, as `{ id, provider, sessionId, model, directory, startedAt, lastRunAt,
endedAt, exitCode, status }`; an agent's terminal gets `resumable: true|false` in place of
`sessionId` (see [Agent access](AGENT_ACCESS.md#resume-ids-stay-with-the-person)). The recorded
prompt is never returned. `task list` stays compact;
`task list --full` reads each task and adds `data.agentSessions`.

## Invariants

1. A query changes no state and never moves the viewport.
2. A node belongs to at most one Space.
3. After a mutation, `space.nodeIds` references existing nodes only.
4. A node's kind matches its kind-specific payload.
5. An ambiguous Space locator fails.
6. Focus never overwrites the durable viewport.
7. Agent and terminal runtime interaction is never expressed through `node.update`.
8. Coordinates never change membership; only `node.move` changes which Space a node belongs to.
9. A write with explicit geometry never puts a node inside a Space it does not belong to and never
   draws a Space over a node it does not own; it creates a new sibling-Space overlap only with
   `allowOverlap`. Automatic placement that cannot avoid an overlap reports a warning.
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

stdout is the node result JSON (for example `node` and `revision`) with no envelope; failures exit
non-zero with a JSON error on stderr. See [CLI output](OUTPUT.md). Long text takes `--text-file`,
`--requirement-file` or `--prompt-file`; `-` reads stdin.

Node selectors also accept `--space <selector>` for names and prefixes. Exact IDs
retain precedence; ambiguous names are refused with space names and note previews.
Lists accept `--limit <n>` and report cut-list totals in `truncated`; see the
[selector guide](CONNECTION.md#selecting-nodes-across-spaces).

## Creation lineage and parent selectors

`@parent`, `--spawned-by` and the lineage fields (`spawnedBy`, `lineageDepth`, `lineageStatus`)
are described in [Lineage](LINEAGE.md). A node started by the user has `lineageDepth` 1; each
agent-created generation adds one.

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
