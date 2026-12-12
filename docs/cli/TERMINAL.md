# Terminal commands

`opencove terminal` runs commands in visible terminal windows on the canvas, waits for them, reads
their output and types into them. A terminal stays on the canvas after its command ends.

## Commands

| Command | What it does |
| --- | --- |
| `terminal run "<command>" [--space <selector> \| --root-canvas] [--near <node>] [--title <text>] [--shell <path>] [--profile <id>] [--wait \| --until exit\|output:<regex>] [--timeout <duration>] [-q]` | Creates a terminal window running the command (the `node create terminal --command` path: the shell runs it with `-lc`, PowerShell with `-Command`, cmd with `/c`). It returns once started; `--wait` (the same as `--until exit`) blocks until the command exits and adds `outputTail`; `--until output:<regex>` returns at the first matching line (`matched`). |
| `terminal list [--space <selector> \| --project <selector> \| --root-canvas] [--state running\|exited\|unknown]` | Lists terminal windows, one compact row each (id, title, space, state, and exitCode and command when set); `--full`, `--fields` and `-o table` read full rows. Inside OpenCove it covers your current Space; results carry `scope` and `elsewhere`. |
| `terminal get --node <selector>` | One terminal's run state. |
| `terminal read --node <selector> [--lines <n>] [--scrollback]` | Rendered lines without ANSI codes: the visible screen (40 lines) or, with `--scrollback`, history and screen (200; at most 5000). Works after the command exited; when the Worker no longer holds the session it reads the window's saved output (`source: "saved"`). |
| `terminal wait --node <selector> [--until exit\|output:<regex>] [--timeout <duration>]` | Blocks until the session exits or a rendered line matches. Resumable. |
| `terminal send --node <selector> (--text <text> [--enter] \| --text-file <path\|-> \| --keys <keys>)` | Types input (at most 32 KiB). Keys: `ctrl-c`, `ctrl-d`, `ctrl-z`, `ctrl-l`, `enter`, `tab`, `esc`, `backspace`, `up`, `down`, `left`, `right`. |
| `terminal stop --node <selector>` | Ends the session and keeps the window, its saved output and run record (`stopped: true`, `exitCode: null`). An exited or unobservable terminal returns `changed: false`. Several terminals: repeat `--node` or filter with `--all`, with `--dry-run`. Your own terminal needs `--including-self`. To remove the window, use `node delete`. |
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

Exit status of `run --wait` and `wait`: 0 when the command exited 0 (or the output matched), 1 for
any other exit code or an unknown outcome (stdout still carries the JSON), 124 on timeout with the
terminal left running (the error's `next` holds the `terminal wait` command to keep waiting), 3
when the Worker stays unreachable for 30 s, 130 on Ctrl-C. The default wait is 10 minutes.

Before it waits, `run --wait` (or `--until`) prints one line on stderr with the command that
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
