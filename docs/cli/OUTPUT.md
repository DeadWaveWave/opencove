# CLI output

Conventions shared by every command: results, errors, list caps and quiet output. The
short version is `opencove help output` and `opencove help errors`; the
[CLI reference](README.md#conventions) has the summary.

## Errors and safe retries

Every JSON error is written to stderr as `{error: {code, message, hint?, next?, retryable,
candidates?, details?}}`; stdout stays empty (`agent delivery`, `terminal run --wait` and `terminal wait`
print their result even when they exit 1). `next` lists complete commands to run
as written, the most likely first; a redirect to a destructive command offers its `--dry-run`
form first. `next` commands are quoted for the caller's shell: POSIX by default, PowerShell on
Windows outside Git Bash; `OPENCOVE_SHELL=posix` or `OPENCOVE_SHELL=powershell` overrides the
choice. Commands quoted inside prose (`hint`, `message`) stay POSIX. Exit codes are unchanged. On a TTY,
errors and candidate rows are readable text; `-o json` forces JSON. TTY candidate fields escape control characters (including
line breaks); JSON preserves their original values.

`retryable: true` means running the same command again is safe and can succeed.
Retryability defaults to false. The closed allowlist in
`src/app/cli/core/errorPresentation.ts` requires an exact code **and** structured
reason. A bare code, an absent/unknown reason, and all unlisted combinations are
false, including errors from older Workers without an audited reason.

| Code                    | Required details.reason | Why the unchanged command can succeed later                                             |
| ----------------------- | ----------------------- | --------------------------------------------------------------------------------------- |
| `context.unreachable`   | `connection_refused`    | A read connection was refused (structured ECONNREFUSED); the Worker can start listening |
| `worker.unavailable`    | `connection_refused`    | A resolved endpoint's read-only ping was refused; its Worker can start listening        |
| `transport.timeout`     | `read_timeout`          | A query exceeded its request budget; the next read can complete within that budget      |
| `agent.wait_timeout`    | `wait_timeout`          | A read-only observation budget expired; the target can meet the condition later         |
| `terminal.wait_timeout` | `wait_timeout`          | A read-only observation budget expired; the terminal can print or exit later            |
| All other combinations  | Any, missing or unknown | Not established as safely retryable                                                     |

A wait timeout is retryable only when the command only waited: `terminal wait` and `agent wait`
time out with `retryable: true`; `terminal send --until` and `terminal run --wait|--until` time out
with `retryable: false`, since running them again types or starts again. Their `next` is the
`terminal wait …` that continues the wait.

An unregistered Worker selector returns `worker.unavailable` with
`reason: "worker_not_found"`; a missing endpoint ID returns it with
`reason: "endpoint_not_found"`. A registered endpoint without a resolved connection
returns `reason: "endpoint_connection_unavailable"`. All three are non-retryable;
use `opencove endpoint list` to inspect registered targets. Generic remote failures
without verified refusal use `reason: "connection_failed"` and also remain false.

The Worker's own verdict wins when it says yes: an error whose Worker descriptor carries
`details.retryable: true` (for example an `agent.*` prompt refusal where nothing was pasted
or submitted) prints `retryable: true`, even after a mutation dispatch. Compatibility note: the
envelope no longer repeats `details.retryable`; read the top-level `retryable` instead.

Otherwise, a mutation dispatch makes the whole command non-retryable, including generic
`api call` mutations. Unknown delivery outcomes, attempted paste or attempted
submission also force `false`. An audited connection refusal on a read can be retried; missing profile
records alone do not establish a transient failure. A timeout after dispatch does not establish that a write failed.
Never resend a prompt to recover a delivery result or reply.

Ambiguity errors and not-found suggestions expose `error.candidates`. Each node
candidate includes `id`, `kind` and `title`; Space/profile candidates retain their
locator fields and add a stable `id` and `kind`. Existing `details.candidates` is
retained for compatibility and deprecated: new consumers should read
`error.candidates`. Profile ambiguity retains its legacy details array.

## Compact lists

`node list` and `agent list` show at most 50 rows by default. Their rows can include
node content summaries, run-state and turn metadata; 120 nodes can fill many
screens. `project list` and `space list` remain unlimited: they are navigation
catalogs, and Space lists already omit node objects by default. Other lists keep
their existing explicit `--limit` behavior. This includes endpoint/mount/worktree
navigation, filesystem entries, plugin lists/source repositories/windows, Worker
status rows and the offline `api ops` catalog; use its domain/search filters for a
compact view. Wait results and context are observations of selected targets, not
capped discovery lists.

- `--full` removes the default cap. An explicit `--limit <n>` takes precedence;
  `--limit 0` means all results.
- Truncated node/agent JSON envelopes add `truncated: true` and `total` (the count
  after scope/kind/state filters, before the display cap). Complete lists omit both.
  These replace the older `truncated: {nodes: n}` / `{agents: n}` totals for these
  two dedicated commands. Other commands keep their existing envelope shapes.
- Exactly one stderr notice states the omitted count and how to see everything.
  `--fields` and `-o table` use the same cap and notice; tables keep their text shape.
- Worker order is preserved. The cap introduces no sorting, proximity heuristic
  or pagination. Order is deterministic for the same returned snapshot, but may
  change as the canvas or run registry changes.
- Internal lists used by selectors, context and task links remain complete.
  Explicit node targets (get, read, wait) receive no default cap.

```sh
opencove node list --fields id,title
opencove node list --full --fields id,title
opencove agent list --limit 100 -o table
```

`task list`, `note list`, `website list` and `terminal list` print compact rows (`task`: id,
title, space, status, priority, tags, agent; `note`: id, title, space, preview, chars;
`website`: id, title, space, url, pinned; `terminal`: id, title, space, state, exitCode,
command). `--full`, `--fields` and `-o table` read the full node rows. `node list` rows for
notes carry `data.preview` (the first line, at most 80 characters) and `data.chars`, never the
text; read the text with `note get`. Lists take no `--all`; a `--fields` name the rows do not
have gets a suggested alias or a notice listing the fields they do have. A kind's content field
may be named without `data.` (`--fields title,text` reads `data.text`; the result keeps it under
`data`), and a node row without a requested field such as `status` answers with its own
`data.status` when it has one.

`--limit <n>` caps each top-level output list after filtering and projection; it never limits
selector lookup or changes the request. A cut object-shaped list keeps its envelope and adds
totals (for example `"truncated": {"projects": 4}`); a cut bare array such as `api ops` stays an
array and writes one stderr notice (`Showing 20 of 145 operations; use --limit 0 for all.`).
Tables cap rows the same way. Nested node data is not truncated.

`space list` and `space get` share row fields: id, name, directoryPath, targetMountId,
parentSpaceId, boundary, rect (`{x, y, width, height}` or null), sortOrder, nodeIds, projectId
and nodeCount. `space get` includes nodes; `space list` omits them unless asked with
`--fields nodes` or `--fields id,name,nodes.id`. `space list --archived` lists archive records
`{projectId, records: [{id, spaceId, name, archivedAt, nodes, closed, branch, pullRequest}]}`.
Node content paths are `data.text` (notes), `data.requirement`, `data.status`,
`data.priority`, `data.tags` (tasks) and `data.url` (websites). A declared field that a returned
node kind lacks writes one stderr notice and leaves stdout as projected JSON.

## Terminal reads

`agent read --screen` works for both plain terminals and agent windows; `terminal read`
uses the same rendering but joins the rows a long line wrapped into (see
[Terminals](TERMINAL.md)). `agent read --screen` returns
only visible rows, defaulting to the last 40 non-padding rows. `--scrollback`
returns retained normal-buffer history plus the screen, defaulting to the last
200 rows; `--lines` accepts 1–5000 in this mode. Both use the same ANSI-free
rendering, preserve cursor spacing and wide characters, and trim trailing blank
rows before taking the tail. JSON has `{nodeId, sessionId, lines}`; plain text is
the default. An active alternate screen has no scrollback and returns its current
rows only. This is retained live terminal history, not a durable conversation log;
history cleared by the terminal or lost at session replacement is unavailable.

`--screen` and `--scrollback` conflict with each other and with `--last`/`--turn`.
`--lines` requires one of the screen modes. Reading never sends input.

```sh
opencove agent read --node "Shell" --screen --lines 20
opencove agent read --node "Reviewer" --scrollback --lines 500 -o json
```

## Creation identifiers

`node create <kind> -q` (or `--quiet`) prints only the new node ID and a newline.
`worktree create -q` prints the worktree path: Git worktrees have no separate ID.
Quiet output conflicts with `--fields` and `-o`, including `-o json`, before any
connection or mutation. Errors retain stderr and nonzero exit codes. Notices
remain on stderr. `space create -q` and `project add -q` print the new ID too.

## Standalone sessions and runtime creation

A standalone `session run-agent --space <selector>` keeps its session-bound
interact grant, project/Space identity, connection and CLI shims. It creates no
canvas node: OPENCOVE_NODE_ID is absent; whoami reports nodeId: null and context
reports self.nodeId: null and self.node: null. Use explicit --node targets for
node operations and --space for node list/create. Node @self and implicit
node-based placement fail with these options in the recovery hint. Space/project
@self remain available when the session has that scope. Exit, kill and Worker
shutdown revoke the grant; a rejected token never falls back to a profile's admin
credential. Only user authority can start a standalone session. Its grant retains non-runtime
abilities, including notes, but cannot create agent or terminal runtimes. Ask the user to start
an agent on the canvas for runtime delegation.


Grant runtime creation uses `node create agent|terminal`, with `boundedAgentSpawningV1`
negotiated from authenticated `system.whoami` and `system.capabilities`. Missing support exits 5
before mutation; user bearer launches and non-runtime commands do not require it. The Worker also
enforces policy `s1d-v5` and later for older clients. Raw grant spawning exits 4 with node-create guidance.
Depth greater than 3 returns `agent.spawn_depth_limit`; six occupied descendants return
`agent.spawn_concurrency_limit`. Both exit 1 with `retryable:false`. Agent and terminal runtimes
share the tree budget across projects and Spaces. Finishing a turn does not release a slot;
a session must exit or be stopped. Human launches, task Run and recovery are exempt.

## Task and note mutations

`task claim` and `task release` return `{revision, node, changed, status: {from, to}}`; a claim
for another agent adds `notified: false` and `agent: {id, title}`. `--fields` projects task detail
fields under `node` and accepts `revision`, `changed`, `status.from`, `status.to`, `notified`,
`agent.id` and `agent.title` as envelope fields (`status` alone is the task's own status). `note append` returns `{revision, changed, nodeId, appendedBytes, totalBytes}`;
`appendedBytes` includes the two-newline separator when the note was nonempty.
All three support `--pretty`, emit newline-terminated JSON and leave stdout empty
on failure. See [task workflows](TASK_WORKFLOWS.md) for limits and recovery rules.
