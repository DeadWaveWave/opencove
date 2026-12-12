# Coordinate agents

Ask before delegating unless the user asked for it, and only for a provider, model and folder the
user authorized. Run `opencove whoami --tree` first: it shows free slots and who holds them.

## Delegate and collect the reply

```sh
opencove node create agent --near @self --prompt-file ./assignment.txt --wait --read --timeout 10m
opencove task run --task Docs --wait --read --timeout 10m
opencove node create agent --near @self --prompts-file ./assignments.json --wait --read --timeout 10m
```

This creates the agent once, waits for its first Claude Code or Codex turn and returns the reply;
check `outcome` and `reply` (an ended turn exits 0 even when it failed). stderr prints the node,
session and turn IDs first. Exit 10 = the agent waits for the user, 11 = it exited, 124 = the
wait timed out, 130 = interrupted: the agent keeps running in every case. Never create it again
and never resend: continue with the `agent wait` / `agent read` commands printed for that turn.
`--prompts-file` takes a JSON array of 1–10 `{prompt, title?}` objects and returns one entry per
item in order. `task run` is Run in the app; it is refused while the task still has an agent.

## Send work to an existing agent

Prompts reach agent windows that OpenCove launched running Claude Code (Stop and StopFailure
hooks) or Codex with its lifecycle hooks. Not supported: agents typed into a terminal, Codex
notify-only, daemon reuse or file-only telemetry, Windows, and windows with an executable
override (`executable_override_unverified`). Inspect the screen first: an editor draft is
submitted together with your text, and a dialog may swallow it.

```sh
opencove agent list -o table
opencove agent read --node Reviewer --screen
opencove agent prompt --node Reviewer --wait --read --text-file ./assignment.txt --timeout 10m
```

`agent list` rows say `createdByYou: true` for agents you started (table column BY: `you`, the
starter's title, or `-`). Text must be valid Unicode, nonblank and at most 32 KiB. To keep working meanwhile, split the
loop and keep both IDs:

```sh
opencove agent prompt --node Reviewer --text-file ./assignment.txt
opencove agent delivery delivery-123 --wait --timeout 2m
opencove agent wait --node Reviewer --turn turn-123 --timeout 10m
opencove agent read --node Reviewer --turn turn-123 -o json
```

Claude Code coordinators may run that wait as a background Bash command (`run_in_background:
true`) and check the exit code and `outcome` when notified. Codex coordinators wait in the
foreground with a CLI timeout below the tool timeout and repeat the same wait after exit 124.

`textComparison: different` (something other than your text was submitted, such as a draft)
still exits 0: stop, inspect with `agent read --screen`, and do not press on. Codex steering may
return `dispatched`: confirm with `agent delivery <id> --wait`.

## When it is refused or uncertain

- `agent.blocked`: a dialog waits for the user; only the user answers it.
- `agent.busy`: another delivery is in progress, or you passed `--if-busy refuse`; wait for it.
- `agent.state_unknown`: readiness was not observed (inspect the screen); `history_saturated`
  means restart the agent window.
- `agent.prompt_unsupported`: the reason names what is missing.
- `agent.prompt_interrupted` or `agent.prompt_stalled`, a lost connection or a Worker restart:
  the text may have been submitted. Never resend; inspect the screen and the delivery.

## Steer a running turn

A working agent receives your prompt as steering in its current turn. `--if-busy refuse` refuses
instead; `--expect-turn <turnId>` sends only into that exact turn.

```sh
opencove agent prompt --node Reviewer --text "Include the boundary tests" --expect-turn turn-123
```

## Hand a task to an agent

```sh
opencove task claim --task "Fix login" --agent Reviewer
opencove agent prompt --node Reviewer --text "Fix login is yours; see the task" --wait --read
```

`task claim` links the task to the agent and sets it to `doing` (`status: {from, to}`); it starts
nothing and does not tell the agent (`notified: false`): prompt it yourself. Task and agent must
be in the same Space; otherwise the claim is refused and `next` holds the `node move` that brings
the task over, which changes the person's canvas, so ask first. Below Operator you claim for
agents your tree started; an Operator-level agent claims and releases for any agent.

## Restart and stop

```sh
opencove agent restart --node Reviewer
opencove agent stop Reviewer --dry-run
opencove agent stop --spawned-by @self --all --dry-run
```

`agent restart` is Reload session in the agent's header: an OpenCove window showing the agent
performs it and the result has the new `sessionId`. With no such window it fails
(`agent.restart_unavailable`); after a timeout do not repeat it. `agent stop` is Close: the
window and its process end; a linked task in progress returns to `todo` (the result's `task` has
`status: {from, to}`; `--dry-run` says the same with `closed: true`); replies stay readable
by full node ID for 30 days. On a terminal it refuses and names `terminal stop` and `node delete`
in `next`. Stop only agents you started or were asked to stop. Your own agent
needs `--including-self` for either; do not pass it unless the user asked.

## Report back to your parent

```sh
opencove agent prompt --node @parent --text "Review complete; boundary tests pass" --wait --read
```

A root has no parent. If messaging is unavailable, append your result to a shared note.
`opencove activity list --node "@self" -o table` lists what you changed (OUTCOME; CHANGES names
the fields, from → to for title and status; JSON `changes`) and what was refused and why (REASON).
To follow several agents at once, see `opencove skill events`.
