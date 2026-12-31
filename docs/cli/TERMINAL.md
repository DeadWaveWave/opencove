# Terminal commands

`opencove terminal` runs commands in visible terminal windows on the canvas, waits for them, reads
their output and types into them. A terminal stays on the canvas after its command ends.

## Commands

| Command | What it does |
| --- | --- |
| `terminal run "<command>" [--space <selector> \| --root-canvas] [--near <node>] [--title <text>] [--shell <path>] [--profile <id>] [--wait \| --until exit\|output:<regex>\|quiet:<duration>] [--timeout <duration>] [-q]` | Creates a terminal window running the command (the `node create terminal --command` path: the shell runs it with `-lc`, PowerShell with `-Command`, cmd with `/c`). It returns once started; `--wait` (the same as `--until exit`) blocks until the command exits and adds `outputTail`; `--until output:<regex>` returns at the first matching line (`matched`). |
| `terminal list [--space <selector> \| --project <selector> \| --root-canvas] [--state running\|exited\|unknown] [--spawned-by <selector>]` | Lists terminal windows, one compact row each (id, title, space, state, and exitCode, `stopped` and command when set); `--full`, `--fields` and `-o table` read full rows (`--fields` also reads `spawnedBy`). Inside OpenCove it covers your current Space; results carry `scope` and `elsewhere`. `--spawned-by <agent\|@self>` keeps the terminals that node started directly and, without `--space`/`--project`, covers its whole project. In `-o table` (and in `tree`) a terminal ended by `terminal stop` shows the state `stopped`. |
| `terminal get --node <selector>` | One terminal's run state and `cwd` (its directory; null when unknown). |
| `terminal read --node <selector> [--lines <n>] [--scrollback]` | Rendered lines without ANSI codes: the visible screen (40 lines) or, with `--scrollback`, history and screen (200; at most 5000). Works after the command exited; when the Worker no longer holds the session it reads the window's saved output (`source: "saved"`). |
| `terminal wait --node <selector> [--until exit\|output:<regex>\|quiet:<duration>] [--after <cursor>] [--timeout <duration>]` | Blocks until the session exits or a rendered line matches: the output so far or printed next (see "What an output wait counts"). Resumable. |
| `terminal send --node <selector> (--text <text> [--enter] \| --text-file <path\|-> \| --keys <keys>) [--until output:<regex>\|quiet:<duration>] [--timeout <duration>]` | Types input (at most 32 KiB). Keys: `ctrl-c`, `ctrl-d`, `ctrl-z`, `ctrl-l`, `enter`, `tab`, `esc`, `backspace`, `up`, `down`, `left`, `right`. With `--until`, waits for a line printed after the input. |
| `terminal stop --node <selector>` | Ends the session and keeps the window, its saved output and run record (`stopped: true`, `exitCode: null`). An exited or unobservable terminal returns `changed: false`. A stop that another Worker did not confirm fails with `terminal.kill_failed` (`details.reason: "stop_not_confirmed"`) unless the terminal is seen to have ended. Several terminals: repeat `--node` or filter with `--all`, with `--dry-run`. A dry run is answered by the Worker, so it is refused where the stop would be. Your own terminal needs `--including-self`. To remove the window, use `node delete`; to run the command again, `terminal restart`. |
| `terminal restart --node <selector> [--wait \| --until exit\|output:<regex>\|quiet:<duration>] [--timeout <duration>] [--dry-run] [-q]` | Runs a terminal's command again in a new terminal that takes its place (see "Restart"). |

The command is one argument: quote it (`terminal run 'npm test' --space Main`), or put it after
`--`, which ends the options, so every word after it is the command, quoted for the shell as typed
(`terminal run --wait -- npm test --watch`, `terminal run -- sh -c 'echo hi'`). Several unquoted words
before `--` are refused (exit 2, nothing changed) with a `next` that quotes them.

Without `--title`, `run` names the window after its command (first line, at most 40 characters); the name is then fixed like any `--title`.

## Restart

A terminal's window binds its session, so the same node cannot get a new one. `terminal restart`
does what a careful agent does by hand, from operations that are already guarded:

1. Before anything changes: the terminal must have a recorded command (a terminal started by
   `terminal run`); a shell without one is refused with exit 2 (`terminal.no_command`). The
   checks of `node delete --dry-run` run as a delete preview; a creation-tree refusal keeps its
   code and reason and names `terminal restart` ("terminal restart would end a session that …; a
   person can also restart it in OpenCove (stop it there, then run its command again). Nothing was
   changed."). The terminal you run in is refused outright (exit 2, reason `restart_self`): it is
   stopped first, which would end the restart before the new terminal starts; run `terminal
   restart` from another terminal. An older Worker without run records exits 5.
2. A running terminal is stopped (the confirmed stop of `terminal stop`), so a port or lock it holds
   is free; a new terminal runs the same command with the same shell, profile and title in the same
   Space, placed next to it; the old node is deleted; the new terminal takes the old frame and label
   color. `restartCarriesForTests` in `terminalRestart.ts` lists every fact `node get` reports for a
   terminal and whether a restart carries it.

Result: the shape `terminal run` returns, plus `replaced`: `{changed: true, revision, node: {id,
title, projectId, spaceId}, sessionId, state, exitCode, startedAt, endedAt, command, shell?, profile?, cwd,
pushed, replaced: {nodeId, state, stopped?, exitCode, outputTail, cwd}, warnings}`; `replaced.outputTail` holds
the old terminal's last 20 lines. `cwd` is where the new terminal runs: the directory of the Space it
is in now (or of the project's first mount on the root canvas), so a terminal moved into a Space of
another directory runs there; `replaced.cwd` is where the old one ran (null when not recorded), and
when the two differ `warnings` holds `cwd_changed` and stderr says `Notice: <new id> runs in
"<cwd>"; the old terminal ran in "<old cwd>".`. A folder can have the same path on two computers: when
the new terminal runs on another Worker than the old one, `warnings` holds `worker_changed`, `worker`
and `replaced.worker` name both (`{endpointId, displayName}`), and stderr says `Notice: <new id> runs
on Worker "<name>"; the old terminal ran on "<old name>".`. Both come from `data.endpointId` in `node
get` (`local`: the Worker that answers); an older Worker does not report it, and then nothing is said.
`shell` and `profile` appear when the old terminal recorded them:
the new terminal runs with them although the caller did not type them, so the dry run shows them
too. `--wait` and `--until` wait on the new terminal exactly as `terminal run` does (same fields,
same exit codes, 124 with a `terminal wait` `next`). `-q` prints the new node ID; otherwise stderr
says `Restarted "<title>": "<command>" runs again in new terminal <id>, which took the place of
<old id>.`. `--dry-run` returns `dryRun: true` with the old terminal in `node` (the place the new
one would take) and `replaced`, stops nothing, and names the command before it runs: `Dry run:
would stop terminal "<title>" and run "<command>" again in a new terminal that takes its place.
Nothing was changed.` (with ` in shell "<shell>"` after the command when a shell is recorded). Its
`cwd` is where the new terminal would start, read from its Space (`space get`) or the project's
mounts (`mount list`), or null when the Worker does not say; when it differs from `replaced.cwd`,
`warnings` holds `cwd_changes` and the sentence ends `…, in "<cwd>" (it ran in "<old cwd>")`. For
another Worker it is `worker_changes` and `…, on Worker "<name>" (it ran on "<old name>")`.

A step that fails is told, never rolled back by guessing: a failed stop tries nothing else; a create
the Worker refused says the old terminal is still there (stopped) and `next` is the `terminal run … --near`
command, unless the old terminal is gone by then: that is `terminal.restart_superseded`, exit 1,
naming the terminal that holds its place if there is one (another terminal in its Space with its
title and recorded command, whoever started it; `next`: `terminal get` on it, else `terminal list`
of the Space), never `--near` a deleted node. The new terminal is created with `replaces: <old terminal id>` (an optional field of the terminal variant of `node.create`), and the Worker lets only one terminal take another's place while that replacement exists (`node.unsupported_operation`, `details.reason: "already_replaced"`, `details.replacedBy`). Of several restarts of one terminal at the same moment, one starts the command; the others exit 1 with `terminal.restart_superseded` (`details.reason: "restart_under_way"`, `next`: `opencove terminal get --node <new id>`) and start nothing. A restart that finds the old terminal gone when it stops it started nothing either, and answers the same code with `details.reason: "old_terminal_gone"`. A restart whose delete of the old terminal finds it gone (`node.not_found`) while another terminal holds its place yields the same way: it removes the terminal it just started and answers `terminal.restart_superseded`. If removing its own terminal fails,
it says that the old terminal is gone, names the holder and says that its own new terminal also runs
the command, with `next` = `node delete --node <its new id>` (never the old ID). When no other terminal holds the place, the new terminal stays and takes it:
success with `warnings: ["old_removed_meanwhile"]` and a stderr notice that the old terminal was
removed by someone else meanwhile. Any other failed delete checks whether the old terminal still
exists: if it is gone (the reply was lost), the restart goes on; if it is still there, exit 1 with
`terminal.restart_incomplete`, naming both IDs, `next` = `node delete --node <old id>`, the new
terminal running. A move refused by the layout guard keeps the new terminal where it was placed,
with `warnings: ["kept_near"]`.

When the answer to the creation is lost, the error carries `details.outcome: "unknown"` and the command
may run. What the restart does depends on the link on which the answer was lost (`details.lostAnswer`,
see [OUTPUT.md](OUTPUT.md)):

- **Between the CLI and Home** (`cli_to_home`: a timeout, a reset connection, an unreadable response).
  Each restart sends one `attemptId` with `replaces`, so it asks again with the same input, up to two
  more times after a short pause: Home answers with the terminal the first request started (`repeated:
  true`, nothing is started again) or creates it now if the first request never arrived, and the
  restart goes on as usual. An interrupt (Ctrl-C, exit 130) after the creation was sent is the same
  unknown outcome, and the creation is not asked again.
- **Between Home and the Worker that runs the terminal** (`home_to_worker`). That Worker does not know
  the `attemptId`, so nothing is asked again: the restart ends at once with `worker.unavailable`, exit 1,
  and says that the other Worker was asked to start the new terminal and gave no answer. Home remembers
  the attempt and starts nothing for it any more.

When no answer comes at all, the restart exits with the error's code and exit code, says that it is not
known whether the new terminal that takes the old one's place started (and that the old terminal was
stopped, when it was), and `next` is the `terminal list` of the Space (or of the root canvas), never
`terminal run`: read the terminals before running the command again. A terminal that started on the other
Worker without an answer has no window here, so the list does not show it: the hint says to look on that
machine. `terminal run` says the same of a start that the other Worker did not answer. Once an answer was
lost, no later message of that restart says that it started nothing. A lost answer to the delete of the
old terminal is not called a failed delete: the restart reads the old terminal again and says that no
answer came on whether it was deleted.

Single-terminal results share one shape:
`{node: {id, title, projectId, spaceId}, sessionId, state, exitCode, startedAt, endedAt, command}`.
`run` adds `changed`, `revision`, `pushed` and `warnings` (what placing the window pushed aside, as
for `node create`) and `cwd`; every wait result carries `outputTail` (the last 20 rendered
lines; on a match, the counted lines up to and including it), `matched` for `--until output:`,
`quiet: true` for `--until quiet:<duration>` and `reason` for an unknown outcome
(`session_not_observed`, `session_replaced`). `terminal read` adds `exitCode` (once exited) and
`command` (when recorded).

`--until quiet:<duration>` (ms, s, m or h; at least 1s, shorter is exit 2) returns once nothing new
was printed for that long: `matched: null`, `quiet: true`, exit 0. Quiet output is not proof
that a command ended; a timeout says "The output did not stay quiet for <d>." `--after` works
with it too.

Use your own shell for a command whose output only you need; `terminal run` is for what the
person should see or what must keep running.

Exit status of `run --wait`, `wait` and `send --until`: 0 when the command exited 0 (or the output
matched), 1 for any other exit code or an unknown outcome (stdout still carries the JSON), 124 on
timeout with the terminal left running, 3 when the Worker stays unreachable for 30 s, 130 on
Ctrl-C. The default wait is 10 minutes; `--timeout` takes `30s`, `2m`, `1h` or a bare number of
milliseconds, at least 250 ms. A timeout (`terminal.wait_timeout`) says where the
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
| `terminal send … --until` | Only what is printed after the typed line: the lines are read before it is sent, so there is no race, and the echo of the typed text is not output. The first typed line's echo is the first non-blank line after the baseline; any other first line means nothing echoes and every line counts. Later typed lines remove only their own echo line. `send --until` prints its continuation command once the echo was read (or after 2 s with nothing printed). |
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

A regex is JavaScript's. It is searched for in each line's last 4,096 characters, inside the
real line: `^` matches only where the line starts, never at the cut. No pattern is refused for
its shape. A pattern gets one second for a line and four for one read of the output; one that
needs more (its backtracking explodes, as `(a+)+$` does on a long run of `a`) ends the wait
with `terminal.wait_pattern_slow`, exit 1: the terminal keeps running, `details.lastKnown`
names it, and `next` reads what it printed.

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
A Collaborator-level agent, and any plain terminal, may type only into terminals that it or an
agent it started created, following the recorded creation lineage; never into its own terminal or
one a person opened. An Operator-level agent types into any plain terminal, as a bearer caller
does. Refusals say why and change nothing: an agent window or a terminal running an agent points
to `opencove agent prompt` (exit 1); a terminal outside the caller's creation tree is refused with
`common.forbidden` (exit 4, `details.reason: not_created_by_caller`, "…at the Collaborator level
an agent types only into those. … Nothing was changed.").
`session.writeNode` (raw input to any window) needs the Operator level.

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
