# Terminal commands

`opencove terminal` runs commands in visible terminal windows on the canvas, waits for them, reads
their output and types into them. A terminal stays on the canvas after its command ends.

## Commands

| Command | What it does |
| --- | --- |
| `terminal run "<command>" [--space <selector> \| --root-canvas] [--near <node>] [--title <text>] [--shell <path>] [--profile <id>] [--wait \| --until exit\|output:<regex>] [--timeout <duration>] [-q]` | Creates a terminal window running the command (the `node create terminal --command` path: the shell runs it with `-lc`, PowerShell with `-Command`, cmd with `/c`). It returns once started; `--wait` (the same as `--until exit`) blocks until the command exits and adds `outputTail`; `--until output:<regex>` returns at the first matching line (`matched`). |
| `terminal list [--space <selector> \| --project <selector> \| --root-canvas] [--state running\|exited\|unknown] [--spawned-by <selector>]` | Lists terminal windows, one compact row each (id, title, space, state, and exitCode, `stopped` and command when set); `--full`, `--fields` and `-o table` read full rows (`--fields` also reads `spawnedBy`). Inside OpenCove it covers your current Space; results carry `scope` and `elsewhere`. `--spawned-by <agent\|@self>` keeps the terminals that node started directly and, without `--space`/`--project`, covers its whole project. In `-o table` (and in `tree`) a terminal ended by `terminal stop` shows the state `stopped`. |
| `terminal get --node <selector>` | One terminal's run state. |
| `terminal read --node <selector> [--lines <n>] [--scrollback]` | Rendered lines without ANSI codes: the visible screen (40 lines) or, with `--scrollback`, history and screen (200; at most 5000). Works after the command exited; when the Worker no longer holds the session it reads the window's saved output (`source: "saved"`). |
| `terminal wait --node <selector> [--until exit\|output:<regex>] [--after <cursor>] [--timeout <duration>]` | Blocks until the session exits or a rendered line matches: the output so far or printed next (see "What an output wait counts"). Resumable. |
| `terminal send --node <selector> (--text <text> [--enter] \| --text-file <path\|-> \| --keys <keys>) [--until output:<regex>] [--timeout <duration>]` | Types input (at most 32 KiB). Keys: `ctrl-c`, `ctrl-d`, `ctrl-z`, `ctrl-l`, `enter`, `tab`, `esc`, `backspace`, `up`, `down`, `left`, `right`. With `--until`, waits for a line printed after the input. |
| `terminal stop --node <selector>` | Ends the session and keeps the window, its saved output and run record (`stopped: true`, `exitCode: null`). An exited or unobservable terminal returns `changed: false`. Several terminals: repeat `--node` or filter with `--all`, with `--dry-run`. Your own terminal needs `--including-self`. To remove the window, use `node delete`; to run the command again, `terminal restart` names the commands. |
| `terminal restart --node <selector>` | Refused (exit 1, nothing changed): the OpenCove window binds the session. `next` holds `terminal stop` (if running) and `terminal run '<recorded command>' --near <it>`. |

The command is one argument: quote it (`terminal run 'npm test' --space Main`), or put it after
`--`, which ends the options, so every word after it is the command, quoted for the shell as typed
(`terminal run --wait -- npm test --watch`, `terminal run -- sh -c 'echo hi'`). Several unquoted words
before `--` are refused (exit 2, nothing changed) with a `next` that quotes them.

Without `--title`, `run` names the window after its command (first line, at most 40 characters); the name is then fixed like any `--title`.

Single-terminal results share one shape:
`{node: {id, title, projectId, spaceId}, sessionId, state, exitCode, startedAt, endedAt, command}`.
`run` adds `changed`, `revision`, `pushed` and `warnings` (what placing the window pushed aside, as
for `node create`); `wait` and `run --wait` add `outputTail` (last 20
rendered lines), `matched` for `--until output:` and `reason` for an unknown outcome
(`session_not_observed`, `session_replaced`).

Exit status of `run --wait`, `wait` and `send --until`: 0 when the command exited 0 (or the output
matched), 1 for any other exit code or an unknown outcome (stdout still carries the JSON), 124 on
timeout with the terminal left running, 3 when the Worker stays unreachable for 30 s, 130 on
Ctrl-C. The default wait is 10 minutes. A timeout (`terminal.wait_timeout`) says where the
terminal stands: `details.outputTail` holds its last 20 lines (empty when they cannot be read), an
output wait adds "No line matched <regex>." to the message, and `next` holds the `terminal wait`
command that continues the wait. After `send --until` the message says "The text was typed; the
terminal keeps running.". `retryable` is `true` for a `terminal wait` timeout (it only reads) and
`false` for `send --until` and `run --wait|--until` (running them again types or starts again).
A `terminal stop` leaves `state: "exited"` with `stopped: true` and `exitCode: null` in JSON;
tables and `tree` show `stopped`.

## What an output wait counts

| Command | `--until output:<regex>` counts |
| --- | --- |
| `terminal run … --until` | The new terminal's whole output. |
| `terminal send … --until` | Only what is printed after the typed line: the lines are read before it is sent, so there is no race, and the echo of the typed text is not output. After typing, the first line at or after the last line read that contains a typed line (trimmed) is its echo: it and the lines before it are read. Several typed lines are skipped in order as their echoes appear; when nothing echoes (a password prompt), every later line counts. |
| `terminal wait --until` | The output so far and what comes next. A match on a line printed before the wait began adds `alreadyPrinted: true` and one stderr line, "Matched a line printed before this wait began." |
| `terminal wait --until … --after <cursor>` | Only the lines after the cursor. |

"Until the output shows X" is a condition: when it already holds, the answer is yes, now (as
`kubectl wait` or a test's `waitFor`). To rerun a command in a long-lived shell and wait for its new
output, type it with `terminal send --until`, not `send` followed by `wait`.

The cursor is opaque (`<line count>-<h1>.<h2>.<h3>`, hashes of the last three lines read, older
first; the one-hash form of earlier CLIs is still read); it is printed by the waits that
count from a point (`send --until`, `wait --after`): their stderr announcement, `next` and
"Keep waiting"/"Resume" hints carry `--after` for the lines already read, so the continued wait
starts exactly where the last one stopped and still sees a line printed in between. A plain
`wait --until` and `run --until` continue without a cursor: they read the whole output again. A
cursor that cannot be parsed is a usage error (exit 2); `--after` needs `--until output:`.

The history holds 5000 lines; once it is full the count stops growing and old lines scroll away.
A wait never counts a line it has already read as new, and never answers from the whole history
because it lost its place: within one wait the lines read are compared whole to find how far the
history scrolled; a cursor is found again at its expected place, else at the nearest place at or
above it where its three lines appear in sequence (a repeated prompt further down is new output).
When the point is gone (scrolled out or cleared), nothing earlier counts: only lines printed after
that read, and the result carries `warnings: ["baseline_lost"]` with one stderr line, "The lines
read before are no longer in the terminal history (scrolled out or cleared); only output printed
from now on counts."

On a Worker that keeps no run record for the terminal, `send --until` is refused before anything is
typed (exit 5, `cli.unsupported`, "… Nothing was typed."), with `next` = the same send without
`--until`.

A shell of your own that stays open is a terminal window:
`opencove node create terminal --title "My shell"`, then
`opencove terminal send --node "My shell" --text "pnpm test" --enter --until "output:<regex>"`.
`terminal run "<command>"` is for one command and ends with it.

`send --until exit` is refused (exit 2, nothing sent): it would wait for the shell itself. For a
one-line `--text … --enter`, `next` appends `; echo done` and waits for `output:^done$`.
`--timeout` on `send` requires `--until`. A refused send waits for nothing.

Before it waits, `run --wait` (or `--until`) and `send --until` print one line on stderr with the command that
continues the wait (a plain `terminal wait` is its own continuation and prints nothing):

```text
Waiting for terminal node-123. If interrupted, continue with: opencove terminal wait --node node-123 (the command keeps running; do not run it again).
```

A caller whose own tool call has a shorter limit than the wait (often 2 minutes) passes a
`--timeout` below that limit and repeats `terminal wait` after exit 124, or runs without `--wait`
and calls `terminal wait` afterwards.

Lines are the lines the program printed: a line wider than the terminal window is one line,
not one per screen row (as `tmux capture-pane -J` joins them). This holds for `terminal read`,
`outputTail` and `--until output:`, so a regex or a copied path or URL sees the whole line.
An alternate screen (a full-screen program) keeps its rows. `agent read --screen` shows rows.

## State model

The Worker owns a terminal's run record. When a terminal's PTY session ends, the Worker that
observed the exit writes `exitCode` and `endedAt` on the node that still holds that session, in one
revision-checked write (the same recorder as agent exits). `startedAt` is written when the terminal
is created. `status` is not used for terminals.

| `state` | Meaning |
| --- | --- |
| `running` | This Worker observes the session running. |
| `exited` | The session ended; `exitCode` is set. `endedAt` is set once the record is written (it can be `null` for a moment right after the exit). |
| `unknown` | No recorded end and the session is not observable, for example after a Worker restart. |

A session the Worker cannot observe is never reported as `running`.

`command` is the command the terminal was created with. It is kept in the Worker's memory, not on
the node, so it is `null` after a Worker restart and for terminals created without a command.

## Send rule

`terminal send` writes only to a terminal node whose session is running and hosts no observed agent.
A caller with a session grant (any OpenCove terminal, at every control level) may type only into
terminals that it or an agent it started created, following the recorded creation lineage; never
into its own terminal or one a person opened. Refusals say why and change nothing: an agent window
or a terminal running an agent points to `opencove agent prompt` (exit 1); a terminal outside the
caller's creation tree is refused with `common.forbidden` (exit 4, `details.reason:
not_created_by_caller`, "…only the user types into it, in OpenCove. Nothing was changed.").
Bearer callers skip the lineage rule.
`session.writeNode` stays unavailable to session grants.

## Restart semantics

A Worker shutdown kills every PTY, and those deaths are not recorded: they are not the command's
outcome. After a restart, a terminal whose command had already ended reports `exited` with its
recorded exit code; a terminal that was still running reports `unknown`. A stop is recorded too:
a terminal ended by `terminal stop` or `session kill` keeps `stopped: true, exitCode: null` after a
restart, and lists show it that way. A `terminal wait` that
loses the Worker retries for 30 s; once the Worker answers again the wait ends with
`state: "unknown"` instead of waiting for a session nobody observes. When the app restarts, the
canvas starts a fresh shell in each terminal window; that new session reports `running` and has no
`command`.

`terminal wait` polls the run record (`node.get`) every 250 ms to 1 s rather than following the
event stream: the record is durable and answers the same way before and after a restart.

More recipes: `opencove skill terminal`.
