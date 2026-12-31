# Connection, identity and context

How the CLI finds a Worker, what identity an OpenCove terminal carries, and what
`whoami` and `context` report. Installation: [CLI installation](INSTALLATION.md).
Who may call what: [Agent access](AGENT_ACCESS.md).

## Finding a Worker

- Inside an OpenCove terminal the CLI reads `OPENCOVE_CONTROL_URL` and the session's
  `OPENCOVE_CONTROL_TOKEN`; nothing else is needed. The environment token is used only
  with `OPENCOVE_CONTROL_URL`.
- An explicit `--endpoint` always needs `--token`, even when the URL matches the
  environment. Profile discovery uses that profile's own token, never the environment's.
- Without a URL, `--user-data` wins over `OPENCOVE_USER_DATA_DIR`; an explicit profile
  never falls back to another directory.
- With no profile given, the CLI uses its channel's default profile: an installed CLI
  (`packaged`, `standalone`) uses `opencove` in the platform's application data directory;
  a CLI built from a source checkout uses `opencove-dev` (`opencove` with
  `OPENCOVE_DEV_USE_SHARED_USER_DATA=1`; `OPENCOVE_DEV_USER_DATA_DIR` points elsewhere).
  It connects to that one profile only. When that profile has no running Worker but
  another has, the CLI exits 3 with `context.unreachable`, the hint
  `A Worker is running for <path>. Pass --user-data "<path>" to use it.`, and
  `details.running` listing `{userData, pid, startedBy}` (never a token).
- Ordinary commands read `control-surface.json` and `worker-control-surface.json`,
  ignore invalid or exited PIDs, and fail as ambiguous when several valid records exist.

## Versions that work together

A release works with Workers, apps, browser pages and CLIs of its own minor version and the
two before it: `0.8.0` works with `0.6.0` and later. A nightly counts as its stable version.

A CLI that finds an older Worker refuses before it does anything: exit 5 with
`common.protocol_incompatible`, `details.reason: worker_too_old` and both versions
(`workerVersion`, `ownVersion`, `oldestVersion`). The sessions on that Worker go on; reach
them with the older CLI, or update the Worker, which restarts it and ends what runs in it.
The CLI reads the version from the profile's connection file, else it asks once with
`system.capabilities`. `worker status` and `worker stop` work with a Worker of any version, so
an old one can always be stopped. How to update: [CLI installation](INSTALLATION.md#12-哪些版本能一起工作).

Every request of the CLI carries its own version, so that a Worker can refuse a client that is
too old from `0.10.0` on; none does now.

## Local Worker lifecycle

`worker start` runs in the foreground with the resolved profile and prints
`{"status":"stopped"}` when that Worker has ended. When a Worker already runs for the profile it
starts none: it prints `{"status":"running","started":false,"reason":"already_running","worker":{…}}`
with the `pid`, address, `startedBy` and `appVersion` of that Worker, never its token, and exits 0,
because the state asked for is there. An option that it cannot find in the running Worker makes it
fail with `worker.already_running` (exit 1): another `--port`, `--token` or `--advertise-hostname`
than that Worker has, and any `--hostname`, `--web-ui-password`, `--web-ui-password-hash` or
`--approve-root`, which that Worker does not report.
`details.notApplied` names those options. `worker status` lists every known profile; `worker stop` acts inside
the resolved profile only and refuses a managed Worker (`startedBy: "managed"`) without
`--force`. `worker stop` first asks the Worker to shut down through its control surface,
on every platform, and falls back to `SIGTERM` (`--force`: `SIGKILL`) only when the
request cannot be delivered or the Worker does not exit in time. A CLI-started Worker
that loses a start race waits up to about 3 seconds: if the other Worker publishes its
connection, that Worker already runs, as above; otherwise it starts or refuses (exit 1).
`worker status` and `worker stop` do not accept `--endpoint`.

`runtime prepare` reads a managed deployment JSON on stdin and returns
`{"status":"prepared"}`. In machine mode, child-process diagnostics go into the final
`error.details.diagnostics` (at most 16,384 UTF-16 code units; `diagnosticsTruncated: true`
when cut). `--stream-progress` on `worker start` and `runtime verify|prepare` streams raw
progress to stderr instead and appends the error JSON on failure.

## Terminal identity

When the Worker starts a canvas terminal it injects `OPENCOVE_ENV=1`, `OPENCOVE_NODE_ID`,
`OPENCOVE_SPACE_ID` (empty outside every Space), `OPENCOVE_PROJECT_ID`,
`OPENCOVE_CONTROL_URL`, a session-scoped `OPENCOVE_CONTROL_TOKEN`, `OPENCOVE_CLI` and,
once the PTY host assigns it, `OPENCOVE_SESSION_ID`. The Worker's full-access bearer never
enters that environment, and caller-supplied identity variables are overwritten. A shim
directory with `opencove` (POSIX sh) and `opencove.cmd` is first on the `PATH` the Worker hands
the terminal, and `OPENCOVE_CLI_SHIM_DIRECTORY` names it. A command started with a terminal
(`terminal run`, `node create terminal --command`) runs in a login shell (`$SHELL -lc`), whose
profile may assign `PATH`; for sh-family shells and fish the Worker puts the shim directory first
again after the profile ran, so `opencove` is the shim there too. An interactive terminal's own rc
files can still assign `PATH`; `OPENCOVE_CLI` is the CLI's full path either way. Agent launches
start the provider directly, without a login shell, so they keep the `PATH` as handed over.

The node ID is reserved before the spawn; the token becomes valid once the spawn is
registered and is revoked when the session fails, exits or is killed, or the hosting Worker
shuts down. `whoami` returns the caller identity, `scopeTier`, `instanceId`, `appVersion`,
the agent control level and, for session callers, `canvasReachable`; never a token.

A terminal running on a remote Worker (a delegated session) carries the home project,
Space and node IDs, but the canvas lives on the home Worker: `whoami` shows
`canvasReachable: false`, and canvas and agent commands exit 4 with
`details.reason: canvas_unreachable`, never `not_found`. File and Git operations still
work, and `api ops` marks the refused operations `denied`. See
[Control Surface](../architecture/CONTROL_SURFACE.md), "Delegated sessions (D7)".

Starting a canvas PTY directly as `wsl.exe` on Windows refuses scoped identity, because
the Windows shim path and loopback URL may not work inside WSL. Run the hosting Worker
inside WSL and reach it through a mount.

A standalone `session run-agent --space <selector>` has project and Space identity but no
canvas node; see [standalone sessions](OUTPUT.md#standalone-sessions-and-runtime-creation).

## What `context` reports

With no target, `context` describes your own Space; a terminal outside every Space sees
its project with `space: null` and no neighbours. Outside OpenCove give `--space` or
`--project`. `self` is the caller (`self.node` is a compact `{id, kind, title, state}`,
null without a canvas node, also when the node was deleted); `project` and `space`
describe the target you asked about, which may differ.

- For agent neighbours `state` is the Worker run state (idle, working, waiting, exited or
  unknown); missing observations are unknown and lifecycle is never used as readiness
  evidence. `sessionStatus` keeps the raw session lifecycle.
- Terminals keep lifecycle in `state`, tasks their task status, other nodes null.
- `agentState: {state, quality, turnId}` appears on agent nodes and on terminals with an
  observed agent: `working` means the agent is working, while `sessionStatus: running` only
  means the session is alive.
- `node list` keeps `status` (session lifecycle) and adds `sessionStatus`. An agent
  window whose process ended records `exited` (code 0) or `failed` with `exitCode` and
  `endedAt`; `stopped` means recovery could not resume the agent.

```sh
opencove context --fields self.node.id,self.node.state
opencove context --fields nodes.id,nodes.state,nodes.sessionStatus
opencove context --project @self
```

## Selecting nodes across Spaces

`--space <selector>` with any `--node` selector resolves names and prefixes inside that
Space, and also checks full IDs and `@self`: a node outside it fails with
`node.not_found` naming both Spaces. Drop `--space` to address full IDs across Spaces.
Missing selectors report where they searched, suggest up to three near names, and name
known IDs of a different kind; suggestions never resolve automatically.

```sh
opencove node get --node "Progress" --space "Main" --fields id,data.text
opencove space list --project "@self" --limit 10 --fields id,name,directoryPath,nodeCount
opencove mount list --project "@self" --fields mountId,rootUri
opencove fs read --uri file:///workspace/README.md
```

File URIs must be absolute `file://` URIs, also with `--mount`; errors build an example
from your input with `/path/to/project` as placeholder.
