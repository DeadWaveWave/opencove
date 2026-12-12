# CLI smoke playbook

How to check the CLI against a real Worker without touching anyone's data. Use a separate
profile; never connect to an existing user's profile automatically. Connection rules:
[Connection and identity](CONNECTION.md); output contracts: [CLI output](OUTPUT.md).

## Set up a context

```sh
export OPENCOVE_USER_DATA_DIR="$PWD/.codex-out/tmp/cli-profile"
opencove worker status --all
opencove ping
opencove project list
opencove space list --project project-123
```

`worker status` exits 0 when the query worked; also check that `status` is `running`. With no
Worker and the task's permission, start one with
`opencove worker start --user-data "$OPENCOVE_USER_DATA_DIR"` (it runs in the foreground). For a
remote Worker pass `--endpoint <url> --token <token>`; `worker status|stop` manage local Workers
only. When a profile or endpoint is ambiguous, name it; never guess the target.

stdout is the result JSON itself; there is no `.ok` or `.value`. On failure check the exit code
and parse `error` on stderr; pass `-o json` to force JSON errors. `agent delivery` prints its
evidence on stdout even with exit 1; parse stdout in that case too. `--help` never connects.

## Read the targets

```sh
opencove space get --space space-123
opencove worktree list --project project-123
opencove node list --space space-123
opencove mount resolve --mount mount-123
opencove fs ls --mount mount-123 --uri file:///workspace
```

Replace the example IDs and URIs with real ones from these queries. A Space can also be found
with `--space-name`, or `--worker` with `--branch` or `--path`; `--project` narrows the lookup.

## Smallest create, update, delete

```sh
opencove node create note --space space-123 --title "Smoke note" --text-file ./notes.txt
opencove note update --node node-123 --text "updated"
opencove note get node-123
opencove canvas focus node --node node-123
opencove node delete --node node-123 --dry-run
opencove node delete --node node-123
```

Record the real `node.id` from the create result, change only nodes this run created, and clean
up in reverse order. `canvas focus` with `delivered: false` means no window received it (warning `no_window`
and a stderr notice), not that the node operation failed. Do not start real agent sessions unless the task names the provider,
model and directory.

## Lifecycle and report

`pty attach --session <id>` writes raw terminal output to stdout; Ctrl-C detaches with exit 130.
Stop only the Worker this run started and remove its temporary nodes and directories. Report the
commands run, their results, what was not run and the cleanup state; passing static tests does not
replace a check against a real Worker.
