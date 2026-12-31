# Terminals

Run commands where the user can watch them. A terminal window stays on the canvas after its
command ends, so the user can scroll back through the output. A command whose output only you
need belongs in your own shell; `terminal run` is for what the person should see or what must
keep running.

## Run and report

```sh
opencove terminal run "pnpm test" --near @self --title Tests --wait --timeout 10m
opencove terminal run "pnpm dev" --near @self --title "Dev server" --until "output:Local:" --timeout 2m
opencove terminal run "pnpm build" --near @self -q
```

`terminal run` starts the command in your shell (`-lc`) in a new window and returns once it has
started. Quote the command, or put it after `--` (`terminal run --wait -- npm test --watch`). `--wait` blocks until it exits and adds `outputTail` (the last lines); `--until
"output:<regex>"` returns at the first matching line (`matched`). The exit status follows the
command: 0 when it exited 0 or the output matched, 1 otherwise (the JSON is still on stdout, and
stderr says `"<command>" ran to its end and exited N; opencove exits 1 to report that. The
result is complete.`), 124 when the wait timed out; the command keeps running and `next` holds the wait to repeat. The
default wait is 10 minutes. Before waiting, stderr prints the `terminal wait` command that
continues it; if your own tool call ends first, run that command, never the command again (see
`opencove skill wait`). Without `--title` the window is named after the command; the result
lists neighbours pushed aside in `pushed` and the directory it runs in as `cwd`.
`--until quiet:<duration>` (at least 1s) returns once nothing new was printed for that long
(`quiet: true`); it is not proof that the command ended. A terminal that already ended is quiet,
and the exit code then follows the command's. Every wait result carries `outputTail`;
on a match, the counted lines up to it. When you do not know what a server prints once it is
ready, wait with `--until quiet:3s` and read `outputTail`. A regex that is too slow on the
output (over 1s on a line) ends the wait (`terminal.wait_pattern_slow`); the terminal keeps running.

Report what happened from the result: `state`, `exitCode` and `outputTail`. Read more when you
need it:

```sh
opencove terminal read --node Tests --scrollback --lines 200
opencove terminal read Tests --scrollback -o text | grep -n ERROR
opencove terminal wait --node "Dev server" --until "output:ready" --timeout 1m
opencove terminal list --state running
opencove terminal list --spawned-by @self
```

`terminal read` returns the printed lines without colour codes (a line wider than the window
stays one line, so regexes, paths and URLs are whole): the visible screen (40 lines), or
with `--scrollback` the retained history (200 lines; `--lines` up to 5000). It works after the
command ended and, after a Worker restart, reads the output saved for the window
(`source: "saved"`), with `exitCode` and `command` when known; `-o text` prints the lines alone, for a pipe. Reading and waiting never send input. `terminal wait` can be repeated after
a timeout; on a terminal that already ended, `--until output:` searches everything it printed.

A wait that times out exits 124: `details.outputTail` holds the last 20 lines and `next` the
`terminal wait` that continues it. `retryable` is `true` only for `terminal wait` (it only
reads); after `run --wait` or `send --until` it is `false`, because running them again would
start or type again. A wait after `send --until` continues with `--after <cursor>`, so lines
already read do not count again.

`state` is `running`, `exited` (with `exitCode`) or `unknown` (not observable, for example after
a Worker restart). A dead session is never reported as running. One ended by `terminal stop`
is `exited` with `exitCode: null` and `stopped: true`, also after a Worker restart (tables and
`tree` show it as `stopped`).
`terminal list --spawned-by @self` lists the terminals you started.

## Type into a terminal

```sh
opencove terminal send --node Shell --text "pnpm test" --enter
opencove terminal send --node "Dev server" --keys ctrl-c
```

You may type only into plain terminals that you, or agents you started, created; never into the
user's terminals and never into a terminal that runs an agent (use `opencove agent prompt`).
Input is limited to 32 KiB. To wait for what a typed command prints, add
`--until "output:<regex>"`: it counts only what is printed after the typed line, never its echo (a
plain `terminal wait --until output:` also sees the output so far, and says `alreadyPrinted: true`
when that matched).

A shell of your own that stays open: `opencove node create terminal --title "My shell"`, then
`opencove terminal send --node "My shell" --text "pnpm test" --enter --until "output:<regex>"`.
`terminal run "<command>"` is for one command and ends with it.

## Stop, restart, remove

```sh
opencove terminal stop --node "Dev server"
opencove terminal stop --state running --spawned-by @self --all --dry-run
opencove terminal restart --node "Dev server" --until "output:Listening on"
opencove node delete --node "Dev server"
```

`terminal stop` ends the process and keeps the window with its output (`stopped: true`). Your own
terminal needs `--including-self`; do not pass it unless the user asked. `terminal restart` stops it,
runs its command in a new terminal that takes its place (title, Space, frame, color, shell and
profile) and deletes the old one. The result is `terminal run`'s plus `replaced` (its
`outputTail` keeps the old last lines); `-q` prints the new ID; `--wait`/`--until` wait as
`terminal run` does. A shell without a command is refused: there is nothing to run again. The
terminal you run in is refused (exit 2, `restart_self`): restart it from another terminal. `node delete` removes the window and ends its process.
A `terminal restart` or `terminal run` that fails with `details.outcome: "unknown"` may have started its
command: run its `next` (`terminal list`) and look for one with the same title and command before
running anything. With `details.lostAnswer: "home_to_worker"` the terminal is on another machine and may
run there without a window here: tell the user instead of running it again. A stop that fails with
`stop_not_confirmed` may have left the terminal running: read it before stopping it again.

## Terminals and agents

An agent window is not a terminal for these commands: prompt it with `agent prompt`, read it with
`agent read`. `agent read --node <id> --screen` also shows a plain terminal's screen. A terminal
in which someone started an agent program counts as an agent while that agent runs.
