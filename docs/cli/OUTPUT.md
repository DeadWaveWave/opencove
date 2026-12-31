# CLI output

Conventions shared by every command: results, errors, list caps and quiet output. The
short version is `opencove help output` and `opencove help errors`; the
[CLI reference](README.md#conventions) has the summary.

## Errors and safe retries

Every JSON error is written to stderr as `{error: {code, message, hint?, next?, retryable,
candidates?, details?}}`; stdout stays empty (`agent delivery`, `terminal run --wait` and `terminal wait`
print their result even when they exit 1). `next` lists complete commands to run
as written, the most likely first; a redirect to a destructive command offers its `--dry-run`
form first. Before an answer is printed, each suggested `opencove` command is checked the way a run of it is checked before it connects (the parse, the command's own rules, the input the operation takes), in the caller's environment; a command the CLI itself would refuse is not offered. When that leaves none, `next` is the help of the command it names and the hint says `The command for that, <command>, would be refused as written: <reason>`: a corrected line that still lacks something (`node update --colour red` has no `--node`), or a command that needs a Space or project the caller is not inside (outside OpenCove, `note add --text x` is answered with the help of `node create note` and `Missing required option --space`). A list of commands that is the same for every caller therefore always holds one that runs outside OpenCove too: `mount list` stands beside `project list`, which gives the ID for its `--project`. A refusal of a preview offers only previews and reads: however the caller spelled the preview (`--dry-run`, `--dry-run true`, `--dry-run=true`), each suggested command that can preview carries `--dry-run` exactly once, a suggested read stays a read, and a suggested write that cannot preview is not offered. `--dry-run false` and `--no-dry-run` mean a real run. A suggested command never acts somewhere else, or on another kind, than the caller named: a `next` that repeats the caller's own write keeps its `--project`, `--space`, `--root-canvas` and `--kind` (as written, or as the IDs they resolved to); one that would drop or change any of them is offered as a preview, or not at all when the command has no preview. When the target itself is not what the caller named (only a similar title exists, the title was found outside the Space or project that was searched, or an exact ID lives outside the `--space` given), a write is shown before it is offered: `next` holds the read of the match (`node get --node <id>`) and then, when the command has `--dry-run`, the caller's command on it as a preview, also when the caller wrote `--dry-run false`. A guess whose noun is a node kind (`note rename`, `note move`, `terminal close`) keeps it as `--kind` on the `node` command it lands on. Every `next` is spelled so that it reads word by word the way the parser reads it: an option value that would read as an option is joined to its option (`--title=--dry-run` is the title "--dry-run"; a lone `-` stays a word of its own), so a word that starts with `--` before a `--` separator is always an option. `next` commands are quoted for the caller's shell: POSIX by default, PowerShell on
Windows outside Git Bash; `OPENCOVE_SHELL=posix` or `OPENCOVE_SHELL=powershell` overrides the
choice. Commands quoted inside prose (`hint`, `message`) stay POSIX. Exit codes are unchanged. On a TTY,
errors and candidate rows are readable text; `-o json` forces JSON. TTY candidate fields escape control characters (including
line breaks); JSON preserves their original values.

`retryable: true` means running the same command again is safe and can succeed.
Retryability defaults to false. The closed allowlist in
`src/app/cli/core/errorPresentation.ts` requires an exact code **and** structured
reason. A bare code, an absent/unknown reason, and all unlisted combinations are
false, including errors from older Workers without an audited reason.

| Code                     | Required details.reason | Why the unchanged command can succeed later                                             |
| ------------------------ | ----------------------- | --------------------------------------------------------------------------------------- |
| `context.unreachable`    | `connection_refused`    | A read connection was refused (structured ECONNREFUSED); the Worker can start listening |
| `worker.unavailable`     | `connection_refused`    | A resolved endpoint's read-only ping was refused; its Worker can start listening        |
| `worker.request_timeout` | `read_timeout`          | The Worker behind Home sent nothing for a query in time; the next read can be answered  |
| `transport.timeout`      | `read_timeout`          | A query exceeded its request budget; the next read can complete within that budget      |
| `agent.wait_timeout`     | `wait_timeout`          | A read-only observation budget expired; the target can meet the condition later         |
| `terminal.wait_timeout`  | `wait_timeout`          | A read-only observation budget expired; the terminal can print or exit later            |
| All other combinations   | Any, missing or unknown | Not established as safely retryable                                                     |

A wait timeout is retryable only when the command only waited: `terminal wait` and `agent wait`
time out with `retryable: true`; `terminal send --until` and `terminal run --wait|--until` time out
with `retryable: false`, since running them again types or starts again. Their `next` is the
`terminal wait …` that continues the wait.

Exit 2 means that the input was refused and nothing was changed, exit 1 that the operation itself
refused or failed (not found, wrong state, conflict): correct the input in the first case, look at the
state in the second. A refused permission exits 4. `api call` always exits 2 when the Worker refuses
the input before the operation starts: whatever code the operation uses for bad input, the error then
is `common.invalid_input` or lists the problems in `details.issues` (`path`, `code`, `message`). A
Worker older than 0.8.0 does not mark every such refusal, so some exit 1 there.

Some operations also answer `common.invalid_input`, so exit 2, when the input does not fit what they
find: `mountId` names no mount, the node has another session by now, or the target is your own node and
the request does not include it. Nothing was changed then either, and `message` says what does not fit.

`cli.usage` and `common.invalid_input` both exit 2 and nothing was changed: `cli.usage` means that the
command line is wrong, `common.invalid_input` that the operation refused the input, so scripts should
branch on exit code 2.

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

A write that was sent and got no answer says so: the error carries `details.outcome: "unknown"`
and the hint `The Worker may have applied this request: read the current state before sending it
again.` `details.lostAnswer` names the link on which the answer was lost:

| `lostAnswer` | Between | What the error says |
| --- | --- | --- |
| `cli_to_home` | The CLI and Home, the Worker it asks | A timeout (`transport.timeout`, exit 124), a connection that broke after the request left (`context.unreachable`, exit 3), an answer that cannot be read (`transport.invalid_response`), an interrupt after the request was sent (`cli.interrupted`, exit 130). |
| `home_to_worker` | Home and the other Worker that does the work | Home answered: the other Worker gave no answer in time, its connection broke, or its answer could not be read. The code is `worker.unavailable` (exit 1) for terminals and sessions, and for files and Git when the connection broke; a file or Git operation that ran out of time is `worker.request_timeout` (exit 124). |

Home recognises a creation with an `attemptId` that it is asked for again, so `terminal restart` repeats
one whose answer was lost on the first link. The other Worker does not recognise it: a change lost on the
second link is never repeated by the CLI, and doing it again may do it twice. A Home of version 0.7.0 or
earlier sets no marker for an answer lost behind it, so there `worker.unavailable` proves nothing.

A refused connection, a Worker without an address, an interrupt before the request left and every read
carry no such marker: nothing was sent, or nothing could change. `agent prompt` keeps its own
`details.deliveryOutcome: "unknown"`. Treat the marker as "it may have happened", never as
"nothing happened": read the state, then decide.

A stop that another Worker did not confirm is no success: unless the terminal is seen to have ended,
`terminal stop` fails with `terminal.kill_failed` and `details.reason: "stop_not_confirmed"`, with the
marker when no answer came. `next` reads the terminal. With several targets it is that terminal's failed
row, with `error.reason: "stop_not_confirmed"`, and the others are still stopped.

A failed row of a set write (`node delete`, `node update`, `agent stop` with several targets) for
a node that stopped matching after it was selected carries `error.reason` (`unexpected_kind`,
`unexpected_space`, `unexpected_state` or `unexpected_title`) and the Worker's sentence, for
example `Task "Fix login" is todo now, not done. It was not deleted.`; the command exits 1 like
any partial failure. `node move` moves all of its targets or none, and a one-target write has no
rows: there the same refusal is the command's error, with that sentence as `message`, a hint that
says what changed, and `next` `opencove node get --node <id>`.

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
command). `--full`, `--fields` and `-o table` read the full node rows, and their envelope adds
`projectId` and `spaceId`. `node list` rows for
notes carry `data.preview` (the first line, at most 80 characters) and `data.chars`, never the
text; read the text with `note get`. Lists take no `--all`. `--fields` also keeps envelope keys
(`changed`, `revision`, `warnings`, `previous`, `notice`, `total`, `narrow`, `truncated`,
`dryRun`) on results that have them, and corrects `nodeId` to the node's `id` (`"nodeId" is
"id" here.`). A `--fields` name the result does not
have is a usage error (exit 2) that lists the fields it has; a synonym, a known alias or the
nearest name is offered as the correction (`--fields title,color` → hint `"color" is "labelColor"
here.` and `next` with `--fields title,labelColor`), and `next` is given only when every unknown
name has exactly one correction. A kind's content field
may be named without `data.` (`--fields title,text` reads `data.text`; the result keeps it under
`data`), and a node row without a requested field such as `status` answers with its own
`data.status` when it has one.

On `node list` and the kind lists, a field only `node get` shows (`labelColor`, `data.text`,
`data.content`, …) is read per listed node, for every row within `--limit` (`--limit 0`: all
rows). A row whose read fails keeps its list fields; the result adds
`warnings: ["detail_unavailable"]` and `detailUnavailable: [<node ids>]`, and the command still
exits 0.

`node list` and `tree` leave out a window of a kind this version does not know (a newer OpenCove
saved it), because no command here can work with it. When there is one in the scope that was asked
for, the result adds `unlistedNodes: [{id, kind, title, spaceId}]`, also with `--fields` on
`node list`, and one stderr notice names the first three. The key is absent otherwise, and with
`--kind`, `--spawned-by` or a kind list such as `note list`. `nodes`, `total` and `nodeCount` of
`tree` never count these windows.

Lists cover the caller's current Space unless `--project`, `--space` or `--root-canvas` is given;
`tree` covers the whole project. A list result names its `scope` and, when matches exist outside
it, `elsewhere: n` with a `next` for the wider read; `-o table` prints the same as a footer.
Tables pad and cut columns by display width, so wide characters (CJK, emoji) keep columns aligned.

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

## Dry runs and putting things back

Commands that remove, close, move or bulk-change take `--dry-run` (`opencove help dry-run` lists
them). A dry run is authorised like the real run, writes nothing, and returns what the real run
would return with `dryRun: true`: `changed` and the per-row facts. Any other command refuses
`--dry-run` with exit 2 (`"opencove task claim" has no dry run. Nothing was sent.`) and `next`
`opencove help dry-run`. A dry run's result starts with `dryRun: true`, and stderr prints one
sentence: `Dry run: <what would happen>. Nothing was changed.`

There is no undo. A write that replaces or removes content returns it, dry run or not, and that
is what a caller uses to put it back:

- `node update` (and `note|task|website update`, `task done`, each bulk row): `previous`, only
  the changed fields as they were (`title`, `frame`, `labelColor`, `data.<field>`;
  `labelColor: null` = it followed its Space's color; `titleWasAutomatic: true` when the old title
  was automatic and this write pinned the new one).
- `node delete` rows: the node's `data` (as `node get` shows it), `frame`, `spaceId` and
  `labelColor`. Create it again from those with `node create … --space <spaceId> --frame '<frame>'`
  and `node update --color`; it gets a new ID.
- `space update`: `from` and `to` (the boundary before and after) and `labelColor`.

`opencove undo`, `restore` and `undelete` answer with this rule and `next`
`opencove activity list`, which shows what was changed and when.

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

## Text output

`-o text` prints the text a result is, alone on stdout, for a pipe: `terminal read` and
`agent read` (the lines or the reply), `node get`/`note get`/`task get` (a note's text, a task's
requirement), `fs read`, `session final`, `skill` and `plugin skill`. No JSON, no escaping; a
trailing newline is added when the text has none, and an empty text prints nothing. Exit codes,
stderr notices and errors are unchanged. A command without a text refuses `-o text` (exit 2,
before connecting) and lists the commands that have one, as `-o table` does for tables;
`--fields`, `--limit` and `--pretty` shape JSON and are refused beside it. `agent read -o text`
with no reply text prints nothing on stdout and `Notice: no reply text (message is null); the JSON
result says why in outcome.` on stderr.

```sh
opencove terminal read Server --scrollback -o text | grep -n ERROR
```

Titles, note text, terminal output, file contents and agent replies are data written by other
programs, so they never drive a person's terminal: tables, `tree`, every stderr line (notices
and errors), and `-o text` or an `agent read` reply on a terminal show control characters (ESC,
CR, BEL, C1, bidi controls and marks, U+2028/U+2029) as escapes such as `\u001b`, and a newline
inside a table cell, a notice or an error message as `\n`: data never starts a line of the
CLI's own, and a hint that continues is indented under `hint:`. JSON (on stdout, in an error
and on each `events` line) writes them as JSON escapes and parses to the same value. A pipe
gets the raw text from `-o text`. A command printed for another project names it by ID when
its name holds such a character, so the command still runs as written.

## Bytes of a file

`fs read` reads text. A picture or another binary file is read with `opencove api call
filesystem.readFileBytes`, or `filesystem.readFileBytesInMount` for a mounted folder. JSON has no
bytes, so they are printed in one of two forms:

- `--bytes base64` prints `{"bytes":{"base64":"iVBORw0…"}}`, about a third longer than the file. It
  works for every file the Worker reads, up to 256 MiB. A Worker older than 0.8.0 cannot send a file
  above about 36 MB; smaller ones are printed as base64 from it too.
- Without the option, each byte is a key: `{"bytes":{"0":137,"1":80,…}}`. That is about 13 times the
  file, more than one text can hold for a file above about 36 MB (about 26 MB with `--pretty`): the
  CLI refuses such a file as soon as it has it (exit 2) and `next` is the same command with
  `--bytes base64`. This form will change to base64 in a later version, so each run that uses it
  writes one line to stderr: `This form will change to base64. Use --bytes base64.`

The option changes only what the CLI prints. Any other operation refuses it (exit 2).

```sh
opencove api call filesystem.readFileBytes --input '{"uri":"file:///repo/logo.png"}' --bytes base64
```

## Creation identifiers

`node create <kind> -q` (or `--quiet`) prints only the new node ID and a newline.
`worktree create -q` prints the worktree path: Git worktrees have no separate ID.
Quiet output conflicts with `--fields` and `-o`, including `-o json`, before any
connection or mutation. Errors retain stderr and nonzero exit codes. Notices
remain on stderr. `space create -q` and `project add -q` print the new ID too. Every other write
accepts `-q` and prints nothing on success. `-q` silences stdout only: notices and errors still
go to stderr, and a quiet write also prints its `warnings` and any failed targets there, since
the result that holds them is not printed. Reads refuse it (`Unknown option -q`).

A write that moved things you did not name (`pushed`, `ancestorsGrown`) says so in one stderr
line, with or without `-q` and `--fields`: `Notice: made room: moved "Docs" aside; Space
"Review" grew along.` A dry run says it in its one sentence instead (`… and would move "Docs"
aside. Nothing was changed.`).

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
