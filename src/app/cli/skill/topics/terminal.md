# Terminals

Run commands where the user can watch them. A terminal window stays on the canvas after its
command ends, so the user can scroll back through the output.

## Run and report

```sh
opencove terminal run "pnpm test" --near @self --title Tests --wait --timeout 10m
opencove terminal run "pnpm dev" --near @self --title "Dev server" --until "output:Local:" --timeout 2m
opencove terminal run "pnpm build" --near @self -q
```

`terminal run` starts the command in your shell (`-lc`) in a new window and returns once it has
started. Quote the command, or put it after `--` (`terminal run --wait -- npm test --watch`). `--wait` blocks until it exits and adds `outputTail` (the last lines); `--until
"output:<regex>"` returns at the first matching line (`matched`). The exit status follows the
command: 0 when it exited 0 or the output matched, 1 otherwise (the JSON is still on stdout), 124
when the wait timed out; the command keeps running and `next` holds the wait to repeat. The
default wait is 10 minutes. Before waiting, stderr prints the `terminal wait` command that
continues it; if your own tool call ends first, run that command, never the command again (see
`opencove skill wait`). Without `--title` the window is named after the command; the result
lists neighbours pushed aside in `pushed`.

Report what happened from the result: `state`, `exitCode` and `outputTail`. Read more when you
need it:

```sh
opencove terminal read --node Tests --scrollback --lines 200
opencove terminal wait --node "Dev server" --until "output:ready" --timeout 1m
opencove terminal list --state running
```

`terminal read` returns the printed lines without colour codes (a line wider than the window
stays one line, so regexes, paths and URLs are whole): the visible screen (40 lines), or
with `--scrollback` the retained history (200 lines; `--lines` up to 5000). It works after the
command ended and, after a Worker restart, reads the output saved for the window
(`source: "saved"`). Reading and waiting never send input. `terminal wait` can be repeated after
a timeout; on a terminal that already ended, `--until output:` searches everything it printed.

`state` is `running`, `exited` (with `exitCode`) or `unknown` (not observable, for example after
a Worker restart). A dead session is never reported as running; a stopped one stays
`stopped: true`, also after a restart.

## Type into a terminal

```sh
opencove terminal send --node Shell --text "pnpm test" --enter
opencove terminal send --node "Dev server" --keys ctrl-c
```

You may type only into plain terminals that you, or agents you started, created; never into the
user's terminals and never into a terminal that runs an agent (use `opencove agent prompt`).
Input is limited to 32 KiB. `send` does not wait: follow it with `terminal wait` or `terminal read`.

## Stop, restart, remove

```sh
opencove terminal stop --node "Dev server"
opencove terminal stop --state running --spawned-by @self --all --dry-run
opencove node delete --node "Dev server"
```

`terminal stop` ends the process and keeps the window with its output (`stopped: true`). Your own
terminal needs `--including-self`; do not pass it unless the user asked. There is no restart in
place: `terminal restart` answers with `next` = stop it, then `terminal run` its recorded command
next to it. `node delete` removes the window and ends its process.

## Terminals and agents

An agent window is not a terminal for these commands: prompt it with `agent prompt`, read it with
`agent read`. `agent read --node <id> --screen` also shows a plain terminal's screen. A terminal
in which someone started an agent program counts as an agent while that agent runs.
